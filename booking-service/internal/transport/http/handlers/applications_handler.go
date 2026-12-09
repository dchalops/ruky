package handlers

import (
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/google/uuid"
	"github.com/ruky-app/booking-service/internal/domain"
	"github.com/ruky-app/booking-service/internal/transport/http/middleware"
	"github.com/ruky-app/booking-service/internal/usecase"
)

// ApplicationsHandler: drivers take ("postulan a") shared-route schedules.
type ApplicationsHandler struct {
	uc  *usecase.DriverApplicationsUseCase
	min *usecase.CheckMinPassengersUseCase
}

func NewApplicationsHandler(uc *usecase.DriverApplicationsUseCase, min *usecase.CheckMinPassengersUseCase) *ApplicationsHandler {
	return &ApplicationsHandler{uc: uc, min: min}
}

// POST /api/v1/drivers/me/route-applications/:tripId/decision {accept}
// Answer for a trip below the minimum: run it anyway or cancel it.
func (h *ApplicationsHandler) Decision(c *fiber.Ctx) error {
	if err := requireDriver(c); err != nil {
		return err
	}
	tripID, err := uuid.Parse(c.Params("tripId"))
	if err != nil {
		return invalidID(c, "ID de viaje inválido")
	}
	var req struct {
		Accept *bool `json:"accept"`
	}
	if err := c.BodyParser(&req); err != nil || req.Accept == nil {
		return c.Status(400).JSON(fiber.Map{"type": "VALIDATION_ERROR", "status": 400, "detail": "accept (true/false) es obligatorio"})
	}
	if err := h.min.DriverDecision(c.Context(), middleware.GetUserID(c), tripID, *req.Accept); err != nil {
		return respondError(c, err)
	}
	return c.JSON(fiber.Map{"tripInstanceId": tripID.String(), "accepted": *req.Accept})
}

func requireDriver(c *fiber.Ctx) error {
	if middleware.GetRole(c) != "DRIVER" {
		return respondError(c, domain.ErrForbidden)
	}
	return nil
}

func serviceToday() time.Time {
	n := time.Now().In(domain.ServiceLocation)
	return time.Date(n.Year(), n.Month(), n.Day(), 0, 0, 0, 0, time.UTC)
}

// GET /api/v1/drivers/me/route-offers?date=YYYY-MM-DD (default today, Quito)
func (h *ApplicationsHandler) RouteOffers(c *fiber.Ctx) error {
	if err := requireDriver(c); err != nil {
		return err
	}
	date := serviceToday()
	if raw := c.Query("date"); raw != "" {
		d, err := time.Parse("2006-01-02", raw)
		if err != nil {
			return c.Status(400).JSON(fiber.Map{"type": "INVALID_DATE", "status": 400, "detail": "Formato de fecha inválido. Usar YYYY-MM-DD"})
		}
		date = d
	}
	offers, err := h.uc.RouteOffers(c.Context(), middleware.GetUserID(c), date)
	if err != nil {
		return respondError(c, err)
	}
	return c.JSON(fiber.Map{"date": date.Format("2006-01-02"), "data": offers})
}

type applyRequest struct {
	RouteID    uuid.UUID `json:"routeId"`
	ScheduleID uuid.UUID `json:"scheduleId"`
	Date       string    `json:"date"`
}

// POST /api/v1/drivers/me/route-applications {routeId, scheduleId, date}
func (h *ApplicationsHandler) Apply(c *fiber.Ctx) error {
	if err := requireDriver(c); err != nil {
		return err
	}
	var req applyRequest
	if err := c.BodyParser(&req); err != nil || req.RouteID == uuid.Nil || req.ScheduleID == uuid.Nil {
		return c.Status(400).JSON(fiber.Map{"type": "VALIDATION_ERROR", "status": 400, "detail": "routeId, scheduleId y date son obligatorios"})
	}
	date, err := time.Parse("2006-01-02", req.Date)
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"type": "INVALID_DATE", "status": 400, "detail": "Formato de fecha inválido. Usar YYYY-MM-DD"})
	}
	result, err := h.uc.Apply(c.Context(), middleware.GetUserID(c), req.RouteID, req.ScheduleID, date)
	if err != nil {
		return respondError(c, err)
	}
	status := 201
	if result.AlreadyApplied {
		status = 200
	}
	return c.Status(status).JSON(result)
}

// DELETE /api/v1/drivers/me/route-applications/:tripId (only without passengers)
func (h *ApplicationsHandler) Withdraw(c *fiber.Ctx) error {
	if err := requireDriver(c); err != nil {
		return err
	}
	tripID, err := uuid.Parse(c.Params("tripId"))
	if err != nil {
		return invalidID(c, "ID de viaje inválido")
	}
	if err := h.uc.Withdraw(c.Context(), middleware.GetUserID(c), tripID); err != nil {
		return respondError(c, err)
	}
	return c.SendStatus(204)
}
