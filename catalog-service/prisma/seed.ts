import { PrismaClient, DayOfWeek, PricingMode, PricingRuleStatus, Prisma } from '@prisma/client';

const prisma = new PrismaClient();

// Fixed ids so the seed is idempotent and other services' seeds can reference them.
const ROUTE_IDS = {
  centroNorte: 'b1000000-0000-4000-8000-000000000001',
  norteSur: 'b1000000-0000-4000-8000-000000000002',
  valles: 'b1000000-0000-4000-8000-000000000003',
  nnuuMitad: 'b1000000-0000-4000-8000-000000000004',
  mitadNnuu: 'b1000000-0000-4000-8000-000000000005',
};
// Default category for private (on-demand) rides. dispatch-service uses it
// when the passenger app sends no category: PRIVATE_DEFAULT_CATEGORY_ID.
export const PRIVATE_DEFAULT_CATEGORY_ID = 'c1000000-0000-4000-8000-000000000001';
// Driver seeded by auth-service (prisma/seed.ts → conductor.test@ruky.com)
const SEED_DRIVER_ID = 'd0000000-0000-4000-8000-000000000001';

async function upsertActiveRule(data: Prisma.PricingRuleUncheckedCreateInput) {
  const existing = await prisma.pricingRule.findFirst({
    where: { ruleKey: data.ruleKey, status: PricingRuleStatus.ACTIVE },
  });
  if (existing) return existing;
  const max = await prisma.pricingRule.aggregate({ where: { ruleKey: data.ruleKey }, _max: { version: true } });
  return prisma.pricingRule.create({
    data: { ...data, version: (max._max.version ?? 0) + 1, status: PricingRuleStatus.ACTIVE, validFrom: new Date() },
  });
}

async function main() {
  console.log('🌱 Seeding catalog-service database...');

  // ── System Parameters ──────────────────────────────────────────────
  const params = [
    { key: 'MAX_STOPS_PER_ROUTE', value: '40', description: 'Máximo de paradas por ruta' },
    { key: 'STOP_PROXIMITY_METERS', value: '200', description: 'Distancia máxima parada-polyline (metros)' },
    { key: 'DEFAULT_CURRENCY', value: 'USD', description: 'Moneda por defecto' },
    { key: 'MAX_SCHEDULE_EXCEPTIONS_PER_DAY', value: '5', description: 'Máximo de excepciones de horario por día' },
    { key: 'SURGE_MAX_MULTIPLIER', value: '3.0', description: 'Multiplicador máximo de surge' },
    { key: 'OPERATING_ZONE_MAX_AREA_KM2', value: '500', description: 'Área máxima de zona operativa (km²)' },
    {
      key: 'DISPATCH_SEARCH_WINDOW_MINUTES',
      value: '5',
      description:
        'Minutos que una carrera inmediata busca conductor (ampliando el radio) antes de cancelarse sola sin costo (1 a 30)',
    },
    {
      key: 'CANCEL_CREDIT_MIN_HOURS',
      value: '3',
      description:
        'Horas antes de la salida hasta las que el pasajero puede cancelar y el valor pagado queda como saldo a favor; con menos tiempo se pierde (0 a 168)',
    },
    {
      key: 'WALLET_CREDIT_VALID_DAYS',
      value: '30',
      description: 'Días de vigencia del saldo a favor; si no se usa, vence (1 a 365)',
    },
    {
      key: 'REFERRAL_REWARD_REFERRER',
      value: '1.00',
      description:
        'Saldo a favor (USD) que gana el pasajero que refiere a un amigo cuando el amigo completa su primer viaje (0 = sin premio)',
    },
    {
      key: 'REFERRAL_REWARD_REFERRED',
      value: '1.00',
      description:
        'Saldo a favor (USD) de bienvenida para el amigo referido al completar su primer viaje (0 = sin premio)',
    },
    {
      key: 'DRIVER_MAX_COMMISSION_DEBT',
      value: '20.00',
      description:
        'Deuda máxima (USD) de comisiones de carreras en efectivo/transferencia que puede tener un conductor por comisión; al superarla no puede trabajar hasta pagar',
    },
    {
      key: 'DRIVER_REQUIRED_DOCUMENTS',
      value: 'LICENSE,ID_CARD,VEHICLE_REGISTRATION',
      description:
        'Documentos obligatorios del conductor para aprobar su cuenta (LICENSE, ID_CARD, VEHICLE_REGISTRATION, INSURANCE, CRIMINAL_RECORD, PHOTO); el resto son opcionales',
    },
    {
      key: 'DRIVER_BILLING_MODE_DEFAULT',
      value: 'SUBSCRIPTION',
      description:
        'Cobro a los conductores por defecto: SUBSCRIPTION (mensualidad, sin comisión) o COMMISSION (comisión por viaje, sin mensualidad). Cada conductor puede tener la suya (panel → Conductores)',
    },
    {
      key: 'ROUTE_WAIT_MINUTES',
      value: '5',
      description:
        'Rutas compartidas: minutos que el conductor espera a los pasajeros a la hora de salida; se les avisa por push en ese momento (1 a 30)',
    },
    {
      key: 'PRIVATE_RIDE_WAIT_MINUTES',
      value: '5',
      description:
        'Carreras: minutos que el conductor espera al pasajero al llegar al punto de recogida (se le avisa); después puede cancelar por no presentarse (1 a 30)',
    },
    {
      key: 'PICO_PLACA_ENABLED',
      value: 'true',
      description: 'Pico y placa (Quito) para los conductores: true = activo, false = desactivado. No aplica en feriados',
    },
    {
      key: 'PICO_PLACA_HOURS',
      value: '06:00-09:30,16:00-20:00',
      description: 'Horarios de pico y placa (hora de Quito), separados por coma. Ej.: 06:00-09:30,16:00-20:00',
    },
    {
      key: 'PICO_PLACA_DIGITS',
      value: 'LUN:1,2;MAR:3,4;MIE:5,6;JUE:7,8;VIE:9,0',
      description: 'Último dígito de la placa restringido por día (LUN, MAR, MIE, JUE, VIE, SAB, DOM). Ej.: LUN:1,2;MAR:3,4',
    },
    {
      key: 'BANK_TRANSFER_ACCOUNT',
      value:
        'Banco: (configurar) · Cuenta de ahorros N.º 0000000000 · Titular: Ruky · RUC/C.I.: 0000000000001',
      description:
        'Cuenta bancaria que ve el pasajero al pagar una reserva por transferencia (banco, tipo y número de cuenta, titular, RUC/cédula)',
    },
    {
      key: 'AIRPORT_ZONES',
      value: JSON.stringify([
        { name: 'Aeropuerto Internacional Mariscal Sucre (UIO)', lat: -0.1292, lng: -78.3575, radiusKm: 2.5 },
      ]),
      description: 'Aeropuertos con recargo en viajes privados: JSON [{name, lat, lng, radiusKm}]',
    },
  ];

  for (const p of params) {
    await prisma.systemParameter.upsert({
      where: { key: p.key },
      // Keep the values the admin edited in the panel: only descriptions.
      update: { description: p.description },
      create: p,
    });
  }
  console.log(`  ✔ ${params.length} system parameters`);

  // ── Service Categories ─────────────────────────────────────────────
  const categoryData = [
    { name: 'Express', description: 'Transporte rápido punto a punto con paradas limitadas', icon: 'flash' },
    { name: 'Estándar', description: 'Transporte regular con todas las paradas', icon: 'bus' },
    { name: 'Nocturno', description: 'Servicio nocturno con tarifa especial', icon: 'moon' },
  ];
  const categories = [];
  for (const c of categoryData) {
    categories.push(
      await prisma.serviceCategory.upsert({
        where: { name: c.name },
        update: {},
        create: { ...c, active: true },
      }),
    );
  }
  await prisma.serviceCategory.upsert({
    where: { id: PRIVATE_DEFAULT_CATEGORY_ID },
    update: {},
    create: {
      id: PRIVATE_DEFAULT_CATEGORY_ID,
      name: 'Privado Estándar',
      description: 'Viaje privado on-demand (categoría por defecto)',
      icon: 'car',
      active: true,
    },
  });
  console.log(`  ✔ ${categories.length + 1} service categories (private default ${PRIVATE_DEFAULT_CATEGORY_ID})`);

  // ── Routes ─────────────────────────────────────────────────────────
  const routeData = [
    {
      id: ROUTE_IDS.centroNorte,
      name: 'Centro Histórico → La Carolina',
      shortName: 'CN-01',
      description: 'Ruta principal centro-norte por Av. Amazonas',
      originName: 'Plaza Grande',
      destinationName: 'Parque La Carolina',
      distanceKm: 6.4,
      estimatedDurationMin: 25,
      pricePerSeat: 1.5,
      categoryId: categories[0].id,
    },
    {
      id: ROUTE_IDS.norteSur,
      name: 'Condado → Quitumbe',
      shortName: 'NS-01',
      description: 'Ruta norte-sur por Av. 10 de Agosto y Maldonado',
      originName: 'El Condado Shopping',
      destinationName: 'Terminal Quitumbe',
      distanceKm: 22.5,
      estimatedDurationMin: 55,
      pricePerSeat: 3.0,
      categoryId: categories[1].id,
    },
    {
      id: ROUTE_IDS.valles,
      name: 'Cumbayá → Tumbaco',
      shortName: 'VA-01',
      description: 'Ruta inter-valles por Ruta Viva',
      originName: 'Scala Shopping Cumbayá',
      destinationName: 'Plaza Tumbaco',
      distanceKm: 8.2,
      estimatedDurationMin: 20,
      pricePerSeat: 1.75,
      categoryId: categories[0].id,
    },
    {
      id: ROUTE_IDS.nnuuMitad,
      name: 'Naciones Unidas → Mitad del Mundo',
      shortName: 'MM-01',
      description: 'Av. Naciones Unidas → Av. de la Prensa → El Condado → Pomasqui → Mitad del Mundo',
      originName: 'Av. Naciones Unidas',
      destinationName: 'Mitad del Mundo',
      distanceKm: 21.5,
      estimatedDurationMin: 45,
      pricePerSeat: 2.5,
      categoryId: categories[1].id,
    },
    {
      id: ROUTE_IDS.mitadNnuu,
      name: 'Mitad del Mundo → Naciones Unidas',
      shortName: 'MM-02',
      description: 'Mitad del Mundo → Pomasqui → El Condado → Av. de la Prensa → Av. Naciones Unidas',
      originName: 'Mitad del Mundo',
      destinationName: 'Av. Naciones Unidas',
      distanceKm: 21.5,
      estimatedDurationMin: 45,
      pricePerSeat: 2.5,
      categoryId: categories[1].id,
    },
  ];
  for (const r of routeData) {
    await prisma.route.upsert({ where: { id: r.id }, update: {}, create: { ...r, status: 'ACTIVE' } });
  }
  console.log(`  ✔ ${routeData.length} routes`);

  // ── Stops (+ polyline through them) ────────────────────────────────
  const stopsByRoute: Record<string, Array<{ name: string; lat: number; lng: number }>> = {
    [ROUTE_IDS.centroNorte]: [
      { name: 'Plaza Grande', lat: -0.2202, lng: -78.5123 },
      { name: 'La Mariscal', lat: -0.2065, lng: -78.4942 },
      { name: 'Av. Colón', lat: -0.201, lng: -78.4925 },
      { name: 'Parque La Carolina', lat: -0.1825, lng: -78.4845 },
    ],
    [ROUTE_IDS.norteSur]: [
      { name: 'El Condado', lat: -0.107, lng: -78.496 },
      { name: 'La Y', lat: -0.1245, lng: -78.493 },
      { name: 'El Ejido', lat: -0.213, lng: -78.504 },
      { name: 'La Villaflora', lat: -0.2455, lng: -78.518 },
      { name: 'Quitumbe', lat: -0.293, lng: -78.551 },
    ],
    [ROUTE_IDS.valles]: [
      { name: 'Scala Cumbayá', lat: -0.192, lng: -78.438 },
      { name: 'Puente Chiche', lat: -0.189, lng: -78.425 },
      { name: 'Plaza Tumbaco', lat: -0.209, lng: -78.401 },
    ],
    [ROUTE_IDS.nnuuMitad]: [
      { name: 'Av. Naciones Unidas y Av. Amazonas', lat: -0.1766, lng: -78.4851 },
      { name: 'Av. de la Prensa (Parque Bicentenario)', lat: -0.145, lng: -78.491 },
      { name: 'El Condado Shopping', lat: -0.1036, lng: -78.4889 },
      { name: 'Pomasqui', lat: -0.0514, lng: -78.4563 },
      { name: 'Mitad del Mundo', lat: -0.0022, lng: -78.4558 },
    ],
    [ROUTE_IDS.mitadNnuu]: [
      { name: 'Mitad del Mundo', lat: -0.0022, lng: -78.4558 },
      { name: 'Pomasqui', lat: -0.0514, lng: -78.4563 },
      { name: 'El Condado Shopping', lat: -0.1036, lng: -78.4889 },
      { name: 'Av. de la Prensa (Parque Bicentenario)', lat: -0.145, lng: -78.491 },
      { name: 'Av. Naciones Unidas y Av. Amazonas', lat: -0.1766, lng: -78.4851 },
    ],
  };

  let stopCount = 0;
  for (const [routeId, stops] of Object.entries(stopsByRoute)) {
    for (const [i, s] of stops.entries()) {
      await prisma.stop.upsert({
        where: { routeId_sequence: { routeId, sequence: i + 1 } },
        update: {},
        create: { routeId, sequence: i + 1, ...s },
      });
      stopCount++;
    }
    const linestring = stops.map((s) => `${s.lng} ${s.lat}`).join(',');
    const multipoint = stops.map((s) => `(${s.lng} ${s.lat})`).join(',');
    await prisma.$executeRawUnsafe(
      `INSERT INTO route_polylines (route_id, polyline_encoded, geom, waypoints, updated_at)
       VALUES ($1::uuid, NULL,
               ST_GeogFromText('SRID=4326;LINESTRING(${linestring})'),
               ST_GeogFromText('SRID=4326;MULTIPOINT(${multipoint})'),
               NOW())
       ON CONFLICT (route_id) DO NOTHING`,
      routeId,
    );
  }
  console.log(`  ✔ ${stopCount} stops (+ polylines)`);

  // ── Schedules ──────────────────────────────────────────────────────
  const weekdays: DayOfWeek[] = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY'];
  const weekend: DayOfWeek[] = ['SATURDAY', 'SUNDAY'];
  const weekdayTimes = ['06:30', '07:30', '12:00', '17:30', '19:00'];
  const weekendTimes = ['08:00', '14:00'];
  // Commuter routes: own weekday timetable, no weekend service. Sellable seats
  // come from the assigned unit (4 in a 5-seat car, 6 in a 7-seat van).
  const customSchedules: Record<string, { weekday: string[]; weekend: string[]; capacity: number }> = {
    [ROUTE_IDS.nnuuMitad]: {
      weekday: ['06:00', '06:30', '07:00', '07:30', '17:00', '17:30', '18:00'],
      weekend: [],
      capacity: 6,
    },
    [ROUTE_IDS.mitadNnuu]: {
      weekday: ['06:00', '06:30', '07:00', '07:30'],
      weekend: [],
      capacity: 6,
    },
  };

  let scheduleCount = 0;
  for (const route of routeData) {
    if ((await prisma.schedule.count({ where: { routeId: route.id } })) > 0) continue;
    const addMinutes = (hhmm: string, min: number) => {
      const [h, m] = hhmm.split(':').map(Number);
      const t = (h * 60 + m + min) % (24 * 60);
      return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
    };
    const custom = customSchedules[route.id];
    const capacity = custom?.capacity ?? 4;
    const rows: Prisma.ScheduleCreateManyInput[] = [];
    for (const day of weekdays) {
      for (const t of custom?.weekday ?? weekdayTimes) {
        rows.push({ routeId: route.id, dayOfWeek: day, departureTime: t, arrivalTime: addMinutes(t, route.estimatedDurationMin), capacity });
      }
    }
    for (const day of weekend) {
      for (const t of custom?.weekend ?? weekendTimes) {
        rows.push({ routeId: route.id, dayOfWeek: day, departureTime: t, arrivalTime: addMinutes(t, route.estimatedDurationMin), capacity });
      }
    }
    scheduleCount += (await prisma.schedule.createMany({ data: rows })).count;
  }
  console.log(`  ✔ ${scheduleCount} schedules`);

  // ── Vehicles ───────────────────────────────────────────────────────
  const vehicleData = [
    // Assigned to the auth-service seed driver so matching has a candidate locally.
    { plate: 'PBA-1234', brand: 'Toyota', model: 'Corolla', year: 2023, color: 'Blanco', capacity: 4, categoryId: categories[0].id, driverId: SEED_DRIVER_ID, status: 'ACTIVE' as const },
    { plate: 'PBA-5678', brand: 'Kia', model: 'Sportage', year: 2024, color: 'Gris', capacity: 4, categoryId: categories[1].id, status: 'ACTIVE' as const },
    { plate: 'PBA-9012', brand: 'Hyundai', model: 'Accent', year: 2022, color: 'Azul', capacity: 4, categoryId: categories[0].id, status: 'MAINTENANCE' as const },
  ];
  for (const v of vehicleData) {
    await prisma.vehicle.upsert({ where: { plate: v.plate }, update: {}, create: v });
  }
  console.log(`  ✔ ${vehicleData.length} vehicles`);

  // ── Pricing Rules ──────────────────────────────────────────────────
  // SHARED global default (docs/06-algoritmos/04-pricing.md reference values).
  // peakHours NULL → default windows 07-09 / 17-19 ×1.25; platformPct NULL →
  // system parameter platform_fee_percentage.
  await upsertActiveRule({
    ruleKey: 'shared_default',
    name: 'Compartido — Tarifa general',
    description: 'Regla por defecto para rutas compartidas sin regla propia',
    mode: PricingMode.SHARED,
    baseFare: 1.0,
    perKmRate: 0.3,
    perMinuteRate: 0,
    minimumFare: 1.5,
    perStopFee: 0.15,
    holidayMultiplier: 1.3,
  });
  // PRIVATE global default (admin-web private pricing defaults).
  await upsertActiveRule({
    ruleKey: 'private_default',
    name: 'Privado — Tarifa general',
    description: 'Regla por defecto para viajes privados sin regla de categoría',
    mode: PricingMode.PRIVATE,
    baseFare: 1.5,
    perKmRate: 0.4,
    perMinuteRate: 0.1,
    minimumFare: 2.5,
  });
  // PRIVATE rule for the default private category.
  await upsertActiveRule({
    ruleKey: 'private_standard',
    name: 'Privado Estándar',
    description: 'Tarifa de la categoría privada por defecto',
    mode: PricingMode.PRIVATE,
    categoryId: PRIVATE_DEFAULT_CATEGORY_ID,
    baseFare: 1.5,
    perKmRate: 0.4,
    perMinuteRate: 0.1,
    minimumFare: 2.5,
  });
  console.log('  ✔ 3 pricing rules (shared_default, private_default, private_standard)');

  // ── Operating Zone ─────────────────────────────────────────────────
  const zoneName = 'Quito Metropolitano';
  let opZone = await prisma.operatingZone.findFirst({ where: { name: zoneName } });
  if (!opZone) {
    opZone = await prisma.operatingZone.create({
      data: { name: zoneName, description: 'Zona operativa principal: Quito urbano + valles', active: true },
    });
    const polygon = {
      type: 'Polygon',
      coordinates: [[[-78.62, -0.38], [-78.3, -0.38], [-78.3, 0.03], [-78.62, 0.03], [-78.62, -0.38]]], // norte hasta San Antonio de Pichincha (Mitad del Mundo)
    };
    await prisma.$executeRaw`
      UPDATE operating_zones
      SET geom = ST_GeogFromText(ST_AsText(ST_GeomFromGeoJSON(${JSON.stringify(polygon)})))
      WHERE id = ${opZone.id}::uuid`;
  }
  console.log(`  ✔ 1 operating zone: ${opZone.name}`);

  // ── Holidays 2026 (fixed-date ones recur yearly) ───────────────────
  const holidays = [
    { date: '2026-01-01', name: 'Año Nuevo', recurring: true },
    { date: '2026-02-16', name: 'Carnaval', recurring: false },
    { date: '2026-02-17', name: 'Carnaval', recurring: false },
    { date: '2026-04-03', name: 'Viernes Santo', recurring: false },
    { date: '2026-05-01', name: 'Día del Trabajo', recurring: true },
    { date: '2026-05-24', name: 'Batalla de Pichincha', recurring: true },
    { date: '2026-08-10', name: 'Primer Grito de Independencia', recurring: true },
    { date: '2026-10-09', name: 'Independencia de Guayaquil', recurring: true },
    { date: '2026-11-02', name: 'Día de los Difuntos', recurring: true },
    { date: '2026-11-03', name: 'Independencia de Cuenca', recurring: true },
    { date: '2026-12-06', name: 'Fundación de Quito', recurring: true },
    { date: '2026-12-25', name: 'Navidad', recurring: true },
  ];

  for (const h of holidays) {
    const date = new Date(`${h.date}T00:00:00.000Z`);
    await prisma.holiday.upsert({ where: { date }, update: {}, create: { ...h, date } });
  }
  console.log(`  ✔ ${holidays.length} holidays (2026)`);

  console.log('\n✅ Seed completed successfully');
}

main()
  .catch((e) => {
    console.error('❌ Seed failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
