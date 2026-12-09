package usecase

import (
	"context"
	"time"

	"github.com/google/uuid"
	"github.com/ruky-app/booking-service/internal/domain"
	"github.com/ruky-app/booking-service/internal/repository"
	"go.uber.org/zap"
)

// staffRoles can read any booking.
var staffRoles = map[string]bool{
	"ADMIN":       true,
	"SUPER_ADMIN": true,
	"SUPPORT":     true,
}

func IsStaffRole(role string) bool { return staffRoles[role] }

// QueryBookingsUseCase serves the read side of bookings (detail + listings).
type QueryBookingsUseCase struct {
	log         *zap.Logger
	bookingRepo repository.BookingRepository
}

func NewQueryBookingsUseCase(log *zap.Logger, bookingRepo repository.BookingRepository) *QueryBookingsUseCase {
	return &QueryBookingsUseCase{log: log, bookingRepo: bookingRepo}
}

// Get returns a booking if the actor is its passenger, the trip's assigned
// driver, or staff. Other users get BOOKING_NOT_FOUND (no existence leak).
func (uc *QueryBookingsUseCase) Get(ctx context.Context, id, actorID uuid.UUID, role string) (*domain.BookingView, error) {
	v, err := uc.bookingRepo.FindViewByID(ctx, id)
	if err != nil {
		uc.log.Error("find booking view failed", zap.String("bookingId", id.String()), zap.Error(err))
		return nil, domain.ErrInternal
	}
	if v == nil {
		return nil, domain.ErrBookingNotFound
	}
	isOwner := v.UserID == actorID
	isDriver := v.DriverID != nil && *v.DriverID == actorID
	// SERVICE: read-only lookups by other services (location-service share page).
	if !isOwner && !isDriver && !IsStaffRole(role) && role != "SERVICE" {
		return nil, domain.ErrBookingNotFound
	}
	return v, nil
}

type ListBookingsInput struct {
	ActorID  uuid.UUID
	Role     string
	OnlyMine bool // force filtering by ActorID even for staff (/bookings/me)
	Filter   repository.BookingFilter
	Page     int
	Limit    int
}

type ListBookingsResult struct {
	Data       []*domain.BookingView `json:"data"`
	Total      int                   `json:"total"`
	Page       int                   `json:"page"`
	Limit      int                   `json:"limit"`
	TotalPages int                   `json:"totalPages"`
}

// List returns a page of bookings. Non-staff users only ever see their own.
func (uc *QueryBookingsUseCase) List(ctx context.Context, in ListBookingsInput) (*ListBookingsResult, error) {
	if in.Page < 1 {
		in.Page = 1
	}
	if in.Limit < 1 {
		in.Limit = 20
	}
	if in.Limit > 100 {
		in.Limit = 100
	}

	filter := in.Filter
	if in.OnlyMine || !IsStaffRole(in.Role) {
		actor := in.ActorID
		filter.UserID = &actor
	}
	if !IsStaffRole(in.Role) {
		filter.DriverID = nil  // staff-only filters, ignored like userId
		filter.VehicleID = nil
	}

	items, total, err := uc.bookingRepo.List(ctx, filter, (in.Page-1)*in.Limit, in.Limit)
	if err != nil {
		uc.log.Error("list bookings failed", zap.Error(err))
		return nil, domain.ErrInternal
	}

	return &ListBookingsResult{
		Data:       items,
		Total:      total,
		Page:       in.Page,
		Limit:      in.Limit,
		TotalPages: (total + in.Limit - 1) / in.Limit,
	}, nil
}

// Count returns how many bookings match the filter (dashboard KPIs).
// Authorization is enforced at the transport layer (staff or SERVICE JWT).
// RoutePassengers: passengers with an active booking on a route and date.
func (uc *QueryBookingsUseCase) RoutePassengers(ctx context.Context, routeID uuid.UUID, date time.Time, scheduleID *uuid.UUID) ([]uuid.UUID, error) {
	ids, err := uc.bookingRepo.RoutePassengers(ctx, routeID, date, scheduleID)
	if err != nil {
		uc.log.Error("route passengers failed", zap.Error(err))
		return nil, domain.ErrInternal
	}
	return ids, nil
}

func (uc *QueryBookingsUseCase) Count(ctx context.Context, filter repository.BookingFilter) (int, error) {
	n, err := uc.bookingRepo.Count(ctx, filter)
	if err != nil {
		uc.log.Error("count bookings failed", zap.Error(err))
		return 0, domain.ErrInternal
	}
	return n, nil
}
