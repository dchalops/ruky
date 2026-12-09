package handlers

import (
	"log"
	"strings"
	"time"

	"github.com/go-playground/validator/v10"
	"github.com/gofiber/fiber/v2"
	"github.com/google/uuid"
	"github.com/ruky-app/booking-service/internal/client"
	"github.com/ruky-app/booking-service/internal/domain"
	"github.com/ruky-app/booking-service/internal/repository"
	"github.com/ruky-app/booking-service/internal/transport/http/dto"
	"github.com/ruky-app/booking-service/internal/transport/http/middleware"
	"github.com/ruky-app/booking-service/internal/usecase"
)

type BookingHandler struct {
	validate *validator.Validate
	createUC *usecase.CreateBookingUseCase
	cancelUC *usecase.CancelBookingUseCase
	boardUC  *usecase.BoardPassengerUseCase
	noShowUC *usecase.MarkNoShowUseCase
	queryUC  *usecase.QueryBookingsUseCase
	sosUC    *usecase.TriggerSOSUseCase
}

func NewBookingHandler(
	createUC *usecase.CreateBookingUseCase,
	cancelUC *usecase.CancelBookingUseCase,
	boardUC *usecase.BoardPassengerUseCase,
	noShowUC *usecase.MarkNoShowUseCase,
	queryUC *usecase.QueryBookingsUseCase,
	sosUC *usecase.TriggerSOSUseCase,
) *BookingHandler {
	return &BookingHandler{
		validate: validator.New(),
		createUC: createUC,
		cancelUC: cancelUC,
		boardUC:  boardUC,
		noShowUC: noShowUC,
		queryUC:  queryUC,
		sosUC:    sosUC,
	}
}

// POST /api/v1/bookings
func (h *BookingHandler) CreateBooking(c *fiber.Ctx) error {
	// Require Idempotency-Key
	idempotencyKey := c.Get("Idempotency-Key")
	if idempotencyKey == "" {
		return respondError(c, domain.ErrMissingIdempotencyKey)
	}
	if _, err := uuid.Parse(idempotencyKey); err != nil {
		return respondError(c, domain.NewAppError("INVALID_IDEMPOTENCY_KEY", "Idempotency-Key inválido", 400, "El Idempotency-Key debe ser un UUID v4 válido"))
	}

	var req dto.CreateBookingRequest
	if err := c.BodyParser(&req); err != nil {
		return c.Status(400).JSON(fiber.Map{"type": "VALIDATION_ERROR", "status": 400, "detail": err.Error()})
	}
	if err := h.validate.Struct(req); err != nil {
		return c.Status(400).JSON(fiber.Map{"type": "VALIDATION_ERROR", "status": 400, "detail": err.Error()})
	}

	date, err := time.Parse("2006-01-02", req.Date)
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"type": "INVALID_DATE", "status": 400, "detail": "Formato de fecha inválido. Usar YYYY-MM-DD"})
	}

	userID := middleware.GetUserID(c)
	bookingID := uuid.New()

	// pricing-service validates the same JWT: forward it for the quote lookup.
	ctx := client.WithAuthorization(c.Context(), c.Get("Authorization"))
	var tripInstanceID uuid.UUID
	if req.TripInstanceID != nil {
		tripInstanceID = *req.TripInstanceID
	}
	result, err := h.createUC.Execute(ctx, usecase.CreateBookingInput{
		BookingID:         bookingID,
		RouteID:           req.RouteID,
		ScheduleID:        req.ScheduleID,
		Date:              date,
		Seats:             req.Seats,
		SeatNumbers:       req.SeatNumbers,
		TripInstanceID:    tripInstanceID,
		PickupStopID:      req.PickupStopID,
		DropoffStopID:     req.DropoffStopID,
		FareQuoteID:       req.FareQuoteID,
		PaymentMethodID:   req.PaymentMethodID,
		UserID:            userID,
		IdempotencyKey:    idempotencyKey,
		PassengerNotes:    req.PassengerNotes,
		TransferReference: req.TransferReference,
		TransferReceiptID: req.TransferReceiptID,
	})
	if err != nil {
		return respondError(c, err)
	}

	return c.Status(201).JSON(result)
}

// GET /api/v1/bookings/seat-map?routeId=&scheduleId=&date=YYYY-MM-DD
// Seats of the vehicle a new booking would join (free/occupied).
func (h *BookingHandler) SeatMap(c *fiber.Ctx) error {
	routeID, err := uuid.Parse(c.Query("routeId"))
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"type": "VALIDATION_ERROR", "status": 400, "detail": "routeId inválido"})
	}
	scheduleID, err := uuid.Parse(c.Query("scheduleId"))
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"type": "VALIDATION_ERROR", "status": 400, "detail": "scheduleId inválido"})
	}
	date, err := time.Parse("2006-01-02", c.Query("date"))
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"type": "INVALID_DATE", "status": 400, "detail": "Formato de fecha inválido. Usar YYYY-MM-DD"})
	}
	// matching-service (vehicle preview) validates the passenger's JWT.
	ctx := client.WithAuthorization(c.Context(), c.Get("Authorization"))
	// Optional boarding stop: units already on their way are offered only if
	// they have not passed it.
	pickupStopID, _ := uuid.Parse(c.Query("pickupStopId"))
	result, err := h.createUC.SeatMap(ctx, routeID, scheduleID, date, pickupStopID)
	if err != nil {
		return respondError(c, err)
	}
	return c.JSON(result)
}

// POST /api/v1/bookings/:id/cancel
func (h *BookingHandler) CancelBooking(c *fiber.Ctx) error {
	bookingID, err := uuid.Parse(c.Params("id"))
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"type": "INVALID_ID", "status": 400, "detail": "ID inválido"})
	}

	var req dto.CancelBookingRequest
	if err := c.BodyParser(&req); err != nil {
		return c.Status(400).JSON(fiber.Map{"type": "VALIDATION_ERROR", "status": 400, "detail": err.Error()})
	}
	if err := h.validate.Struct(req); err != nil {
		return c.Status(400).JSON(fiber.Map{"type": "VALIDATION_ERROR", "status": 400, "detail": err.Error()})
	}

	userID := middleware.GetUserID(c)
	role := middleware.GetRole(c)

	result, err := h.cancelUC.Execute(c.Context(), usecase.CancelBookingInput{
		BookingID:   bookingID,
		CancelledBy: userID,
		Reason:      req.Reason,
		ActorRole:   role,
	})
	if err != nil {
		return respondError(c, err)
	}

	return c.Status(200).JSON(result)
}

// POST /api/v1/bookings/:id/sos
func (h *BookingHandler) TriggerSOS(c *fiber.Ctx) error {
	bookingID, err := uuid.Parse(c.Params("id"))
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"type": "INVALID_ID", "status": 400, "detail": "ID inválido"})
	}

	var req dto.TriggerSOSRequest
	if len(c.Body()) > 0 {
		if err := c.BodyParser(&req); err != nil {
			return c.Status(400).JSON(fiber.Map{"type": "VALIDATION_ERROR", "status": 400, "detail": err.Error()})
		}
	}
	if err := h.validate.Struct(req); err != nil {
		return c.Status(400).JSON(fiber.Map{"type": "VALIDATION_ERROR", "status": 400, "detail": err.Error()})
	}

	result, err := h.sosUC.Execute(c.Context(), usecase.TriggerSOSInput{
		BookingID: bookingID,
		ActorID:   middleware.GetUserID(c),
		ActorRole: middleware.GetRole(c),
		Lat:       req.Lat,
		Lng:       req.Lng,
		Message:   req.Message,
	})
	if err != nil {
		return respondError(c, err)
	}
	return c.Status(202).JSON(result)
}

// GET /api/v1/bookings/:id
func (h *BookingHandler) GetBooking(c *fiber.Ctx) error {
	bookingID, err := uuid.Parse(c.Params("id"))
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"type": "INVALID_ID", "status": 400, "detail": "ID inválido"})
	}

	result, err := h.queryUC.Get(c.Context(), bookingID, middleware.GetUserID(c), middleware.GetRole(c))
	if err != nil {
		return respondError(c, err)
	}
	return c.Status(200).JSON(result)
}

// GET /api/v1/bookings
// Staff (ADMIN/SUPER_ADMIN/SUPPORT) see all bookings and may filter by userId;
// any other role only sees its own bookings.
func (h *BookingHandler) ListBookings(c *fiber.Ctx) error {
	return h.list(c, false)
}

// GET /api/v1/bookings/me — always the caller's own bookings.
func (h *BookingHandler) ListMyBookings(c *fiber.Ctx) error {
	return h.list(c, true)
}

func (h *BookingHandler) list(c *fiber.Ctx, onlyMine bool) error {
	filter := repository.BookingFilter{
		Search:   c.Query("search"),
		SortDesc: strings.ToLower(c.Query("sortDir", "desc")) != "asc",
	}

	if raw := c.Query("status"); raw != "" {
		for _, s := range strings.Split(raw, ",") {
			if s = strings.ToUpper(strings.TrimSpace(s)); s != "" {
				filter.Statuses = append(filter.Statuses, domain.BookingStatus(s))
			}
		}
	}
	for _, p := range []struct {
		name string
		dst  **time.Time
	}{{"dateFrom", &filter.DateFrom}, {"dateTo", &filter.DateTo}} {
		if raw := c.Query(p.name); raw != "" {
			t, err := time.Parse("2006-01-02", raw)
			if err != nil {
				return c.Status(400).JSON(fiber.Map{"type": "INVALID_DATE", "status": 400, "detail": p.name + " debe tener formato YYYY-MM-DD"})
			}
			*p.dst = &t
		}
	}
	if raw := c.Query("userId"); raw != "" {
		uid, err := uuid.Parse(raw)
		if err != nil {
			return c.Status(400).JSON(fiber.Map{"type": "INVALID_ID", "status": 400, "detail": "userId inválido"})
		}
		filter.UserID = &uid // ignored for non-staff: the use case forces the caller's ID
	}
	if raw := c.Query("driverId"); raw != "" {
		did, err := uuid.Parse(raw)
		if err != nil {
			return c.Status(400).JSON(fiber.Map{"type": "INVALID_ID", "status": 400, "detail": "driverId inválido"})
		}
		filter.DriverID = &did // staff only: ignored for other roles by the use case
	}
	if raw := c.Query("vehicleId"); raw != "" {
		vid, err := uuid.Parse(raw)
		if err != nil {
			return c.Status(400).JSON(fiber.Map{"type": "INVALID_ID", "status": 400, "detail": "vehicleId inválido"})
		}
		filter.VehicleID = &vid // staff only: ignored for other roles by the use case
	}

	limit := c.QueryInt("limit", c.QueryInt("perPage", 20))
	result, err := h.queryUC.List(c.Context(), usecase.ListBookingsInput{
		ActorID:  middleware.GetUserID(c),
		Role:     middleware.GetRole(c),
		OnlyMine: onlyMine,
		Filter:   filter,
		Page:     c.QueryInt("page", 1),
		Limit:    limit,
	})
	if err != nil {
		return respondError(c, err)
	}
	return c.Status(200).JSON(result)
}

// GET /api/v1/bookings/count — staff or admin-bff service JWT (dashboard KPIs).
// Query: status=ACTIVE | comma list of statuses; createdAfter / createdBefore
// (YYYY-MM-DD = midnight in the service time zone, or RFC3339); dateFrom /
// dateTo (departure date, YYYY-MM-DD); userId.
func (h *BookingHandler) CountBookings(c *fiber.Ctx) error {
	var filter repository.BookingFilter

	if raw := strings.TrimSpace(c.Query("status")); raw != "" {
		for _, s := range strings.Split(raw, ",") {
			s = strings.ToUpper(strings.TrimSpace(s))
			switch s {
			case "":
			case "ACTIVE":
				filter.Statuses = append(filter.Statuses, domain.ActiveBookingStatuses...)
			default:
				filter.Statuses = append(filter.Statuses, domain.BookingStatus(s))
			}
		}
	}
	for _, p := range []struct {
		name string
		dst  **time.Time
	}{{"createdAfter", &filter.CreatedFrom}, {"createdBefore", &filter.CreatedTo}} {
		if raw := c.Query(p.name); raw != "" {
			t, err := parseInstant(raw)
			if err != nil {
				return c.Status(400).JSON(fiber.Map{"type": "INVALID_DATE", "status": 400, "detail": p.name + " debe ser YYYY-MM-DD o RFC3339"})
			}
			*p.dst = &t
		}
	}
	for _, p := range []struct {
		name string
		dst  **time.Time
	}{{"dateFrom", &filter.DateFrom}, {"dateTo", &filter.DateTo}} {
		if raw := c.Query(p.name); raw != "" {
			t, err := time.Parse("2006-01-02", raw)
			if err != nil {
				return c.Status(400).JSON(fiber.Map{"type": "INVALID_DATE", "status": 400, "detail": p.name + " debe tener formato YYYY-MM-DD"})
			}
			*p.dst = &t
		}
	}
	if raw := c.Query("userId"); raw != "" {
		uid, err := uuid.Parse(raw)
		if err != nil {
			return c.Status(400).JSON(fiber.Map{"type": "INVALID_ID", "status": 400, "detail": "userId inválido"})
		}
		filter.UserID = &uid
	}

	n, err := h.queryUC.Count(c.Context(), filter)
	if err != nil {
		return respondError(c, err)
	}
	return c.Status(200).JSON(fiber.Map{"count": n})
}

// GET /api/v1/bookings/route-passengers?routeId&date=YYYY-MM-DD[&scheduleId]
// — staff or admin-bff service JWT: recipients of a panel announcement.
func (h *BookingHandler) RoutePassengers(c *fiber.Ctx) error {
	routeID, err := uuid.Parse(c.Query("routeId"))
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"type": "INVALID_ID", "status": 400, "detail": "routeId inválido"})
	}
	date, err := time.Parse("2006-01-02", c.Query("date"))
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"type": "INVALID_DATE", "status": 400, "detail": "date debe tener formato YYYY-MM-DD"})
	}
	var scheduleID *uuid.UUID
	if raw := c.Query("scheduleId"); raw != "" {
		sid, err := uuid.Parse(raw)
		if err != nil {
			return c.Status(400).JSON(fiber.Map{"type": "INVALID_ID", "status": 400, "detail": "scheduleId inválido"})
		}
		scheduleID = &sid
	}
	ids, err := h.queryUC.RoutePassengers(c.Context(), routeID, date, scheduleID)
	if err != nil {
		return respondError(c, err)
	}
	return c.Status(200).JSON(fiber.Map{"userIds": ids, "count": len(ids)})
}

// parseInstant accepts RFC3339 or a date (midnight in the service time zone).
func parseInstant(raw string) (time.Time, error) {
	if t, err := time.Parse(time.RFC3339, raw); err == nil {
		return t, nil
	}
	return time.ParseInLocation("2006-01-02", raw, domain.ServiceLocation)
}

func respondError(c *fiber.Ctx, err error) error {
	if appErr, ok := domain.IsAppError(err); ok {
		return c.Status(appErr.Status).JSON(appErr)
	}
	// Unexpected errors are hidden from the client but must reach the logs.
	log.Printf("internal error on %s %s: %v", c.Method(), c.Path(), err)
	return c.Status(500).JSON(fiber.Map{
		"type":   "INTERNAL_ERROR",
		"title":  "Error interno",
		"status": 500,
		"detail": "Error interno del servidor",
	})
}
