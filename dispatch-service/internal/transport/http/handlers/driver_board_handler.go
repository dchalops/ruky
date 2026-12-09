package handlers

import (
	"github.com/gofiber/fiber/v2"
	"github.com/google/uuid"
	"github.com/ruky-ec/dispatch-service/internal/domain"
	"github.com/ruky-ec/dispatch-service/internal/transport/http/dto"
	"github.com/ruky-ec/dispatch-service/internal/transport/http/middleware"
	"github.com/ruky-ec/dispatch-service/internal/usecase"
)

// DriverBoardHandler serves what the driver app lists: pending offers,
// scheduled rides to take, the ones taken and the ride under way.
type DriverBoardHandler struct {
	uc usecase.DriverBoardUseCase
}

func NewDriverBoardHandler(uc usecase.DriverBoardUseCase) *DriverBoardHandler {
	return &DriverBoardHandler{uc: uc}
}

// GET /api/v1/dispatch/offers/me → {items:[offer]} (snake_case, like the
// dispatch.new_offer push payload).
func (h *DriverBoardHandler) MyOffers(c *fiber.Ctx) error {
	offers, err := h.uc.PendingOffers(c.Context(), middleware.GetUserID(c))
	if err != nil {
		return handleError(c, err)
	}
	items := make([]fiber.Map, 0, len(offers))
	for _, o := range offers {
		fare, _ := o.Fare.Round(2).Float64()
		item := fiber.Map{
			"offer_id":           o.OfferID.String(),
			"request_id":         o.RequestID.String(),
			"pickup_address":     o.PickupAddress,
			"dest_address":       o.DestAddress,
			"pickup_lat":         o.PickupLat,
			"pickup_lng":         o.PickupLng,
			"dest_lat":           o.DestLat,
			"dest_lng":           o.DestLng,
			"estimated_fare":     fare,
			"currency":           o.Currency,
			"distance_km":        o.DistanceKm,
			"pickup_eta_seconds": o.PickupETASeconds,
			"expires_at":         o.ExpiresAt.UTC().Format("2006-01-02T15:04:05Z07:00"),
		}
		if o.ScheduledAt != nil {
			item["scheduled_at"] = o.ScheduledAt.UTC().Format("2006-01-02T15:04:05Z07:00")
		}
		items = append(items, item)
	}
	return c.JSON(fiber.Map{"items": items})
}

// GET /api/v1/dispatch/scheduled/available → scheduled rides nobody took.
func (h *DriverBoardHandler) AvailableScheduled(c *fiber.Ctx) error {
	rides, err := h.uc.AvailableScheduled(c.Context(), middleware.GetUserID(c))
	if err != nil {
		return handleError(c, err)
	}
	return c.JSON(dto.NewRequestList(rides, len(rides), 1, len(rides)))
}

// GET /api/v1/dispatch/scheduled/me → scheduled rides this driver took.
func (h *DriverBoardHandler) MyScheduled(c *fiber.Ctx) error {
	rides, err := h.uc.MyScheduled(c.Context(), middleware.GetUserID(c))
	if err != nil {
		return handleError(c, err)
	}
	return c.JSON(dto.NewRequestList(rides, len(rides), 1, len(rides)))
}

// POST /api/v1/dispatch/scheduled/:id/reserve → take the ride.
func (h *DriverBoardHandler) Reserve(c *fiber.Ctx) error {
	id, err := uuid.Parse(c.Params("id"))
	if err != nil {
		return handleError(c, domain.ErrRequestNotFound)
	}
	req, err := h.uc.Reserve(c.Context(), middleware.GetUserID(c), id)
	if err != nil {
		return handleError(c, err)
	}
	return c.JSON(dto.NewRequestDetail(req))
}

// DELETE /api/v1/dispatch/scheduled/:id/reserve → give it back.
func (h *DriverBoardHandler) Release(c *fiber.Ctx) error {
	id, err := uuid.Parse(c.Params("id"))
	if err != nil {
		return handleError(c, domain.ErrRequestNotFound)
	}
	if err := h.uc.Release(c.Context(), middleware.GetUserID(c), id); err != nil {
		return handleError(c, err)
	}
	return c.SendStatus(fiber.StatusNoContent)
}

// GET /api/v1/dispatch/trips/active → the driver's private ride under way
// ({trip: null} when none).
func (h *DriverBoardHandler) ActiveTrip(c *fiber.Ctx) error {
	req, err := h.uc.ActiveTrip(c.Context(), middleware.GetUserID(c))
	if err != nil {
		return handleError(c, err)
	}
	if req == nil {
		return c.JSON(fiber.Map{"trip": nil})
	}
	return c.JSON(fiber.Map{"trip": dto.NewRequestDetail(req)})
}
