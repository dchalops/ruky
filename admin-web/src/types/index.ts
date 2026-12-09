// Auth
export interface LoginRequest {
  email: string;
  password: string;
}

export interface LoginResponse {
  accessToken: string;
  refreshToken: string;
  requiresTwoFactor?: boolean;
}

export interface TwoFactorRequest {
  email: string;
  code: string;
  tempToken: string;
}

export interface AdminUser {
  id: string;
  email: string;
  name: string;
  role: 'SUPER_ADMIN' | 'ADMIN' | 'SUPPORT';
  twoFactorEnabled: boolean;
}

// Pagination
export interface PaginatedResponse<T> {
  data: T[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface PaginationParams {
  page: number;
  limit: number;
  sortField?: string;
  sortDir?: 'asc' | 'desc';
  search?: string;
}

// KPIs
export interface DashboardKPIs {
  activeTrips: number;
  onlineDrivers: number;
  revenueToday: number;
  newBookingsToday: number;
}

// Routes
export interface RouteStop {
  id: string;
  name: string;
  lat: number;
  lng: number;
  order: number;
  geofenceRadiusM: number;
}

export interface AppRoute {
  id: string;
  name: string;
  shortName: string;
  description?: string;
  categoryId: string;
  categoryName: string;
  pricePerSeat: number;
  status: 'ACTIVE' | 'INACTIVE' | 'DRAFT';
  stops: RouteStop[];
  polyline?: GeoJSON.LineString;
  schedulesCount: number;
  createdAt: string;
}

export interface RouteFormData {
  name: string;
  shortName: string;
  description?: string;
  categoryId: string;
  pricePerSeat: number;
}

// Schedules
export interface Schedule {
  id: string;
  routeId: string;
  dayOfWeek: number;
  departureTime: string;
  vehicleId?: string;
  driverId?: string;
  vehiclePlate?: string;
  driverName?: string;
  status: 'ACTIVE' | 'CANCELLED';
}

export interface ScheduleException {
  id: string;
  scheduleId: string;
  date: string;
  reason: string;
  createdBy: string;
}

// Vehicles
export interface Vehicle {
  id: string;
  plate: string;
  brand: string;
  model: string;
  year: number;
  color: string;
  categoryId: string;
  categoryName: string;
  capacity: number;
  status: 'ACTIVE' | 'INACTIVE' | 'MAINTENANCE' | 'PENDING_REVIEW' | 'RETIRED';
  documentsStatus: 'OK' | 'PENDING' | 'EXPIRED';
  photoUrl?: string;
  soatExpiresAt?: string;
  rtmExpiresAt?: string;
  driverId?: string;
}

// Drivers
export interface Driver {
  id: string;
  firstName: string;
  lastName: string;
  phone: string;
  email?: string;
  avatarUrl?: string;
  rating: number;
  totalTrips: number;
  kycStatus: 'PENDING' | 'APPROVED' | 'REJECTED';
  status: 'ACTIVE' | 'SUSPENDED' | 'INACTIVE';
  vehicleId?: string;
  vehiclePlate?: string;
  /** Acceso a la app del conductor (suscripción mensual + bloqueo administrativo). */
  access?: DriverAccess;
  /** Último mes pagado de la suscripción (YYYY-MM) o null si nunca pagó. */
  subscriptionPaidThrough?: string | null;
  /** O+ O- A+ A- B+ B- AB+ AB- (lo edita el conductor en su perfil). */
  bloodType?: string | null;
  /** Cumpleaños sin año, "MM-DD". */
  birthday?: string | null;
  emergencyContacts?: EmergencyContact[];
}

/** Contacto de emergencia que el pasajero / conductor registra en la app. */
export interface EmergencyContact {
  id: string;
  name: string;
  phone: string;
  relationship: string;
  isPrimary: boolean;
}

export type DriverBlockReason = 'PAYMENT_PENDING' | 'ADMINISTRATIVE' | 'OTHER';
export type DriverAccessReason = 'SUBSCRIPTION_UNPAID' | 'COMMISSION_DEBT' | DriverBlockReason;
export type SubscriptionPaymentMethod = 'CASH' | 'TRANSFER' | 'CARD' | 'OTHER';

export interface DriverAccess {
  enabled: boolean;
  reason: DriverAccessReason | null;
  message: string | null;
}

export interface DriverBlock {
  reason: DriverBlockReason;
  message: string;
  blockedAt: string;
  blockedBy: string | null;
}

export interface SubscriptionPayment {
  id: string;
  /** Mes cubierto, YYYY-MM */
  period: string;
  amount: number;
  method: SubscriptionPaymentMethod;
  note: string | null;
  recordedBy: string | null;
  createdAt: string;
}

/** Cómo cobra Ruky al conductor: mensualidad O comisión por viaje (nunca ambas). */
export type BillingMode = 'SUBSCRIPTION' | 'COMMISSION';

export interface DriverSubscription {
  driverId: string;
  /** Modalidad vigente (la propia o la global). */
  billingMode?: BillingMode;
  /** null = sigue la modalidad global. */
  billingModeOverride?: BillingMode | null;
  defaultBillingMode?: BillingMode;
  monthlyFee: number;
  currency: 'USD';
  /** Mes actual (America/Guayaquil), YYYY-MM */
  currentPeriod: string;
  paidThrough: string | null;
  subscriptionActive: boolean;
  block: DriverBlock | null;
  access: DriverAccess;
  payments: SubscriptionPayment[];
}

export interface RecordSubscriptionPaymentInput {
  months: number;
  amountPerMonth?: number;
  method: SubscriptionPaymentMethod;
  note?: string;
}

export interface BlockDriverInput {
  reason: DriverBlockReason;
  message: string;
}

export interface DriverDocument {
  id: string;
  type: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'EXPIRED';
  fileUrl?: string;
  rejectionReason?: string;
  uploadedAt?: string;
  expiresAt?: string;
}

// Clients
export interface Client {
  id: string;
  firstName: string;
  lastName: string;
  phone: string;
  email?: string;
  status: 'ACTIVE' | 'BLOCKED';
  totalBookings: number;
  createdAt: string;
  /** Solo en el detalle (user-service). */
  bloodType?: string | null;
  /** Cumpleaños sin año, "MM-DD" (solo en el detalle). */
  birthday?: string | null;
  emergencyContacts?: EmergencyContact[];
}

// Bookings
export interface Booking {
  id: string;
  routeId: string;
  routeName: string;
  tripInstanceId: string;
  clientName: string;
  clientPhone: string;
  boardingStopName: string;
  alightingStopName: string;
  passengers: number;
  totalAmount: number;
  status: 'CONFIRMED' | 'BOARDED' | 'COMPLETED' | 'CANCELLED' | 'NO_SHOW';
  paymentMethod: string;
  createdAt: string;
}

// Pricing
export interface PricingRule {
  id: string;
  routeId: string;
  version: number;
  baseFare: number;
  perKmFee: number;
  multiplier4Pax: number;
  multiplier3Pax: number;
  multiplier2Pax: number;
  multiplier1Pax: number;
  peakHoursStart?: string;
  peakHoursEnd?: string;
  peakMultiplier: number;
  holidayMultiplier: number;
  status: 'ACTIVE' | 'ARCHIVED';
  createdAt: string;
}

// Reports
export interface RevenueReport {
  period: string;
  revenue: number;
  trips: number;
  bookings: number;
  cancellations: number;
}

export interface ExportJob {
  id: string;
  status: 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED';
  downloadUrl?: string;
}

// Support
export interface SupportTicket {
  id: string;
  userId: string;
  userName: string;
  /** CLIENT | DRIVER (who opened the conversation). */
  userRole?: string;
  subject: string;
  status: 'OPEN' | 'IN_REVIEW' | 'CLOSED';
  priority: 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';
  createdAt: string;
  updatedAt: string;
}

export interface TicketMessage {
  id: string;
  ticketId: string;
  senderId: string;
  senderName: string;
  senderRole: 'USER' | 'ADMIN';
  content: string;
  createdAt: string;
}

// Settings
export interface SystemParameter {
  key: string;
  value: string;
  type: 'string' | 'number' | 'boolean';
  description: string;
}

export interface Holiday {
  id: string;
  name: string;
  date: string;
  recurring: boolean;
}

// Live Map
export interface DriverLocation {
  driverId: string;
  driverName: string;
  vehiclePlate: string;
  lat: number;
  lng: number;
  status: 'ONLINE' | 'ON_TRIP' | 'OFFLINE';
  heading: number;
  speed: number;
  lastPingAt: string;
}

// Categories
export interface Category {
  id: string;
  name: string;
  description?: string;
  icon?: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

// Surge Zones
export interface SurgeZone {
  id: string;
  name: string;
  geometry: GeoJSON.Polygon;
  multiplier: number;
  activeFrom: string; // HH:mm
  activeTo: string;   // HH:mm
  activeDays: number[]; // 0=Sun, 1=Mon...6=Sat
  isActive: boolean;
  createdAt: string;
}

// Private Pricing
export interface PrivatePricingRule {
  id: string;
  categoryId: string;
  categoryName: string;
  baseFare: number;
  perKmRate: number;
  perMinRate: number;
  minFare: number;
  categoryMultiplier: number;
  nightSurchargePercent: number;
  airportFee: number;
  platformFeePercent: number;
  version: number;
  status: 'ACTIVE' | 'HISTORICAL';
  validFrom: string;
  validTo?: string;
  createdAt: string;
}

// Admin Users
export interface AdminUserEntry {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  role: 'SUPER_ADMIN' | 'ADMIN' | 'SUPPORT';
  status: 'ACTIVE' | 'SUSPENDED';
  createdAt: string;
  updatedAt: string;
}

// Dispatch Metrics
/**
 * GET /api/v1/admin/dashboard/dispatch-metrics (admin-bff → dispatch-service
 * /api/v1/dispatch/admin/metrics). Ventana de 24 h; las tasas van de 0 a 1.
 */
export interface DispatchMetrics {
  activeTrips: number;
  avgPickupEtaSeconds: number;
  acceptanceRate: number;
  cancellationRate: number;
}
