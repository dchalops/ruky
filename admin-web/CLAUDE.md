# Admin Web - Panel Administrativo Ruky

## Stack

- React 18 + TypeScript + Vite 5
- TailwindCSS + shadcn/ui (Radix primitives)
- TanStack React Query (data fetching)
- TanStack React Table (tablas)
- React Hook Form + Zod (formularios)
- React Router v6 (navegacion)
- Mapbox GL (mapas)
- Recharts (graficos)
- Lucide React (iconos)
- Axios (HTTP client)

## Estructura

```
src/
├── app.tsx                    # Router principal
├── main.tsx                   # Entry point
├── components/
│   ├── layout/
│   │   └── app-shell.tsx      # Layout con sidebar + outlet
│   └── ui/                    # shadcn/ui components
│       ├── alert-dialog.tsx
│       ├── badge.tsx
│       ├── button.tsx
│       ├── card.tsx
│       ├── dialog.tsx
│       ├── input.tsx
│       ├── select.tsx
│       ├── tabs.tsx
│       └── tooltip.tsx
├── features/
│   ├── auth/                  # Login + ProtectedRoute
│   ├── dashboard/             # KPIs, alerts, live map
│   ├── routes/                # CRUD rutas (wizard 3 pasos)
│   ├── vehicles/              # Lista + detalle vehiculos
│   ├── drivers/               # Lista + detalle + docs KYC
│   ├── clients/               # Lista + detalle + reportes
│   ├── bookings/              # Lista reservas con filtros
│   ├── pricing/               # Tarifas rutas + privadas
│   ├── payments/              # Pagos + reembolsos
│   ├── reports/               # Graficos + exportar
│   ├── support/               # Tickets + chat
│   ├── settings/              # Params + feriados + cuenta
│   └── surge-zones/           # Zonas mapa + CRUD
├── hooks/
│   └── use-auth.ts            # AuthContext + useAuth
├── lib/
│   ├── api.ts                 # Axios instance
│   ├── mapbox.ts              # Mapbox config
│   ├── query-client.ts        # TanStack Query client
│   └── utils.ts               # cn() helper
└── types/                     # TypeScript types
```

## Rutas

```
/login                         # LoginPage
/                              # DashboardPage (index)
/routes                        # RouteListPage
/routes/create                 # RouteCreatePage
/routes/:id/edit               # RouteEditPage
/vehicles                      # VehicleListPage
/vehicles/:id                  # VehicleDetailPage
/drivers                       # DriverListPage
/drivers/:id                   # DriverDetailPage
/clients                       # ClientListPage
/clients/:id                   # ClientDetailPage
/bookings                      # BookingListPage
/pricing                       # PricingPage
/private-pricing               # PrivatePricingPage
/payments                      # PaymentsPage
/reports                       # ReportsPage
/support                       # SupportListPage
/support/:id                   # TicketDetailPage
/settings                      # SettingsPage
/surge-zones                   # SurgeZonesPage
```

## Patrones

- ProtectedRoute usa React Router `<Outlet />` como layout route
- Todos los page components estan en features/{name}/{name}-page.tsx
- Exports: algunos default, algunos named (verificar en cada archivo)
- API base URL: VITE_API_URL (apunta a admin-bff o Kong)
- Componentes UI siguen patron shadcn: forwardRef + Radix + cn()

## VS Code Debug

- F5 con config "Admin Web - Chrome" (type: pwa-chrome)
- Pre-launch task: dev server (npm run dev)
- Puerto: 5173

## Notas

- alert-dialog.tsx usa buttonVariants de button.tsx
- ProtectedRoute acepta children opcional, usa Outlet si no se pasan
- Mapbox token via VITE_MAPBOX_TOKEN (opcional, surge-zones y route editor)
