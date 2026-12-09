package handlers

import (
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/google/uuid"
	"github.com/ruky-app/booking-service/internal/domain"
	"github.com/ruky-app/booking-service/internal/transport/http/middleware"
	"github.com/ruky-app/booking-service/internal/usecase"
)

// DriverHandler serves the driver app's trip execution and work plan endpoints.
type DriverHandler struct {
	tripsUC *usecase.DriverTripsUseCase
	stopsUC *usecase.TripStopsUseCase
}

func NewDriverHandler(tripsUC *usecase.DriverTripsUseCase, stopsUC *usecase.TripStopsUseCase) *DriverHandler {
	return &DriverHandler{tripsUC: tripsUC, stopsUC: stopsUC}
}

func invalidID(c *fiber.Ctx, detail string) error {
	return c.Status(400).JSON(fiber.Map{"type": "INVALID_ID", "status": 400, "detail": detail})
}

// GET /api/v1/trips/:id — driver's view of a trip (assigned driver or staff).
func (h *DriverHandler) GetTrip(c *fiber.Ctx) error {
	tripID, err := uuid.Parse(c.Params("id"))
	if err != nil {
		return invalidID(c, "ID inválido")
	}
	view, err := h.tripsUC.GetTripView(c.Context(), tripID, middleware.GetUserID(c), middleware.GetRole(c))
	if err != nil {
		return respondError(c, err)
	}
	return c.Status(200).JSON(view)
}

func (h *DriverHandler) stopAction(c *fiber.Ctx, arrive bool) error {
	tripID, err1 := uuid.Parse(c.Params("id"))
	stopID, err2 := uuid.Parse(c.Params("stopId"))
	if err1 != nil || err2 != nil {
		return invalidID(c, "ID inválido")
	}
	in := usecase.StopActionInput{
		TripInstanceID: tripID,
		StopID:         stopID,
		ActorID:        middleware.GetUserID(c),
		ActorRole:      middleware.GetRole(c),
	}
	var (
		result *usecase.StopActionResult
		err    error
	)
	if arrive {
		result, err = h.stopsUC.Arrive(c.Context(), in)
	} else {
		result, err = h.stopsUC.Depart(c.Context(), in)
	}
	if err != nil {
		return respondError(c, err)
	}
	return c.Status(200).JSON(result)
}

// POST /api/v1/trips/:id/stops/:stopId/arrive
func (h *DriverHandler) ArriveAtStop(c *fiber.Ctx) error { return h.stopAction(c, true) }

// POST /api/v1/trips/:id/stops/:stopId/depart
func (h *DriverHandler) DepartStop(c *fiber.Ctx) error { return h.stopAction(c, false) }

// GET /api/v1/drivers/me/next-trip — 404 NO_UPCOMING_TRIP when none.
func (h *DriverHandler) NextTrip(c *fiber.Ctx) error {
	trip, err := h.tripsUC.NextTrip(c.Context(), middleware.GetUserID(c))
	if err != nil {
		return respondError(c, err)
	}
	return c.Status(200).JSON(trip)
}

// GET /api/v1/drivers/me/schedule?from=YYYY-MM-DD&to=YYYY-MM-DD
// Defaults: from = today (service time zone), to = from + 7 days.
func (h *DriverHandler) Schedule(c *fiber.Ctx) error {
	from := h.tripsUC.Today()
	if raw := c.Query("from"); raw != "" {
		t, err := time.Parse("2006-01-02", raw)
		if err != nil {
			return respondError(c, domain.ErrInvalidDateRange)
		}
		from = t
	}
	to := from.AddDate(0, 0, 7)
	if raw := c.Query("to"); raw != "" {
		t, err := time.Parse("2006-01-02", raw)
		if err != nil {
			return respondError(c, domain.ErrInvalidDateRange)
		}
		to = t
	}
	trips, err := h.tripsUC.Schedule(c.Context(), middleware.GetUserID(c), from, to)
	if err != nil {
		return respondError(c, err)
	}
	return c.Status(200).JSON(fiber.Map{
		"data": trips,
		"from": from.Format("2006-01-02"),
		"to":   to.Format("2006-01-02"),
	})
}

// GET /api/v1/trips/active?driverId= — staff or admin-bff service JWT (live map).
// Always 200: {"tripInstanceId": null} when the driver has no active trip.
func (h *DriverHandler) ActiveTripForDriver(c *fiber.Ctx) error {
	driverID, err := uuid.Parse(c.Query("driverId"))
	if err != nil {
		return invalidID(c, "driverId inválido")
	}
	trip, err := h.tripsUC.ActiveTrip(c.Context(), driverID)
	if err != nil {
		return respondError(c, err)
	}
	if trip == nil {
		return c.Status(200).JSON(fiber.Map{"tripInstanceId": nil, "driverId": driverID})
	}
	return c.Status(200).JSON(fiber.Map{
		"tripInstanceId": trip.ID,
		"driverId":       driverID,
		"status":         trip.Status,
		"routeId":        trip.RouteID,
	})
}
