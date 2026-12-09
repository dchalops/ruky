import { Link, useLocation } from 'react-router-dom';
import { ChevronRight, Home } from 'lucide-react';

const labelMap: Record<string, string> = {
  routes: 'Rutas',
  schedules: 'Horarios',
  vehicles: 'Vehículos',
  drivers: 'Conductores',
  clients: 'Clientes',
  bookings: 'Reservas',
  pricing: 'Tarifas',
  payments: 'Pagos',
  reports: 'Reportes',
  support: 'Soporte',
  settings: 'Configuración',
  create: 'Crear',
  edit: 'Editar',
};

export function Breadcrumbs() {
  const { pathname } = useLocation();
  const segments = pathname.split('/').filter(Boolean);

  if (segments.length === 0) return <h1 className="text-lg font-semibold">Dashboard</h1>;

  return (
    <nav className="flex items-center gap-1 text-sm" aria-label="Breadcrumb">
      <Link to="/" className="text-muted-foreground hover:text-foreground" aria-label="Inicio">
        <Home className="h-4 w-4" />
      </Link>
      {segments.map((segment, i) => {
        const path = '/' + segments.slice(0, i + 1).join('/');
        const label = labelMap[segment] ?? segment;
        const isLast = i === segments.length - 1;

        return (
          <span key={path} className="flex items-center gap-1">
            <ChevronRight className="h-3 w-3 text-muted-foreground" />
            {isLast ? (
              <span className="font-medium">{label}</span>
            ) : (
              <Link to={path} className="text-muted-foreground hover:text-foreground">
                {label}
              </Link>
            )}
          </span>
        );
      })}
    </nav>
  );
}
