import { NavLink } from 'react-router-dom';
import {
  Gift,
  Megaphone,
  BellRing,
  HandCoins,
  CalendarClock,
  HeartHandshake,
  LayoutDashboard,
  Route,
  Bus,
  Users,
  UserCircle,
  CalendarDays,
  DollarSign,
  BarChart3,
  LifeBuoy,
  Settings,
  CreditCard,
  MapPin,
  Zap,
  Shield,
  Layers,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useAuth } from '@/hooks/use-auth';
import { canAccess } from '@/lib/permissions';

const navItems = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/routes', label: 'Rutas', icon: Route },
  { to: '/schedules', label: 'Horarios', icon: CalendarDays },
  { to: '/categories', label: 'Categorias', icon: Layers },
  { to: '/vehicles', label: 'Vehiculos', icon: Bus },
  { to: '/drivers', label: 'Conductores', icon: Users },
  { to: '/schedule-changes', label: 'Cambios de horario', icon: CalendarClock },
  { to: '/clients', label: 'Clientes', icon: UserCircle },
  { to: '/bookings', label: 'Reservas', icon: MapPin },
  { to: '/pricing', label: 'Tarifas', icon: DollarSign },
  { to: '/private-pricing', label: 'Tarifas Privadas', icon: DollarSign },
  { to: '/surge-zones', label: 'Zonas Surge', icon: Zap },
  { to: '/payments', label: 'Pagos', icon: CreditCard },
  { to: '/commissions', label: 'Comisiones', icon: HandCoins },
  { to: '/tips', label: 'Propinas', icon: HeartHandshake },
  { to: '/promotions', label: 'Promociones', icon: Gift },
  { to: '/ads', label: 'Publicidad', icon: Megaphone },
  { to: '/announcements', label: 'Avisos', icon: BellRing },
  { to: '/reports', label: 'Reportes', icon: BarChart3 },
  { to: '/support', label: 'Soporte', icon: LifeBuoy },
  { to: '/settings', label: 'Configuracion', icon: Settings },
  { to: '/admin-users', label: 'Gestion Admins', icon: Shield },
];

export function Sidebar() {
  const { user } = useAuth();

  const visibleItems = navItems.filter((item) =>
    canAccess(user?.role, item.to),
  );

  return (
    <aside className="hidden w-64 flex-shrink-0 border-r bg-card lg:block">
      <div className="flex h-16 items-center border-b px-6">
        <Route className="mr-2 h-6 w-6 text-primary" />
        <span className="text-lg font-bold">Ruky Admin</span>
      </div>
      <nav className="flex flex-col gap-1 p-4" aria-label="Navegacion principal">
        {visibleItems.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.to === '/'}
            className={({ isActive }) =>
              cn(
                'flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors hover:bg-accent',
                isActive ? 'bg-accent text-accent-foreground' : 'text-muted-foreground',
              )
            }
            aria-label={item.label}
          >
            <item.icon className="h-4 w-4" />
            {item.label}
          </NavLink>
        ))}
      </nav>
    </aside>
  );
}
