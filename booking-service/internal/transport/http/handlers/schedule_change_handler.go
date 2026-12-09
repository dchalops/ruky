package handlers

import (
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/google/uuid"
	"github.com/ruky-app/booking-service/internal/domain"
	"github.com/ruky-app/booking-service/internal/transport/http/middleware"
)

// POST /api/v1/drivers/me/route-applications/:tripId/schedule-change
// {scheduleId, date: YYYY-MM-DD, reason} — the driver asks; Ruky decides.
func (h *ApplicationsHandler) RequestScheduleChange(c *fiber.Ctx) error {
	if err := requireDriver(c); err != nil {
		return err
	}
	tripID, err := uuid.Parse(c.Params("tripId"))
	if err != nil {
		return invalidID(c, "ID de viaje inválido")
	}
	var req struct {
		ScheduleID string `json:"scheduleId"`
		Date       string `json:"date"`
		Reason     string `json:"reason"`
	}
	if err := c.BodyParser(&req); err != nil {
		return c.Status(400).JSON(fiber.Map{"type": "VALIDATION_ERROR", "status": 400, "detail": "Datos inválidos"})
	}
	scheduleID, err := uuid.Parse(req.ScheduleID)
	if err != nil {
		return invalidID(c, "scheduleId inválido")
	}
	date, err := time.Parse("2006-01-02", req.Date)
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"type": "INVALID_DATE", "status": 400, "detail": "date debe tener formato YYYY-MM-DD"})
	}
	out, err := h.uc.RequestScheduleChange(c.Context(), middleware.GetUserID(c), tripID, scheduleID, date, req.Reason)
	if err != nil {
		return respondError(c, err)
	}
	return c.Status(201).JSON(out)
}

// GET /api/v1/drivers/me/schedule-changes — the driver's requests.
func (h *ApplicationsHandler) MyScheduleChanges(c *fiber.Ctx) error {
	if err := requireDriver(c); err != nil {
		return err
	}
	id := middleware.GetUserID(c)
	out, err := h.uc.ListScheduleChanges(c.Context(), "", &id)
	if err != nil {
		return respondError(c, err)
	}
	return c.JSON(fiber.Map{"data": out})
}

// GET /api/v1/schedule-changes?status=PENDING — staff (panel, via admin-bff).
func (h *ApplicationsHandler) ListScheduleChanges(c *fiber.Ctx) error {
	out, err := h.uc.ListScheduleChanges(c.Context(), c.Query("status"), nil)
	if err != nil {
		return respondError(c, err)
	}
	return c.JSON(fiber.Map{"data": out})
}

// POST /api/v1/schedule-changes/:id/approve|reject {note} — ADMIN / SUPER_ADMIN.
func (h *ApplicationsHandler) DecideScheduleChange(approve bool) fiber.Handler {
	return func(c *fiber.Ctx) error {
		role := middleware.GetRole(c)
		if role != "ADMIN" && role != "SUPER_ADMIN" {
			return respondError(c, domain.ErrForbidden)
		}
		id, err := uuid.Parse(c.Params("id"))
		if err != nil {
			return invalidID(c, "ID de solicitud inválido")
		}
		var body struct {
			Note string `json:"note"`
		}
		_ = c.BodyParser(&body)
		out, err := h.uc.DecideScheduleChange(c.Context(), id, approve, body.Note, middleware.GetUserID(c))
		if err != nil {
			return respondError(c, err)
		}
		return c.JSON(out)
	}
}
