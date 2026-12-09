import { HttpException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  EmergencyContactsService,
  MAX_EMERGENCY_CONTACTS,
  normalizePhone,
} from '../../src/modules/emergency-contacts/emergency-contacts.service';
import { FavoritesService } from '../../src/modules/favorites/favorites.service';
import { runningAverage } from '../../src/modules/consumers/consumers.repository';
import { ConsumersService } from '../../src/modules/consumers/consumers.service';
import { FileStorageService } from '../../src/infrastructure/storage/file-storage.service';
import { SignedUrlService } from '../../src/infrastructure/storage/signed-url.service';
import { PublicUrlService } from '../../src/infrastructure/storage/public-url.service';
import { toAdminAccountStatus, toClientDto } from '../../src/modules/profiles/profile.mapper';
import { AccountDeletionWorker } from '../../src/modules/clients/account-deletion.worker';
import { isValidBirthday } from '../../src/modules/profiles/dto/profile.dto';

const USER = '33333333-3333-4333-8333-333333333333';
const errType = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return ((e as HttpException).getResponse() as { type: string }).type;
  }
  return 'NO_ERROR';
};
const config = (values: Record<string, unknown>) =>
  ({ get: (k: string) => values[k], getOrThrow: (k: string) => values[k] }) as unknown as ConfigService;

describe('EmergencyContactsService', () => {
  const contact = (o: any = {}) => ({
    id: 'c1', userId: USER, name: 'Ana', phone: '+593991234567', relationship: null,
    isPrimary: true, createdAt: new Date(), updatedAt: new Date(), ...o,
  });

  it('normalises phones and makes the first contact primary', async () => {
    const repo = { count: jest.fn(async () => 0), create: jest.fn(async (_u: string, d: any) => contact(d)) };
    const svc = new EmergencyContactsService(repo as never);
    const res = await svc.create(USER, { name: ' Ana ', phone: '099 123-4567', relationship: 'Madre', isPrimary: false });
    expect(repo.create).toHaveBeenCalledWith(USER, { name: 'Ana', phone: '0991234567', relationship: 'Madre', isPrimary: true });
    expect(res).toMatchObject({ name: 'Ana', relationship: 'Madre', isPrimary: true });
  });

  it('rejects invalid phones and enforces the limit', async () => {
    const repo = { count: jest.fn(async () => MAX_EMERGENCY_CONTACTS), create: jest.fn() };
    const svc = new EmergencyContactsService(repo as never);
    expect(await errType(svc.create(USER, { name: 'X', phone: 'abc-defgh' }))).toBe('INVALID_PHONE');
    expect(await errType(svc.create(USER, { name: 'X', phone: '+593991234567' }))).toBe('EMERGENCY_CONTACTS_LIMIT');
  });

  it('returns { data } and 404 for foreign contacts', async () => {
    const repo = { list: jest.fn(async () => [contact()]), findOwned: jest.fn(async () => null) };
    const svc = new EmergencyContactsService(repo as never);
    expect((await svc.list(USER)).data[0]).toMatchObject({ id: 'c1', relationship: '', isPrimary: true });
    expect(await errType(svc.remove(USER, 'c1'))).toBe('CONTACT_NOT_FOUND');
    expect(normalizePhone('+593 (99) 123.45-67')).toBe('+593991234567');
  });

  it('edits a contact: trims, validates the phone and only hands primary over', async () => {
    const repo = {
      findOwned: jest.fn(async () => contact({ isPrimary: false })),
      update: jest.fn(async (_c: any, d: any) => contact({ isPrimary: false, ...d })),
    };
    const svc = new EmergencyContactsService(repo as never);
    const res = await svc.update(USER, 'c1', { name: ' Luis ', phone: '099 765 4321', relationship: ' ', isPrimary: true });
    expect(repo.update).toHaveBeenCalledWith(expect.objectContaining({ id: 'c1' }), {
      name: 'Luis', phone: '0997654321', relationship: null, isPrimary: true,
    });
    expect(res).toMatchObject({ name: 'Luis', phone: '0997654321', isPrimary: true });

    // isPrimary: false is ignored (one contact always stays primary).
    await svc.update(USER, 'c1', { isPrimary: false });
    expect(repo.update).toHaveBeenLastCalledWith(expect.anything(), {});
    expect(await errType(svc.update(USER, 'c1', { phone: '12' }))).toBe('INVALID_PHONE');
    expect(await errType(svc.update(USER, 'c1', { name: '  ' }))).toBe('INVALID_NAME');
    repo.findOwned.mockResolvedValueOnce(null as never);
    expect(await errType(svc.update(USER, 'c1', { name: 'X' }))).toBe('CONTACT_NOT_FOUND');
  });
});

describe('FavoritesService', () => {
  it('maps decimals to numeric lat/lng', async () => {
    const row = { id: 'f1', userId: USER, label: 'Casa', address: 'Av. X', latitude: '-0.180653', longitude: '-78.467834', createdAt: new Date() };
    const repo = { list: jest.fn(async () => [row]), count: jest.fn(async () => 0), create: jest.fn(async () => row) };
    const svc = new FavoritesService(repo as never);
    const res = await svc.list(USER);
    expect(res.data[0]).toMatchObject({ lat: -0.180653, lng: -78.467834, label: 'Casa' });
    await svc.create(USER, { label: ' Casa ', address: ' Av. X ', lat: -0.18, lng: -78.46 });
    expect(repo.create).toHaveBeenCalledWith(USER, { label: 'Casa', address: 'Av. X', lat: -0.18, lng: -78.46 });
  });
});

describe('ratings', () => {
  it('runningAverage starts from the first score and stays within 1..5', () => {
    expect(runningAverage(5, 0, 3)).toBe(3);
    expect(runningAverage(4, 1, 5)).toBe(4.5);
    expect(runningAverage(4.5, 2, 1)).toBe(3.33);
  });

  it('ConsumersService.onRatingCreated applies valid ratings once per rating id', async () => {
    const repo = { applyRating: jest.fn(async () => true) };
    const svc = new ConsumersService({} as never, {} as never, repo as never, {} as never);
    await svc.onRatingCreated({ ratingId: 'r1', toUserId: USER, roleRated: 'DRIVER', score: 4 });
    expect(repo.applyRating).toHaveBeenCalledWith('DRIVER', USER, 4, 'rating.created:r1');
    await svc.onRatingCreated({ ratingId: 'r2', toUserId: USER, roleRated: 'DRIVER', score: 9 });
    await svc.onRatingCreated({ ratingId: 'r3', toUserId: 'not-a-uuid', roleRated: 'CLIENT', score: 4 });
    expect(repo.applyRating).toHaveBeenCalledTimes(1);
  });

  it('ConsumersService takes suspended drivers offline', async () => {
    const repo = { setAccountStatus: jest.fn(), isDriver: jest.fn(async () => true) };
    const availability = { setOffline: jest.fn() };
    const svc = new ConsumersService({} as never, {} as never, repo as never, availability as never);
    await svc.onUserStatusChanged({ userId: USER, oldStatus: 'ACTIVE', newStatus: 'SUSPENDED' });
    expect(repo.setAccountStatus).toHaveBeenCalledWith(USER, 'SUSPENDED');
    expect(availability.setOffline).toHaveBeenCalledWith(USER, 'ACCOUNT_SUSPENDED');
  });

  it('ConsumersService maps location.driver_went_offline payloads to handleGpsTimeout', async () => {
    const availability = { handleGpsTimeout: jest.fn() };
    const svc = new ConsumersService({} as never, {} as never, {} as never, availability as never);
    await svc.onDriverWentOffline({
      driverId: USER, reason: 'GPS_TTL_EXPIRED', tripInstanceId: 't1', lastSeenAt: '2026-11-18T10:00:00Z',
      lat: '-0.18', lng: -78.46, timestamp: '2026-11-18T10:00:30Z',
    });
    expect(availability.handleGpsTimeout).toHaveBeenCalledWith({
      driverId: USER, tripInstanceId: 't1', requestId: undefined,
      lastSeenAt: '2026-11-18T10:00:00Z', lat: -0.18, lng: -78.46,
    });
    await svc.onDriverWentOffline({ driverId: 'nope' });
    expect(availability.handleGpsTimeout).toHaveBeenCalledTimes(1);
  });

  it('ConsumersService pre-creates profiles on user.registered', async () => {
    const profiles = { createDriverIfAbsent: jest.fn(), createClientIfAbsent: jest.fn() };
    const svc = new ConsumersService({} as never, profiles as never, {} as never, {} as never);
    await svc.onUserRegistered({ userId: USER, role: 'DRIVER', phone: '+593990000003' });
    expect(profiles.createDriverIfAbsent).toHaveBeenCalledWith(USER, { phone: '+593990000003' });
    expect(profiles.createClientIfAbsent).not.toHaveBeenCalled();
  });
});

describe('file handling', () => {
  it('detects file types from magic bytes', () => {
    expect(FileStorageService.detectMime(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(FileStorageService.detectMime(Buffer.from('%PDF-1.7'))).toBe('application/pdf');
    expect(FileStorageService.detectMime(Buffer.from('<svg></svg>'))).toBeNull();
  });

  it('signed document URLs verify, expire and reject tampering', () => {
    const cfg = config({ JWT_ACCESS_SECRET: 'x'.repeat(40), FILE_URL_TTL_SECONDS: 60, PUBLIC_FILES_BASE_URL: '' });
    const signer = new SignedUrlService(cfg, new PublicUrlService(cfg));
    const now = Date.UTC(2026, 10, 17);
    const url = new URL(signer.documentUrl('doc-1', now), 'http://x');
    const exp = url.searchParams.get('exp')!;
    const sig = url.searchParams.get('sig')!;
    expect(url.pathname).toBe('/api/v1/users/drivers/documents/doc-1/file');
    expect(signer.verify('doc-1', exp, sig, now)).toBe(true);
    expect(signer.verify('doc-2', exp, sig, now)).toBe(false);
    expect(signer.verify('doc-1', exp, sig, now + 61_000)).toBe(false);
    expect(signer.verify('doc-1', String(Number(exp) + 1), sig, now)).toBe(false);
  });

  it('PublicUrlService prefixes relative paths only when a base is configured', () => {
    expect(new PublicUrlService(config({})).toPublic('/api/v1/users/avatars/a.jpg')).toBe('/api/v1/users/avatars/a.jpg');
    const svc = new PublicUrlService(config({ PUBLIC_FILES_BASE_URL: 'https://api.ruky.ec/' }));
    expect(svc.toPublic('/api/v1/users/avatars/a.jpg')).toBe('https://api.ruky.ec/api/v1/users/avatars/a.jpg');
    expect(svc.toPublic('https://cdn/x.jpg')).toBe('https://cdn/x.jpg');
  });
});

describe('profile mapping', () => {
  it('maps the passenger contract and profile completeness', () => {
    const p: any = {
      id: USER, firstName: 'Ana', lastName: '', phone: '+5939', email: null, avatarUrl: null, bio: null,
      ratingAsClient: '4.80', totalTrips: 2, accountStatus: 'ACTIVE', deletionRequestedAt: new Date('2026-11-10T00:00:00Z'),
      createdAt: new Date(), updatedAt: new Date(),
    };
    const dto = toClientDto(p, (u) => u ?? null, 7);
    expect(dto).toMatchObject({ id: USER, firstName: 'Ana', lastName: null, isProfileComplete: false, ratingAsClient: 4.8 });
    expect(dto.scheduledDeletionAt).toBe('2026-11-17T00:00:00.000Z');
  });

  it('includes the blood type (null when not given)', () => {
    const base: any = {
      id: USER, firstName: 'Ana', lastName: 'P', phone: '', email: null, avatarUrl: null, bio: null,
      ratingAsClient: '5', totalTrips: 0, accountStatus: 'ACTIVE', deletionRequestedAt: null,
      createdAt: new Date(), updatedAt: new Date(),
    };
    expect(toClientDto({ ...base, bloodType: 'AB-' }, (u) => u ?? null, 7).bloodType).toBe('AB-');
    expect(toClientDto({ ...base, bloodType: null }, (u) => u ?? null, 7).bloodType).toBeNull();
    expect(toClientDto({ ...base, birthday: '03-25' }, (u) => u ?? null, 7).birthday).toBe('03-25');
  });

  it('validates birthdays as MM-DD without the year', () => {
    expect(isValidBirthday('03-25')).toBe(true);
    expect(isValidBirthday('02-29')).toBe(true);
    expect(isValidBirthday('02-30')).toBe(false);
    expect(isValidBirthday('04-31')).toBe(false);
    expect(isValidBirthday('13-01')).toBe(false);
    expect(isValidBirthday('1990-03-25')).toBe(false);
  });

  it('maps account status for admin-web', () => {
    expect(toAdminAccountStatus('ACTIVE')).toBe('ACTIVE');
    expect(toAdminAccountStatus('SUSPENDED')).toBe('SUSPENDED');
    expect(toAdminAccountStatus('PENDING_VERIFICATION')).toBe('INACTIVE');
    expect(toAdminAccountStatus('ACTIVE', new Date())).toBe('INACTIVE');
  });

  it('anonymous names are deterministic and do not leak the id', () => {
    const name = AccountDeletionWorker.anonymousName(USER);
    expect(name).toMatch(/^eliminado #[0-9a-f]{8}$/);
    expect(name).toBe(AccountDeletionWorker.anonymousName(USER));
    expect(name).not.toContain(USER.slice(0, 8));
  });
});
