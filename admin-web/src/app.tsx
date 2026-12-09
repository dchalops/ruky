import { QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import { TooltipProvider } from '@/components/ui/tooltip';
import { AppShell } from '@/components/layout/app-shell';
import { ProtectedRoute } from '@/features/auth/protected-route';
import { LoginPage } from '@/features/auth/login-page';
import { DashboardPage } from '@/features/dashboard/dashboard-page';
import RouteListPage from '@/features/routes/route-list-page';
import RouteCreatePage from '@/features/routes/route-create-page';
import RouteEditPage from '@/features/routes/route-edit-page';
import { VehicleListPage } from '@/features/vehicles/vehicle-list-page';
import { VehicleDetailPage } from '@/features/vehicles/vehicle-detail-page';
import { DriverListPage } from '@/features/drivers/driver-list-page';
import { DriverDetailPage } from '@/features/drivers/driver-detail-page';
import { ClientListPage } from '@/features/clients/client-list-page';
import { ClientDetailPage } from '@/features/clients/client-detail-page';
import { BookingListPage } from '@/features/bookings/booking-list-page';
import PricingPage from '@/features/pricing/pricing-page';
import { PrivatePricingPage } from '@/features/pricing/private-pricing-page';
import { PaymentsPage } from '@/features/payments/payments-page';
import { PromotionsPage } from '@/features/promotions/promotions-page';
import { AdsPage } from '@/features/ads/ads-page';
import { AnnouncementsPage } from '@/features/announcements/announcements-page';
import { CommissionsPage } from '@/features/commissions/commissions-page';
import { ScheduleChangesPage } from '@/features/schedule-changes/schedule-changes-page';
import { TipsPage } from '@/features/tips/tips-page';
import { ReportsPage } from '@/features/reports/reports-page';
import { SupportListPage } from '@/features/support/support-list-page';
import { TicketDetailPage } from '@/features/support/ticket-detail-page';
import { SettingsPage } from '@/features/settings/settings-page';
import { SurgeZonesPage } from '@/features/surge-zones/surge-zones-page';
import { ScheduleListPage } from '@/features/schedules/schedule-list-page';
import { CategoriesPage } from '@/features/categories/categories-page';
import { AdminUsersPage } from '@/features/admin-users/admin-users-page';
import { AuthContext, useAuthProvider } from '@/hooks/use-auth';
import { queryClient } from '@/lib/query-client';

export function App() {
  const auth = useAuthProvider();

  return (
    <QueryClientProvider client={queryClient}>
      <AuthContext.Provider value={auth}>
        <TooltipProvider>
          <BrowserRouter>
            <Routes>
              <Route path="/login" element={<LoginPage />} />

              {/* All authenticated users */}
              <Route element={<ProtectedRoute />}>
                <Route element={<AppShell />}>

                  {/* ADMIN + SUPER_ADMIN only */}
                  <Route element={<ProtectedRoute roles={['ADMIN', 'SUPER_ADMIN']} />}>
                    <Route index element={<DashboardPage />} />
                    <Route path="routes" element={<RouteListPage />} />
                    <Route path="routes/create" element={<RouteCreatePage />} />
                    <Route path="routes/:id/edit" element={<RouteEditPage />} />
                    <Route path="schedules" element={<ScheduleListPage />} />
                    <Route path="categories" element={<CategoriesPage />} />
                    <Route path="vehicles" element={<VehicleListPage />} />
                    <Route path="vehicles/:id" element={<VehicleDetailPage />} />
                    <Route path="drivers" element={<DriverListPage />} />
                    <Route path="drivers/:id" element={<DriverDetailPage />} />
                    <Route path="pricing" element={<PricingPage />} />
                    <Route path="private-pricing" element={<PrivatePricingPage />} />
                    <Route path="surge-zones" element={<SurgeZonesPage />} />
                    <Route path="payments" element={<PaymentsPage />} />
                    <Route path="promotions" element={<PromotionsPage />} />
                    <Route path="ads" element={<AdsPage />} />
                    <Route path="announcements" element={<AnnouncementsPage />} />
                    <Route path="commissions" element={<CommissionsPage />} />
                    <Route path="schedule-changes" element={<ScheduleChangesPage />} />
                    <Route path="tips" element={<TipsPage />} />
                    <Route path="reports" element={<ReportsPage />} />
                    <Route path="settings" element={<SettingsPage />} />
                  </Route>

                  {/* ADMIN + SUPER_ADMIN + SUPPORT */}
                  <Route element={<ProtectedRoute roles={['ADMIN', 'SUPER_ADMIN', 'SUPPORT']} />}>
                    <Route path="clients" element={<ClientListPage />} />
                    <Route path="clients/:id" element={<ClientDetailPage />} />
                    <Route path="bookings" element={<BookingListPage />} />
                    <Route path="support" element={<SupportListPage />} />
                    <Route path="support/:id" element={<TicketDetailPage />} />
                  </Route>

                  {/* SUPER_ADMIN only */}
                  <Route element={<ProtectedRoute roles={['SUPER_ADMIN']} />}>
                    <Route path="admin-users" element={<AdminUsersPage />} />
                  </Route>

                </Route>
              </Route>
            </Routes>
          </BrowserRouter>
        </TooltipProvider>
      </AuthContext.Provider>
    </QueryClientProvider>
  );
}
