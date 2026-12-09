package handlers

import (
	"github.com/gofiber/fiber/v2"
	"github.com/google/uuid"
	"github.com/ruky-ec/dispatch-service/internal/domain"
	"github.com/ruky-ec/dispatch-service/internal/transport/http/dto"
	"github.com/ruky-ec/dispatch-service/internal/transport/http/middleware"
	"github.com/ruky-ec/dispatch-service/internal/usecase"
)

// TripHandler exposes the driver-side private trip lifecycle under
// /api/v1/dispatch/trips/:id (role DRIVER, assigned driver only).
type TripHandler struct {
	tripUC usecase.DriverTripUseCase
}

func NewTripHandler(tripUC usecase.DriverTripUseCase) *TripHandler {
	return &TripHandler{tripUC: tripUC}
}

// parseRequestID parses :id; on failure it writes a 400 and returns ok=false.
func parseRequestID(c *fiber.Ctx) (uuid.UUID, bool) {
	id, err := uuid.Parse(c.Params("id"))
	if err != nil {
		_ = c.Status(400).JSON(fiber.Map{
			"type": "INVALID_ID", "title": "ID invalido", "status": 400,
			"detail": "El ID proporcionado no es un UUID valido",
		})
		return uuid.Nil, false
	}
	return id, true
}

func respondTrip(c *fiber.Ctx, req *domain.DispatchRequest, err error) error {
	if err != nil {
		return handleError(c, err)
	}
	return c.JSON(dto.NewRequestDetail(req))
}

// GetTrip handles GET /api/v1/dispatch/trips/:id
func (h *TripHandler) GetTrip(c *fiber.Ctx) error {
	id, ok := parseRequestID(c)
	if !ok {
		return nil
	}
	req, err := h.tripUC.Get(c.Context(), id, middleware.GetUserID(c))
	return respondTrip(c, req, err)
}

// Arrive handles POST /api/v1/dispatch/trips/:id/arrive
func (h *TripHandler) Arrive(c *fiber.Ctx) error {
	id, ok := parseRequestID(c)
	if !ok {
		return nil
	}
	req, err := h.tripUC.Arrive(c.Context(), id, middleware.GetUserID(c))
	return respondTrip(c, req, err)
}

// Start handles POST /api/v1/dispatch/trips/:id/start
func (h *TripHandler) Start(c *fiber.Ctx) error {
	id, ok := parseRequestID(c)
	if !ok {
		return nil
	}
	req, err := h.tripUC.Start(c.Context(), id, middleware.GetUserID(c))
	return respondTrip(c, req, err)
}

// Complete handles POST /api/v1/dispatch/trips/:id/complete
func (h *TripHandler) Complete(c *fiber.Ctx) error {
	id, ok := parseRequestID(c)
	if !ok {
		return nil
	}
	req, err := h.tripUC.Complete(c.Context(), id, middleware.GetUserID(c))
	return respondTrip(c, req, err)
}

// Cancel handles POST /api/v1/dispatch/trips/:id/cancel  body: {"reason": "..."} (optional)
func (h *TripHandler) Cancel(c *fiber.Ctx) error {
	id, ok := parseRequestID(c)
	if !ok {
		return nil
	}
	var body dto.CancelRequestDTO
	if len(c.Body()) > 0 {
		if err := c.BodyParser(&body); err != nil {
			return c.Status(400).JSON(fiber.Map{
				"type": "INVALID_BODY", "title": "Body invalido", "status": 400,
				"detail": "No se pudo parsear el cuerpo de la solicitud",
			})
		}
	}
	if len(body.Reason) > 500 {
		body.Reason = body.Reason[:500]
	}
	req, err := h.tripUC.Cancel(c.Context(), id, middleware.GetUserID(c), body.Reason)
	return respondTrip(c, req, err)
}
