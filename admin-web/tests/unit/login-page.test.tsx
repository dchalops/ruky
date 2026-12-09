import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BrowserRouter } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { AuthContext } from '@/hooks/use-auth';
import { LoginPage } from '@/features/auth/login-page';
import { queryClient } from '@/lib/query-client';
import type { AdminUser } from '@/types';

const mockLogin = vi.fn();
const mockVerifyTwoFactor = vi.fn();
const mockLogout = vi.fn();
const mockHasRole = vi.fn().mockReturnValue(true);

const mockAuth = {
  user: null as AdminUser | null,
  isLoading: false,
  login: mockLogin,
  verifyTwoFactor: mockVerifyTwoFactor,
  logout: mockLogout,
  hasRole: mockHasRole,
};

function renderLoginPage() {
  return render(
    <QueryClientProvider client={queryClient}>
      <AuthContext.Provider value={mockAuth}>
        <BrowserRouter>
          <LoginPage />
        </BrowserRouter>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

describe('LoginPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders login form', () => {
    renderLoginPage();

    expect(screen.getByLabelText('Email')).toBeInTheDocument();
    expect(screen.getByLabelText('Contraseña')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Iniciar sesión' })).toBeInTheDocument();
  });

  it('shows validation errors for empty fields', async () => {
    renderLoginPage();
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: 'Iniciar sesión' }));

    await waitFor(() => {
      expect(screen.getByText(/email.*válido/i)).toBeInTheDocument();
    });
  });

  it('calls login on valid submit', async () => {
    mockLogin.mockResolvedValueOnce({ requiresTwoFactor: false });
    renderLoginPage();
    const user = userEvent.setup();

    await user.type(screen.getByLabelText('Email'), 'admin@ruky.ec');
    await user.type(screen.getByLabelText('Contraseña'), 'password123');
    await user.click(screen.getByRole('button', { name: 'Iniciar sesión' }));

    await waitFor(() => {
      expect(mockLogin).toHaveBeenCalledWith({
        email: 'admin@ruky.ec',
        password: 'password123',
      });
    });
  });

  it('shows 2FA input when required', async () => {
    mockLogin.mockResolvedValueOnce({ requiresTwoFactor: true, tempToken: 'temp-123' });
    renderLoginPage();
    const user = userEvent.setup();

    await user.type(screen.getByLabelText('Email'), 'admin@ruky.ec');
    await user.type(screen.getByLabelText('Contraseña'), 'password123');
    await user.click(screen.getByRole('button', { name: 'Iniciar sesión' }));

    await waitFor(() => {
      expect(screen.getByLabelText('Código 2FA')).toBeInTheDocument();
    });
  });

  it('shows error on login failure', async () => {
    mockLogin.mockRejectedValueOnce(new Error('Credenciales inválidas'));
    renderLoginPage();
    const user = userEvent.setup();

    await user.type(screen.getByLabelText('Email'), 'admin@ruky.ec');
    await user.type(screen.getByLabelText('Contraseña'), 'wrong');
    await user.click(screen.getByRole('button', { name: 'Iniciar sesión' }));

    await waitFor(() => {
      expect(screen.getByText(/credenciales inválidas/i)).toBeInTheDocument();
    });
  });
});
