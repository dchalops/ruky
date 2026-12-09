import { renderHook, act, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useAuthProvider } from '@/hooks/use-auth';
import api from '@/lib/api';

vi.mock('@/lib/api', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
  },
}));

const mockApi = api as unknown as {
  get: ReturnType<typeof vi.fn>;
  post: ReturnType<typeof vi.fn>;
};

describe('useAuthProvider', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
  });

  it('starts with null user and finishes loading', async () => {
    const { result } = renderHook(() => useAuthProvider());

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });
    expect(result.current.user).toBeNull();
  });

  it('loads existing user from token on mount', async () => {
    localStorage.setItem('access_token', 'test-token');
    mockApi.get.mockResolvedValueOnce({
      data: { id: '1', email: 'admin@ruky.ec', name: 'Admin', role: 'ADMIN', twoFactorEnabled: false },
    });

    const { result } = renderHook(() => useAuthProvider());

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });
    expect(result.current.user).toEqual({
      id: '1',
      email: 'admin@ruky.ec',
      name: 'Admin',
      role: 'ADMIN',
      twoFactorEnabled: false,
    });
  });

  it('login stores tokens and fetches user', async () => {
    mockApi.post.mockResolvedValueOnce({
      data: { accessToken: 'at', refreshToken: 'rt', requiresTwoFactor: false },
    });
    mockApi.get.mockResolvedValueOnce({
      data: { id: '1', email: 'admin@ruky.ec', name: 'Admin', role: 'ADMIN', twoFactorEnabled: false },
    });

    const { result } = renderHook(() => useAuthProvider());

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    let loginResult: { requiresTwoFactor: boolean };
    await act(async () => {
      loginResult = await result.current.login({
        email: 'admin@ruky.ec',
        password: 'pass',
      });
    });

    expect(loginResult!.requiresTwoFactor).toBe(false);
    expect(localStorage.getItem('access_token')).toBe('at');
    expect(localStorage.getItem('refresh_token')).toBe('rt');
    expect(result.current.user?.email).toBe('admin@ruky.ec');
  });

  it('login returns requiresTwoFactor when needed', async () => {
    mockApi.post.mockResolvedValueOnce({
      data: { requiresTwoFactor: true, tempToken: 'temp-123' },
    });

    const { result } = renderHook(() => useAuthProvider());
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    let loginResult: { requiresTwoFactor: boolean; tempToken?: string };
    await act(async () => {
      loginResult = await result.current.login({
        email: 'admin@ruky.ec',
        password: 'pass',
      });
    });

    expect(loginResult!.requiresTwoFactor).toBe(true);
    expect(loginResult!.tempToken).toBe('temp-123');
    expect(result.current.user).toBeNull();
  });

  it('logout clears tokens and user', async () => {
    localStorage.setItem('access_token', 'at');
    localStorage.setItem('refresh_token', 'rt');
    mockApi.get.mockResolvedValueOnce({
      data: { id: '1', email: 'admin@ruky.ec', name: 'Admin', role: 'ADMIN', twoFactorEnabled: false },
    });

    const { result } = renderHook(() => useAuthProvider());
    await waitFor(() => expect(result.current.user).not.toBeNull());

    act(() => result.current.logout());

    expect(result.current.user).toBeNull();
    expect(localStorage.getItem('access_token')).toBeNull();
    expect(localStorage.getItem('refresh_token')).toBeNull();
  });

  it('hasRole checks user role', async () => {
    localStorage.setItem('access_token', 'at');
    mockApi.get.mockResolvedValueOnce({
      data: { id: '1', email: 'admin@ruky.ec', name: 'Admin', role: 'ADMIN', twoFactorEnabled: false },
    });

    const { result } = renderHook(() => useAuthProvider());
    await waitFor(() => expect(result.current.user).not.toBeNull());

    expect(result.current.hasRole('ADMIN')).toBe(true);
    expect(result.current.hasRole('SUPER_ADMIN')).toBe(false);
    expect(result.current.hasRole('ADMIN', 'SUPER_ADMIN')).toBe(true);
  });
});
