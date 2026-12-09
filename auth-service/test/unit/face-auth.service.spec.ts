import { HttpException, HttpStatus } from '@nestjs/common';
import { UserRole, UserStatus } from '@prisma/client';
import { FaceAuthService } from '../../src/modules/face/face-auth.service';
import { FaceObservation, embeddingToBytes } from '../../src/modules/face/face-engine.service';

const PHONE = '+593991234567';
const CHALLENGE = '0b9f3c1e-8a52-4a8e-9d6a-2f1c5e7b9a10';
// Tiny valid-looking JPEG payload (starts with FF D8); the engine is mocked.
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(200, 1)]).toString('base64');

const ME = [1, 0, 0];
const SOMEONE_ELSE = [0, 1, 0];

const obs = (o: Partial<FaceObservation> = {}): FaceObservation => ({
  count: 1,
  score: 0.99,
  yaw: 0,
  pitch: 0,
  live: 0.99,
  real: 0.8,
  size: 0.4,
  embedding: ME,
  ...o,
});

const baseUser = (o: Record<string, unknown> = {}) => ({
  id: 'u1',
  phone: PHONE,
  email: null,
  firstName: 'Ana',
  lastName: 'P',
  role: UserRole.CLIENT,
  status: UserStatus.ACTIVE,
  avatarUrl: null,
  language: 'es',
  createdAt: new Date(),
  updatedAt: new Date(),
  faceTemplate: null as unknown,
  ...o,
});

const CONFIG: Record<string, number> = {
  FACE_MATCH_THRESHOLD: 0.5,
  FACE_SAME_PERSON_THRESHOLD: 0.4,
  FACE_MIN_LIVENESS: 0.5,
  FACE_MIN_REAL: 0,
  FACE_FRONT_MAX_YAW: 15,
  FACE_TURN_MIN_YAW: 18,
  FACE_MIN_SIZE: 0.15,
  FACE_MAX_ATTEMPTS: 5,
  FACE_LOCK_SECONDS: 900,
  FACE_CHALLENGE_TTL_SECONDS: 180,
  LOGIN_RATE_LIMIT_MAX: 10,
  LOGIN_RATE_LIMIT_WINDOW_SECONDS: 300,
};

describe('FaceAuthService', () => {
  let store: Map<string, string>;
  let counters: Map<string, number>;
  let prisma: any;
  let rabbitmq: { publish: jest.Mock };
  let engine: { analyze: jest.Mock; similarity: jest.Mock; modelVersion: string };
  let service: FaceAuthService;
  let tokens: { emitTokenPair: jest.Mock };

  const dto = (o: Record<string, unknown> = {}) =>
    ({ phone: PHONE, challengeId: CHALLENGE, frontImage: JPEG, turnImage: JPEG, ...o }) as any;

  const frames = (front: FaceObservation, turn: FaceObservation) => {
    engine.analyze.mockResolvedValueOnce(front).mockResolvedValueOnce(turn);
  };

  const expectProblem = async (p: Promise<unknown>, status: number, type: string) => {
    try {
      await p;
    } catch (e) {
      expect(e).toBeInstanceOf(HttpException);
      expect((e as HttpException).getStatus()).toBe(status);
      expect((e as HttpException).getResponse()).toMatchObject({ type });
      return;
    }
    throw new Error(`expected ${type}`);
  };

  beforeEach(() => {
    store = new Map([[`face_ch:${CHALLENGE}`, JSON.stringify({ phone: PHONE })]]);
    counters = new Map();
    const redis = {
      set: jest.fn(async (k: string, v: string) => void store.set(k, v)),
      get: jest.fn(async (k: string) => store.get(k) ?? null),
      del: jest.fn(async (k: string) => void (store.delete(k), counters.delete(k))),
      exists: jest.fn(async (k: string) => store.has(k)),
      incr: jest.fn(async (k: string) => {
        const n = (counters.get(k) ?? 0) + 1;
        counters.set(k, n);
        return n;
      }),
      expire: jest.fn(),
      ttl: jest.fn(async () => 600),
    };
    prisma = {
      user: { findUnique: jest.fn(), create: jest.fn(), update: jest.fn() },
      faceTemplate: { create: jest.fn(), update: jest.fn() },
      loginAttempt: { create: jest.fn() },
    };
    rabbitmq = { publish: jest.fn() };
    // Cosine-like similarity on the toy vectors: 1 if equal, 0 otherwise.
    engine = {
      analyze: jest.fn(),
      similarity: jest.fn((a: number[], b: number[]) => (a.join() === b.join() ? 0.9 : 0.1)),
      modelVersion: 'test',
    };
    tokens = { emitTokenPair: jest.fn(async () => ({ accessToken: 'a', refreshToken: 'r', expiresIn: 900 })) };
    const config = { getOrThrow: (k: string) => CONFIG[k] };
    service = new FaceAuthService(prisma, redis as any, rabbitmq as any, tokens as any, engine as any, config as any);
  });

  it('registers a new passenger with the face when register=true', async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.user.create.mockResolvedValue(baseUser({ id: 'new', firstName: '', lastName: '' }));
    frames(obs(), obs({ yaw: 30 }));

    const res = await service.verify(dto({ register: true }), '1.1.1.1', 'ua');

    expect(res).toMatchObject({ enrolled: true, isNewUser: true, accessToken: 'a' });
    expect(prisma.user.create.mock.calls[0][0].data).toMatchObject({
      phone: PHONE,
      role: UserRole.CLIENT,
      status: UserStatus.ACTIVE,
      faceTemplate: { create: expect.any(Object) },
    });
    expect(rabbitmq.publish).toHaveBeenCalledWith('user.registered', expect.objectContaining({ userId: 'new' }));
    expect(rabbitmq.publish).toHaveBeenCalledWith('user.verified', expect.objectContaining({ userId: 'new' }));
  });

  it('answers 404 for an unknown phone without register (driver app)', async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    await expectProblem(service.verify(dto(), 'ip', 'ua'), HttpStatus.NOT_FOUND, 'PHONE_NOT_FOUND');
    expect(engine.analyze).not.toHaveBeenCalled();
  });

  it('enrolls the face on the first face login of an existing account', async () => {
    prisma.user.findUnique.mockResolvedValue(baseUser({ role: UserRole.DRIVER }));
    frames(obs(), obs({ yaw: -25 }));

    const res = await service.verify(dto(), 'ip', 'ua');

    expect(res.enrolled).toBe(true);
    expect(prisma.faceTemplate.create).toHaveBeenCalledWith({ data: expect.objectContaining({ userId: 'u1' }) });
  });

  it('logs in when the face matches the stored template', async () => {
    prisma.user.findUnique.mockResolvedValue(baseUser({ faceTemplate: { embedding: embeddingToBytes(ME) } }));
    frames(obs(), obs({ yaw: 25 }));

    const res = await service.verify(dto(), 'ip', 'ua');

    expect(res).toMatchObject({ enrolled: false, isNewUser: false, refreshToken: 'r' });
    expect(prisma.faceTemplate.update).toHaveBeenCalled();
    expect(rabbitmq.publish).toHaveBeenCalledWith('user.logged_in', expect.objectContaining({ method: 'FACE' }));
  });

  it('rejects another face and locks the account after 5 failures', async () => {
    prisma.user.findUnique.mockResolvedValue(baseUser({ faceTemplate: { embedding: embeddingToBytes(ME) } }));

    for (let i = 1; i <= 4; i++) {
      store.set(`face_ch:${CHALLENGE}`, JSON.stringify({ phone: PHONE }));
      frames(obs({ embedding: SOMEONE_ELSE }), obs({ embedding: SOMEONE_ELSE, yaw: 25 }));
      await expectProblem(service.verify(dto(), 'ip', 'ua'), HttpStatus.UNAUTHORIZED, 'FACE_MISMATCH');
    }
    store.set(`face_ch:${CHALLENGE}`, JSON.stringify({ phone: PHONE }));
    frames(obs({ embedding: SOMEONE_ELSE }), obs({ embedding: SOMEONE_ELSE, yaw: 25 }));
    await expectProblem(service.verify(dto(), 'ip', 'ua'), HttpStatus.TOO_MANY_REQUESTS, 'FACE_LOCKED');

    // Locked: even the right face is refused until support resets it / it expires.
    await expectProblem(service.challenge(PHONE, 'ip'), HttpStatus.TOO_MANY_REQUESTS, 'FACE_LOCKED');
  });

  it('requires the head turn and a frontal first frame (not counted as failures)', async () => {
    prisma.user.findUnique.mockResolvedValue(baseUser({ faceTemplate: { embedding: embeddingToBytes(ME) } }));
    frames(obs(), obs({ yaw: 5 }));
    await expectProblem(service.verify(dto(), 'ip', 'ua'), 422, 'FACE_NO_TURN');

    store.set(`face_ch:${CHALLENGE}`, JSON.stringify({ phone: PHONE }));
    frames(obs({ yaw: 30 }), obs({ yaw: 60 }));
    await expectProblem(service.verify(dto(), 'ip', 'ua'), 422, 'FACE_NOT_FRONTAL');

    store.set(`face_ch:${CHALLENGE}`, JSON.stringify({ phone: PHONE }));
    frames(obs({ count: 2 }), obs({ yaw: 30 }));
    await expectProblem(service.verify(dto(), 'ip', 'ua'), 422, 'FACE_MULTIPLE');

    expect(counters.get('face_fail:u1')).toBeUndefined();
  });

  it('treats two different people in the frames as a failed (spoof) attempt', async () => {
    prisma.user.findUnique.mockResolvedValue(baseUser({ faceTemplate: { embedding: embeddingToBytes(ME) } }));
    frames(obs(), obs({ embedding: SOMEONE_ELSE, yaw: 30 }));
    await expectProblem(service.verify(dto(), 'ip', 'ua'), HttpStatus.UNAUTHORIZED, 'FACE_LIVENESS_FAILED');
    expect(counters.get('face_fail:u1')).toBe(1);
  });

  it('accepts a challenge only once and only for its phone', async () => {
    prisma.user.findUnique.mockResolvedValue(baseUser({ faceTemplate: { embedding: embeddingToBytes(ME) } }));
    await expectProblem(service.verify(dto({ phone: '+593990000000' }), 'ip', 'ua'), 400, 'FACE_CHALLENGE_INVALID');
    // The failed call consumed it.
    await expectProblem(service.verify(dto(), 'ip', 'ua'), 400, 'FACE_CHALLENGE_INVALID');
  });

  it('refuses staff accounts and suspended users', async () => {
    prisma.user.findUnique.mockResolvedValueOnce(baseUser({ role: UserRole.ADMIN }));
    await expectProblem(service.challenge(PHONE, 'ip'), HttpStatus.FORBIDDEN, 'FACE_LOGIN_NOT_ALLOWED');
    prisma.user.findUnique.mockResolvedValueOnce(baseUser({ status: UserStatus.SUSPENDED }));
    await expectProblem(service.challenge(PHONE, 'ip'), HttpStatus.FORBIDDEN, 'ACCOUNT_SUSPENDED');
  });

  it('challenge reports whether the account and its face exist', async () => {
    prisma.user.findUnique.mockResolvedValueOnce(null);
    await expect(service.challenge(PHONE, 'ip')).resolves.toMatchObject({ accountExists: false, faceEnrolled: false });
    prisma.user.findUnique.mockResolvedValueOnce(baseUser({ faceTemplate: { userId: 'u1' } }));
    await expect(service.challenge(PHONE, 'ip')).resolves.toMatchObject({ accountExists: true, faceEnrolled: true });
  });

  describe('one account, passenger and driver', () => {
    const withFace = (o: Record<string, unknown> = {}) => baseUser({ faceTemplate: { embedding: embeddingToBytes(ME) }, ...o });

    it('a driver signing in to the passenger app gets a CLIENT session', async () => {
      prisma.user.findUnique.mockResolvedValue(withFace({ role: UserRole.DRIVER }));
      frames(obs(), obs({ yaw: 30 }));
      const res = await service.verify(dto({ app: 'PASSENGER' }), '1.1.1.1', 'ua');
      expect(tokens.emitTokenPair).toHaveBeenCalledWith('u1', UserRole.CLIENT);
      expect(res.user.role).toBe(UserRole.CLIENT);
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('a driver in the driver app gets a DRIVER session', async () => {
      prisma.user.findUnique.mockResolvedValue(withFace({ role: UserRole.DRIVER }));
      frames(obs(), obs({ yaw: 30 }));
      await service.verify(dto({ app: 'DRIVER' }), '1.1.1.1', 'ua');
      expect(tokens.emitTokenPair).toHaveBeenCalledWith('u1', UserRole.DRIVER);
    });

    it('a passenger in the driver app must register (no face attempt used)', async () => {
      prisma.user.findUnique.mockResolvedValue(withFace());
      await expectProblem(service.verify(dto({ app: 'DRIVER' }), '1.1.1.1', 'ua'), HttpStatus.FORBIDDEN, 'NOT_A_DRIVER');
      expect(engine.analyze).not.toHaveBeenCalled();
    });

    it('a passenger registering in the driver app becomes a driver after the face matches', async () => {
      prisma.user.findUnique.mockResolvedValue(withFace());
      prisma.user.update.mockResolvedValue(baseUser({ role: UserRole.DRIVER }));
      frames(obs(), obs({ yaw: 30 }));
      const res = await service.verify(dto({ app: 'DRIVER', register: true }), '1.1.1.1', 'ua');
      expect(prisma.user.update).toHaveBeenCalledWith({ where: { id: 'u1' }, data: { role: UserRole.DRIVER } });
      expect(rabbitmq.publish).toHaveBeenCalledWith('user.registered', expect.objectContaining({ userId: 'u1', role: UserRole.DRIVER }));
      expect(tokens.emitTokenPair).toHaveBeenCalledWith('u1', UserRole.DRIVER);
      expect(res.becameDriver).toBe(true);
    });

    it('a passenger whose face does not match is not converted', async () => {
      prisma.user.findUnique.mockResolvedValue(withFace());
      frames(obs({ embedding: SOMEONE_ELSE }), obs({ embedding: SOMEONE_ELSE, yaw: 30 }));
      await expectProblem(service.verify(dto({ app: 'DRIVER', register: true }), '1.1.1.1', 'ua'), HttpStatus.UNAUTHORIZED, 'FACE_MISMATCH');
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('a new phone registering in the driver app creates a DRIVER account', async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      prisma.user.create.mockResolvedValue(baseUser({ id: 'new', role: UserRole.DRIVER, firstName: '', lastName: '' }));
      frames(obs(), obs({ yaw: 30 }));
      await service.verify(dto({ app: 'DRIVER', register: true }), '1.1.1.1', 'ua');
      expect(prisma.user.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ role: UserRole.DRIVER }) }));
      expect(tokens.emitTokenPair).toHaveBeenCalledWith('new', UserRole.DRIVER);
    });
  });
});
