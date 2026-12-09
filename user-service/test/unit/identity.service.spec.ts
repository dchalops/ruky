import { IdentityService } from '../../src/modules/profiles/identity.service';
import { AuthUser } from '../../src/common/decorators/current-user.decorator';

const USER_ID = '22222222-2222-4222-8222-222222222222';
const user: AuthUser = { userId: USER_ID, role: 'CLIENT', token: 'jwt' };

const identity = {
  id: USER_ID,
  phone: '+593990000002',
  email: 'ana@example.com',
  firstName: 'Ana',
  lastName: 'López',
  role: 'CLIENT',
  status: 'ACTIVE',
  avatarUrl: null,
};

function setup(existing: any, authResult: any = identity) {
  const repo = {
    findClient: jest.fn(async () => existing),
    createClientIfAbsent: jest.fn(async (id: string, seed: any) => ({ id, ...seed })),
    updateClient: jest.fn(async (id: string, data: any) => ({ ...existing, ...data })),
  };
  const auth = { getMe: jest.fn(async () => authResult) };
  return { service: new IdentityService(repo as never, auth as never), repo, auth };
}

describe('IdentityService.ensureClient', () => {
  it('creates the profile lazily from auth-service identity', async () => {
    const { service, repo, auth } = setup(null);
    const p = await service.ensureClient(user);
    expect(auth.getMe).toHaveBeenCalledWith('jwt');
    expect(repo.createClientIfAbsent).toHaveBeenCalledWith(
      USER_ID,
      expect.objectContaining({ firstName: 'Ana', phone: '+593990000002', identitySyncedAt: expect.any(Date) }),
    );
    expect(p.firstName).toBe('Ana');
  });

  it('still creates an (unsynced) profile when auth-service is unavailable', async () => {
    const { service, repo } = setup(null, null);
    await service.ensureClient(user);
    expect(repo.createClientIfAbsent).toHaveBeenCalledWith(USER_ID, {});
  });

  it('does not call auth-service once identity has been synced', async () => {
    const { service, auth } = setup({ id: USER_ID, identitySyncedAt: new Date(), firstName: 'Local' });
    const p = await service.ensureClient(user);
    expect(auth.getMe).not.toHaveBeenCalled();
    expect(p.firstName).toBe('Local');
  });

  it('fills only empty fields of a profile pre-created from user.registered', async () => {
    const { service, repo } = setup({
      id: USER_ID,
      identitySyncedAt: null,
      firstName: '',
      lastName: '',
      phone: '+593990000002',
      email: null,
      avatarUrl: null,
    });
    await service.ensureClient(user);
    expect(repo.updateClient).toHaveBeenCalledWith(
      USER_ID,
      expect.objectContaining({ firstName: 'Ana', lastName: 'López', email: 'ana@example.com' }),
    );
  });

  it('backs off identity sync retries after a failure', async () => {
    const unsynced = { id: USER_ID, identitySyncedAt: null, firstName: '', lastName: '', phone: '', email: null, avatarUrl: null };
    const { service, auth } = setup(unsynced, null);
    await service.ensureClient(user);
    await service.ensureClient(user);
    await service.ensureClient(user);
    expect(auth.getMe).toHaveBeenCalledTimes(1);
  });

  it('ignores an identity that belongs to another user', async () => {
    const { service, repo } = setup(null, { ...identity, id: 'other' });
    await service.ensureClient(user);
    expect(repo.createClientIfAbsent).toHaveBeenCalledWith(USER_ID, {});
  });
});
