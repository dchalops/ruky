import { Injectable, OnModuleInit, OnModuleDestroy, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Pool, QueryResult } from 'pg';

@Injectable()
export class PostgisService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PostgisService.name);
  private pool!: Pool;

  constructor(private readonly config: ConfigService) {}

  async onModuleInit(): Promise<void> {
    this.pool = new Pool({
      host: this.config.getOrThrow<string>('PG_HOST'),
      port: this.config.getOrThrow<number>('PG_PORT'),
      user: this.config.getOrThrow<string>('PG_USER'),
      password: this.config.getOrThrow<string>('PG_PASSWORD'),
      database: this.config.getOrThrow<string>('PG_DATABASE'),
      max: 10,
      idleTimeoutMillis: 30_000,
    });
    this.logger.log('PostGIS pool connected');
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }

  async query<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params?: unknown[],
  ): Promise<QueryResult<T>> {
    return this.pool.query<T>(sql, params);
  }

  // ── Polyline ──────────────────────────────────────────────

  async upsertPolyline(
    routeId: string,
    polylineEncoded: string,
    coordinates: Array<{ lat: number; lng: number }>,
  ): Promise<void> {
    const linestring = coordinates
      .map((c) => `${c.lng} ${c.lat}`)
      .join(',');
    const multipoint = coordinates
      .map((c) => `(${c.lng} ${c.lat})`)
      .join(',');

    await this.query(
      `INSERT INTO route_polylines (route_id, polyline_encoded, geom, waypoints, updated_at)
       VALUES ($1, $2,
               ST_GeogFromText('SRID=4326;LINESTRING(${linestring})'),
               ST_GeogFromText('SRID=4326;MULTIPOINT(${multipoint})'),
               NOW())
       ON CONFLICT (route_id) DO UPDATE SET
         polyline_encoded = $2,
         geom = ST_GeogFromText('SRID=4326;LINESTRING(${linestring})'),
         waypoints = ST_GeogFromText('SRID=4326;MULTIPOINT(${multipoint})'),
         updated_at = NOW()`,
      [routeId, polylineEncoded],
    );
  }

  async getPolyline(
    routeId: string,
  ): Promise<{ polylineEncoded: string; waypoints: Array<{ lat: number; lng: number }> } | null> {
    const result = await this.query<{
      polyline_encoded: string;
      waypoints_json: Array<{ coordinates: [number, number] }>;
    }>(
      `SELECT polyline_encoded,
              json_agg(json_build_object(
                'coordinates',
                ARRAY[ST_X(dp.geom), ST_Y(dp.geom)]
              )) AS waypoints_json
       FROM route_polylines,
            LATERAL ST_DumpPoints(waypoints::geometry) AS dp(path, geom)
       WHERE route_id = $1
       GROUP BY route_id, polyline_encoded`,
      [routeId],
    );

    if (result.rows.length === 0) return null;

    const row = result.rows[0];
    return {
      polylineEncoded: row.polyline_encoded,
      waypoints: row.waypoints_json.map((w) => ({
        lng: w.coordinates[0],
        lat: w.coordinates[1],
      })),
    };
  }

  // ── Geospatial queries ────────────────────────────────────

  async findRoutesNearPoint(
    lat: number,
    lng: number,
    radiusMeters: number,
  ): Promise<string[]> {
    const result = await this.query<{ route_id: string }>(
      `SELECT route_id
       FROM route_polylines
       WHERE ST_DWithin(geom, ST_MakePoint($1, $2)::geography, $3)`,
      [lng, lat, radiusMeters],
    );
    return result.rows.map((r) => r.route_id);
  }

  /**
   * ACTIVE routes whose polyline or any stop lies within `radiusMeters` of the
   * point, ordered by the closest distance (polyline or stop) ascending.
   */
  async findActiveRoutesNear(
    lat: number,
    lng: number,
    radiusMeters: number,
    limit: number,
  ): Promise<Array<{ routeId: string; distanceMeters: number }>> {
    const result = await this.query<{ route_id: string; distance_m: number }>(
      `WITH p AS (SELECT ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography AS g),
            candidates AS (
              SELECT rp.route_id, ST_Distance(rp.geom, p.g) AS distance
              FROM route_polylines rp, p
              WHERE rp.geom IS NOT NULL AND ST_DWithin(rp.geom, p.g, $3)
              UNION ALL
              SELECT s.route_id,
                     ST_Distance(ST_SetSRID(ST_MakePoint(s.lng, s.lat), 4326)::geography, p.g)
              FROM stops s, p
              WHERE ST_DWithin(ST_SetSRID(ST_MakePoint(s.lng, s.lat), 4326)::geography, p.g, $3)
            )
       SELECT c.route_id, MIN(c.distance)::float8 AS distance_m
       FROM candidates c
       JOIN routes r ON r.id = c.route_id AND r.status = 'ACTIVE'
       GROUP BY c.route_id
       ORDER BY distance_m ASC
       LIMIT $4`,
      [lng, lat, radiusMeters, limit],
    );
    return result.rows.map((r) => ({
      routeId: r.route_id,
      distanceMeters: Math.round(Number(r.distance_m)),
    }));
  }

  async validateStopProximity(
    routeId: string,
    lat: number,
    lng: number,
    maxDistanceMeters: number,
  ): Promise<{ valid: boolean; distanceMeters: number }> {
    const result = await this.query<{ distance: number }>(
      `SELECT ST_Distance(geom, ST_MakePoint($2, $3)::geography) AS distance
       FROM route_polylines
       WHERE route_id = $1`,
      [routeId, lng, lat],
    );

    if (result.rows.length === 0) {
      return { valid: false, distanceMeters: Infinity };
    }

    const distance = result.rows[0].distance;
    return { valid: distance <= maxDistanceMeters, distanceMeters: distance };
  }

  // ── Surge zone overlap check ──────────────────────────────

  async checkSurgeZoneOverlap(
    geojson: string,
    startTime: string,
    endTime: string,
    daysOfWeek: string[],
    excludeId?: string,
  ): Promise<boolean> {
    const daysArray = `ARRAY[${daysOfWeek.map((d) => `'${d}'::"DayOfWeek"`).join(',')}]`;
    const excludeClause = excludeId ? `AND id != $4` : '';
    const params: unknown[] = [geojson, startTime, endTime];
    if (excludeId) params.push(excludeId);

    const result = await this.query<{ overlaps: boolean }>(
      `SELECT EXISTS(
        SELECT 1 FROM surge_zones
        WHERE active = true
          AND ST_Overlaps(geom::geometry, ST_GeomFromGeoJSON($1)::geometry)
          AND start_time < $3 AND end_time > $2
          AND days_of_week && ${daysArray}
          ${excludeClause}
      ) AS overlaps`,
      params,
    );

    return result.rows[0].overlaps;
  }

  // ── Operating zone geometry ───────────────────────────────

  async upsertOperatingZoneGeom(zoneId: string, geojson: string): Promise<void> {
    await this.query(
      `UPDATE operating_zones
       SET geom = ST_GeogFromText(ST_AsText(ST_GeomFromGeoJSON($2)))
       WHERE id = $1`,
      [zoneId, geojson],
    );
  }

  async upsertSurgeZoneGeom(zoneId: string, geojson: string): Promise<void> {
    await this.query(
      `UPDATE surge_zones
       SET geom = ST_GeogFromText(ST_AsText(ST_GeomFromGeoJSON($2)))
       WHERE id = $1`,
      [zoneId, geojson],
    );
  }
}
