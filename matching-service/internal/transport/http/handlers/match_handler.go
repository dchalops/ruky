package handlers

import (
	"time"

	"github.com/go-playground/validator/v10"
	"github.com/gofiber/fiber/v2"
	"github.com/google/uuid"
	"github.com/ruky-app/matching-service/internal/domain"
	"github.com/ruky-app/matching-service/internal/transport/http/dto"
	"github.com/ruky-app/matching-service/internal/transport/http/middleware"
	"github.com/ruky-app/matching-service/internal/usecase"
)

type MatchHandler struct {
	validate      *validator.Validate
	matchUC       *usecase.MatchUseCase
	reassignUC    *usecase.ReassignUseCase
	auditUC       *usecase.GetAuditUseCase
	findVehicleUC *usecase.FindVehicleUseCase
}

func NewMatchHandler(
	matchUC *usecase.MatchUseCase,
	reassignUC *usecase.ReassignUseCase,
	auditUC *usecase.GetAuditUseCase,
	findVehicleUC *usecase.FindVehicleUseCase,
) *MatchHandler {
	return &MatchHandler{
		validate:      validator.New(),
		matchUC:       matchUC,
		reassignUC:    reassignUC,
		auditUC:       auditUC,
		findVehicleUC: findVehicleUC,
	}
}

// FindVehicle — POST /api/v1/matching/find-vehicle
//
// Contract consumed by booking-service: 200 {vehicleId, driverId, capacity};
// 404 when no vehicle is available or the schedule does not operate that day.
// Requires a valid JWT: the end-user token forwarded by booking-service or a
// SERVICE-role token.
func (h *MatchHandler) FindVehicle(c *fiber.Ctx) error {
	var req dto.FindVehicleRequest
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

	result, err := h.findVehicleUC.Execute(c.Context(), usecase.FindVehicleInput{
		RouteID:           req.RouteID,
		ScheduleID:        req.ScheduleID,
		Date:              date,
		Seats:             req.Seats,
		ExcludeVehicleIDs: req.ExcludeVehicleIDs,
		ExcludeDriverIDs:  req.ExcludeDriverIDs,
		DryRun:            req.DryRun,
	})
	if err != nil {
		if appErr, ok := domain.IsAppError(err); ok && appErr.Type == domain.ErrNoVehiclesAvailable.Type {
			// booking-service treats 404 as "no vehicle available".
			notFound := *appErr
			notFound.Status = 404
			return c.Status(404).JSON(&notFound)
		}
		return respondError(c, err)
	}
	return c.Status(200).JSON(result)
}

func (h *MatchHandler) Match(c *fiber.Ctx) error {
	idempotencyKey := c.Get("Idempotency-Key")
	if idempotencyKey == "" {
		return respondError(c, domain.ErrMissingIdempotencyKey)
	}
	if _, err := uuid.Parse(idempotencyKey); err != nil {
		return respondError(c, domain.NewAppError("INVALID_IDEMPOTENCY_KEY", "Idempotency-Key inválido", 400, "El Idempotency-Key debe ser un UUID v4 válido"))
	}

	var req dto.MatchRequest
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

	result, err := h.matchUC.Execute(c.Context(), usecase.MatchInput{
		BookingID:      req.BookingID,
		RouteID:        req.RouteID,
		ScheduleID:     req.ScheduleID,
		Date:           date,
		Seats:          req.Seats,
		UserID:         userID,
		IdempotencyKey: idempotencyKey,
	})
	if err != nil {
		return respondError(c, err)
	}

	return c.Status(201).JSON(result)
}

func (h *MatchHandler) Reassign(c *fiber.Ctx) error {
	assignmentID, err := uuid.Parse(c.Params("id"))
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"type": "INVALID_ID", "status": 400, "detail": "ID inválido"})
	}

	var req dto.ReassignRequest
	if err := c.BodyParser(&req); err != nil {
		return c.Status(400).JSON(fiber.Map{"type": "VALIDATION_ERROR", "status": 400, "detail": err.Error()})
	}
	if err := h.validate.Struct(req); err != nil {
		return c.Status(400).JSON(fiber.Map{"type": "VALIDATION_ERROR", "status": 400, "detail": err.Error()})
	}

	adminID := middleware.GetUserID(c)
	role := middleware.GetRole(c)
	if role != "ADMIN" && role != "SUPER_ADMIN" {
		return respondError(c, domain.ErrForbidden)
	}

	if err := h.reassignUC.Execute(c.Context(), usecase.ReassignInput{
		AssignmentID: assignmentID,
		NewTripID:    req.NewTripID,
		AdminID:      adminID,
		Reason:       req.Reason,
		Seats:        req.Seats,
	}); err != nil {
		return respondError(c, err)
	}

	return c.Status(200).JSON(fiber.Map{"status": "reassigned"})
}

func (h *MatchHandler) GetAudit(c *fiber.Ctx) error {
	bookingID, err := uuid.Parse(c.Params("booking_id"))
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"type": "INVALID_ID", "status": 400, "detail": "ID inválido"})
	}

	logs, err := h.auditUC.Execute(c.Context(), bookingID)
	if err != nil {
		return respondError(c, err)
	}

	return c.JSON(logs)
}

func respondError(c *fiber.Ctx, err error) error {
	if appErr, ok := domain.IsAppError(err); ok {
		return c.Status(appErr.Status).JSON(appErr)
	}
	return c.Status(500).JSON(fiber.Map{
		"type": "INTERNAL_ERROR", "title": "Error interno", "status": 500,
		"detail": "Error interno del servidor",
	})
}
