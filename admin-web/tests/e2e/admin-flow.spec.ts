import { test, expect } from '@playwright/test';

test.describe('Admin flow', () => {
  test.beforeEach(async ({ page }) => {
    // Mock API responses
    await page.route('**/api/v1/admin/auth/login', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          accessToken: 'test-access-token',
          refreshToken: 'test-refresh-token',
          requiresTwoFactor: false,
        }),
      }),
    );

    await page.route('**/api/v1/admin/me', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          id: '1',
          email: 'admin@ruky.ec',
          name: 'Test Admin',
          role: 'ADMIN',
          twoFactorEnabled: false,
        }),
      }),
    );

    await page.route('**/api/v1/admin/dashboard/kpis', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          activeTrips: 15,
          onlineDrivers: 8,
          revenueToday: 245.5,
          newBookingsToday: 32,
        }),
      }),
    );

    await page.route('**/api/v1/admin/dashboard/drivers/locations', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([]),
      }),
    );

    await page.route('**/api/v1/admin/dashboard/alerts', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([]),
      }),
    );

    await page.route('**/api/v1/admin/dashboard/bookings/recent*', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([]),
      }),
    );

    await page.route('**/api/v1/admin/routes*', (route) => {
      if (route.request().method() === 'GET') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: [
              {
                id: 'r-1',
                name: 'Ecovía Norte-Sur',
                shortName: 'EC1',
                categoryName: 'Ecovía',
                pricePerSeat: 0.35,
                status: 'ACTIVE',
                stops: [
                  { id: 's1', name: 'Terminal Norte', lat: -0.1, lng: -78.5, order: 0, geofenceRadiusM: 100 },
                  { id: 's2', name: 'Terminal Sur', lat: -0.3, lng: -78.5, order: 1, geofenceRadiusM: 100 },
                ],
                schedulesCount: 5,
                createdAt: '2024-01-01T00:00:00Z',
              },
            ],
            total: 1,
            page: 1,
            limit: 20,
            totalPages: 1,
          }),
        });
      }
      return route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({ id: 'r-new', name: 'Nueva Ruta' }),
      });
    });
  });

  test('login → dashboard shows KPIs', async ({ page }) => {
    await page.goto('/login');

    // Fill login form
    await page.getByLabel('Email').fill('admin@ruky.ec');
    await page.getByLabel('Contraseña').fill('password123');
    await page.getByRole('button', { name: 'Iniciar sesión' }).click();

    // Should redirect to dashboard
    await expect(page).toHaveURL('/');

    // KPIs should be visible
    await expect(page.getByText('Viajes activos')).toBeVisible();
    await expect(page.getByText('Conductores en línea')).toBeVisible();
    await expect(page.getByText('Ingresos hoy')).toBeVisible();
    await expect(page.getByText('Reservas nuevas')).toBeVisible();
  });

  test('navigate to routes and see list', async ({ page }) => {
    // Login first
    await page.goto('/login');
    await page.getByLabel('Email').fill('admin@ruky.ec');
    await page.getByLabel('Contraseña').fill('password123');
    await page.getByRole('button', { name: 'Iniciar sesión' }).click();

    // Navigate to routes
    await page.getByRole('link', { name: 'Rutas' }).click();
    await expect(page).toHaveURL('/routes');

    // Should see route in table
    await expect(page.getByText('Ecovía Norte-Sur')).toBeVisible();
  });

  test('navigate to routes → create route starts form', async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel('Email').fill('admin@ruky.ec');
    await page.getByLabel('Contraseña').fill('password123');
    await page.getByRole('button', { name: 'Iniciar sesión' }).click();

    await page.getByRole('link', { name: 'Rutas' }).click();
    await page.getByRole('link', { name: /crear/i }).click();

    await expect(page).toHaveURL('/routes/create');

    // Step 1 form should be visible
    await expect(page.getByLabel('Nombre')).toBeVisible();
  });
});
