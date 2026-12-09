import { Injectable, Logger, OnModuleInit, HttpException, HttpStatus } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import * as tf from '@tensorflow/tfjs-core';
import '@tensorflow/tfjs-converter';
import * as jpeg from 'jpeg-js';

/** What the engine saw in one frame. Angles in degrees. */
export interface FaceObservation {
  /** Faces found in the frame (only the largest is described below). */
  count: number;
  score: number;
  yaw: number;
  pitch: number;
  /** Liveness model, 0..1 (1 = live person). */
  live: number;
  /** Anti-spoofing model, 0..1 (1 = real face, not a photo/screen). */
  real: number;
  /** Face box width relative to the image width (0..1). */
  size: number;
  embedding: number[];
}

/* eslint-disable @typescript-eslint/no-explicit-any */
type HumanLike = any;

/**
 * Face detection + recognition with @vladmandic/human on the pure WASM
 * TensorFlow backend (no native binaries: works on Alpine, Windows and any
 * CPU). Models ship inside the npm package (node_modules/@vladmandic/human/models).
 *
 * - blazeface + facemesh: detection and head rotation (yaw/pitch)
 * - faceres: 1024-d descriptor used for matching
 * - liveness / antispoof: presentation-attack scores
 *
 * Human keeps per-call state, so detections run one at a time (queue).
 */
@Injectable()
export class FaceEngineService implements OnModuleInit {
  private readonly logger = new Logger(FaceEngineService.name);
  private human: HumanLike;
  private ready: Promise<void> | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  modelVersion = 'human-faceres';

  onModuleInit(): void {
    // Warm up in the background: the service must boot even if this fails;
    // face endpoints then answer 503 and retry the load on the next call.
    this.ensureReady().catch(() => undefined);
  }

  private ensureReady(): Promise<void> {
    if (!this.ready) {
      this.ready = this.load().catch((error) => {
        this.ready = null;
        this.logger.error(`Face models failed to load: ${(error as Error).message}`);
        throw error;
      });
    }
    return this.ready;
  }

  private async load(): Promise<void> {
    const started = Date.now();
    // The package's "exports" map has no "./" keys, so subpaths can't be
    // required by name: resolve the main entry and load the WASM build by path.
    const distDir = path.dirname(require.resolve('@vladmandic/human'));
    const modelsDir = path.join(distDir, '..', 'models');
    const wasmDir = path.join(path.dirname(require.resolve('@tensorflow/tfjs-backend-wasm')), path.sep);
    registerFileLoader();

    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { Human } = require(path.join(distDir, 'human.node-wasm.js'));
    const human = new Human({
      backend: 'wasm',
      wasmPath: wasmDir,
      modelBasePath: `file://${modelsDir.split(path.sep).join('/')}/`,
      debug: false,
      async: false,
      warmup: 'none',
      cacheSensitivity: 0, // every frame is a different photo: never reuse results
      filter: { enabled: false },
      gesture: { enabled: false },
      body: { enabled: false },
      hand: { enabled: false },
      object: { enabled: false },
      segmentation: { enabled: false },
      face: {
        enabled: true,
        detector: { rotation: true, maxDetected: 3, minConfidence: 0.5, return: false },
        mesh: { enabled: true },
        iris: { enabled: false },
        emotion: { enabled: false },
        description: { enabled: true },
        antispoof: { enabled: true },
        liveness: { enabled: true },
      },
    });
    await human.load();
    this.human = human;
    this.modelVersion = `human-${human.version}-faceres`;
    this.logger.log(`Face models ready (${this.modelVersion}, backend ${tf.getBackend()}) in ${Date.now() - started} ms`);
  }

  /** Analyse one JPEG frame. Throws 422 FACE_IMAGE_INVALID for undecodable input. */
  async analyze(image: Buffer): Promise<FaceObservation> {
    try {
      await this.ensureReady();
    } catch {
      throw new HttpException(
        {
          type: 'FACE_ENGINE_UNAVAILABLE',
          title: 'Verificación facial no disponible',
          status: 503,
          detail: 'La verificación facial no está disponible en este momento. Intenta de nuevo en unos minutos.',
        },
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    const pixels = decodeJpeg(image);
    const run = this.queue.then(() => this.detect(pixels));
    this.queue = run.catch(() => undefined);
    return run;
  }

  similarity(a: number[], b: number[]): number {
    return this.human.match.similarity(a, b);
  }

  private async detect(pixels: { data: Uint8Array; width: number; height: number }): Promise<FaceObservation> {
    const tensor = tf.tensor4d(pixels.data, [1, pixels.height, pixels.width, 3], 'int32');
    let result: HumanLike;
    try {
      result = await this.human.detect(tensor);
    } finally {
      tensor.dispose();
    }
    const faces: HumanLike[] = (result?.face ?? []).filter((f: HumanLike) => f?.embedding?.length);
    if (faces.length === 0) {
      return { count: 0, score: 0, yaw: 0, pitch: 0, live: 0, real: 0, size: 0, embedding: [] };
    }
    const main = faces.reduce((a, b) => ((b.boxRaw?.[2] ?? 0) > (a.boxRaw?.[2] ?? 0) ? b : a));
    const toDeg = (rad: number | undefined) => ((rad ?? 0) * 180) / Math.PI;
    return {
      count: faces.length,
      score: main.score ?? 0,
      yaw: toDeg(main.rotation?.angle?.yaw),
      pitch: toDeg(main.rotation?.angle?.pitch),
      live: typeof main.live === 'number' ? main.live : 0,
      real: typeof main.real === 'number' ? main.real : 0,
      size: main.boxRaw?.[2] ?? 0,
      embedding: Array.from(main.embedding as ArrayLike<number>),
    };
  }
}

/** Embedding ⇄ BYTEA (float32, little endian). */
export function embeddingToBytes(embedding: number[]): Buffer {
  const buf = Buffer.alloc(embedding.length * 4);
  embedding.forEach((v, i) => buf.writeFloatLE(v, i * 4));
  return buf;
}

export function bytesToEmbedding(bytes: Uint8Array): number[] {
  const buf = Buffer.from(bytes);
  const out: number[] = [];
  for (let i = 0; i + 4 <= buf.length; i += 4) out.push(buf.readFloatLE(i));
  return out;
}

let fileLoaderRegistered = false;

/** tfjs without tfjs-node can't read file:// URLs: load model.json + shards with fs. */
function registerFileLoader(): void {
  if (fileLoaderRegistered) return;
  fileLoaderRegistered = true;
  tf.io.registerLoadRouter((url: string | string[]) => {
    if (typeof url !== 'string' || !url.startsWith('file://')) return null;
    const file = url.slice('file://'.length);
    return {
      load: async () => {
        const json = JSON.parse(fs.readFileSync(file, 'utf8'));
        const dir = path.dirname(file);
        const weightSpecs: tf.io.WeightsManifestEntry[] = [];
        const shards: Buffer[] = [];
        for (const group of json.weightsManifest ?? []) {
          weightSpecs.push(...group.weights);
          for (const shard of group.paths) shards.push(fs.readFileSync(path.join(dir, shard)));
        }
        const all = Buffer.concat(shards);
        return {
          modelTopology: json.modelTopology,
          format: json.format,
          generatedBy: json.generatedBy,
          convertedBy: json.convertedBy,
          signature: json.signature,
          userDefinedMetadata: json.userDefinedMetadata,
          weightSpecs,
          weightData: all.buffer.slice(all.byteOffset, all.byteOffset + all.byteLength),
        };
      },
    };
  });
}

/** JPEG → upright RGB pixels (applies the EXIF orientation phones write). */
function decodeJpeg(image: Buffer): { data: Uint8Array; width: number; height: number } {
  let raw: { data: Uint8Array; width: number; height: number };
  try {
    raw = jpeg.decode(image, {
      useTArray: true,
      formatAsRGBA: false,
      maxResolutionInMP: 16,
      maxMemoryUsageInMB: 256,
    }) as { data: Uint8Array; width: number; height: number };
  } catch {
    throw new HttpException(
      {
        type: 'FACE_IMAGE_INVALID',
        title: 'Imagen no válida',
        status: 422,
        detail: 'No pudimos leer la foto. Vuelve a intentarlo.',
      },
      HttpStatus.UNPROCESSABLE_ENTITY,
    );
  }
  return rotate(raw, jpegOrientation(image));
}

/** EXIF Orientation tag (0x0112) of a JPEG, 1 when absent. */
export function jpegOrientation(buf: Buffer): number {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return 1;
  let offset = 2;
  while (offset + 4 <= buf.length) {
    if (buf[offset] !== 0xff) return 1;
    const marker = buf[offset + 1];
    const length = buf.readUInt16BE(offset + 2);
    if (marker === 0xe1 && buf.toString('ascii', offset + 4, offset + 10) === 'Exif\0\0') {
      const tiff = offset + 10;
      const little = buf.toString('ascii', tiff, tiff + 2) === 'II';
      const u16 = (o: number) => (little ? buf.readUInt16LE(o) : buf.readUInt16BE(o));
      const u32 = (o: number) => (little ? buf.readUInt32LE(o) : buf.readUInt32BE(o));
      const ifd = tiff + u32(tiff + 4);
      if (ifd + 2 > buf.length) return 1;
      const entries = u16(ifd);
      for (let i = 0; i < entries; i++) {
        const entry = ifd + 2 + i * 12;
        if (entry + 12 > buf.length) return 1;
        if (u16(entry) === 0x0112) return u16(entry + 8);
      }
      return 1;
    }
    if (marker === 0xda) return 1; // start of scan: no EXIF before the image data
    offset += 2 + length;
  }
  return 1;
}

/** Rotate RGB pixels so the image is upright (mirror flags are irrelevant for faces). */
function rotate(
  img: { data: Uint8Array; width: number; height: number },
  orientation: number,
): { data: Uint8Array; width: number; height: number } {
  // 3/4 = 180°, 6/7 = 90° clockwise, 8/5 = 270° clockwise.
  const turn = orientation === 3 || orientation === 4 ? 180 : orientation === 6 || orientation === 7 ? 90 : orientation === 8 || orientation === 5 ? 270 : 0;
  if (turn === 0) return img;
  const { data, width: w, height: h } = img;
  const out = new Uint8Array(data.length);
  const nw = turn === 180 ? w : h;
  const nh = turn === 180 ? h : w;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let nx: number;
      let ny: number;
      if (turn === 90) {
        nx = h - 1 - y;
        ny = x;
      } else if (turn === 270) {
        nx = y;
        ny = w - 1 - x;
      } else {
        nx = w - 1 - x;
        ny = h - 1 - y;
      }
      const src = (y * w + x) * 3;
      const dst = (ny * nw + nx) * 3;
      out[dst] = data[src];
      out[dst + 1] = data[src + 1];
      out[dst + 2] = data[src + 2];
    }
  }
  return { data: out, width: nw, height: nh };
}
