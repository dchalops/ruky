import { ClientProfile, DriverProfile, KycStatus } from '@prisma/client';

type UrlResolver = (url: string | null | undefined) => string | null;

const num = (v: unknown): number | null =>
  v === null || v === undefined ? null : Number(v);

const isoDate = (d: Date | null | undefined): string | null =>
  d ? d.toISOString().slice(0, 10) : null;

/**
 * auth-service account status → the 3 states admin-web understands.
 * PENDING_VERIFICATION / DELETED (and pending deletion) are INACTIVE.
 */
export function toAdminAccountStatus(
  accountStatus: string,
  deletionRequestedAt?: Date | null,
): 'ACTIVE' | 'SUSPENDED' | 'INACTIVE' {
  if (accountStatus === 'SUSPENDED') return 'SUSPENDED';
  if (accountStatus === 'ACTIVE' && !deletionRequestedAt) return 'ACTIVE';
  return 'INACTIVE';
}

export function scheduledDeletionAt(
  requestedAt: Date | null | undefined,
  graceDays: number,
): string | null {
  if (!requestedAt) return null;
  return new Date(requestedAt.getTime() + graceDays * 86_400_000).toISOString();
}

/** Passenger app `User.fromJson` contract (camelCase). */
export function toClientDto(p: ClientProfile, url: UrlResolver, graceDays: number) {
  return {
    id: p.id,
    role: 'CLIENT',
    phone: p.phone,
    firstName: p.firstName || null,
    lastName: p.lastName || null,
    email: p.email,
    avatarUrl: url(p.avatarUrl),
    bio: p.bio,
    bloodType: p.bloodType,
    birthday: p.birthday ?? null,
    isProfileComplete: !!(p.firstName && p.lastName),
    ratingAsClient: num(p.ratingAsClient),
    totalTrips: p.totalTrips,
    accountStatus: p.accountStatus,
    deletionRequestedAt: p.deletionRequestedAt?.toISOString() ?? null,
    scheduledDeletionAt: scheduledDeletionAt(p.deletionRequestedAt, graceDays),
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
  };
}

export interface VehicleSummary {
  vehicleId: string | null;
  vehiclePlate: string | null;
  vehicleModel: string | null;
  categoryId: string | null;
  categoryName: string | null;
}

export const EMPTY_VEHICLE: VehicleSummary = {
  vehicleId: null,
  vehiclePlate: null,
  vehicleModel: null,
  categoryId: null,
  categoryName: null,
};

/**
 * Driver app `Driver.fromJson` + admin-web `Driver` contract (camelCase).
 * `status` is the account status (admin-web), `onlineStatus` the operational one.
 */
export function toDriverDto(
  p: DriverProfile,
  kycStatus: KycStatus,
  url: UrlResolver,
  vehicle: VehicleSummary = { ...EMPTY_VEHICLE, vehicleId: p.vehicleId },
) {
  return {
    id: p.id,
    role: 'DRIVER',
    phone: p.phone,
    firstName: p.firstName,
    lastName: p.lastName,
    email: p.email,
    avatarUrl: url(p.avatarUrl),
    bio: p.bio,
    bloodType: p.bloodType,
    birthday: p.birthday ?? null,
    licenseNumber: p.licenseNumber,
    licenseExpiry: isoDate(p.licenseExpiry),
    kycStatus,
    rating: num(p.rating),
    totalTrips: p.totalTrips,
    balance: num(p.balance),
    status: toAdminAccountStatus(p.accountStatus, p.deletionRequestedAt),
    accountStatus: p.accountStatus,
    onlineStatus: p.status,
    isOnline: p.status === 'ONLINE' || p.status === 'ON_TRIP',
    onlineSince: p.onlineSince?.toISOString() ?? null,
    lastLatitude: num(p.lastLatitude),
    lastLongitude: num(p.lastLongitude),
    lastSeenAt: p.lastSeenAt?.toISOString() ?? null,
    vehicleId: vehicle.vehicleId ?? p.vehicleId,
    vehiclePlate: vehicle.vehiclePlate,
    vehicleModel: vehicle.vehicleModel,
    categoryId: vehicle.categoryId,
    categoryName: vehicle.categoryName,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
  };
}
