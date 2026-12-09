package handlers

import (
	"strconv"
	"time"

	"github.com/go-playground/validator/v10"
	"github.com/gofiber/fiber/v2"
	"github.com/google/uuid"
	"github.com/ruky-app/pricing-service/internal/domain"
	"github.com/ruky-app/pricing-service/internal/transport/http/dto"
	"github.com/ruky-app/pricing-service/internal/transport/http/middleware"
	"github.com/ruky-app/pricing-service/internal/usecase"
)

type PricingHandler struct {
	validate       *validator.Validate
	sharedQuoteUC  *usecase.SharedQuoteUseCase
	privateQuoteUC *usecase.PrivateQuoteUseCase
	getSurgeUC     *usecase.GetSurgeUseCase
	reconcileUC    *usecase.ReconcileUseCase
	getQuoteUC     *usecase.GetQuoteUseCase
}

func NewPricingHandler(
	sharedQuoteUC *usecase.SharedQuoteUseCase,
	privateQuoteUC *usecase.PrivateQuoteUseCase,
	getSurgeUC *usecase.GetSurgeUseCase,
	reconcileUC *usecase.ReconcileUseCase,
	getQuoteUC *usecase.GetQuoteUseCase,
) *PricingHandler {
	return &PricingHandler{
		validate:       validator.New(),
		sharedQuoteUC:  sharedQuoteUC,
		privateQuoteUC: privateQuoteUC,
		getSurgeUC:     getSurgeUC,
		reconcileUC:    reconcileUC,
		getQuoteUC:     getQuoteUC,
	}
}

// POST /api/v1/pricing/shared/quote
func (h *PricingHandler) SharedQuote(c *fiber.Ctx) error {
	// Require Idempotency-Key
	idempotencyKey := c.Get("Idempotency-Key")
	if idempotencyKey == "" {
		return respondError(c, domain.ErrMissingIdempotencyKey)
	}
	if _, err := uuid.Parse(idempotencyKey); err != nil {
		return respondError(c, domain.NewAppError("INVALID_IDEMPOTENCY_KEY", "Idempotency-Key inválido", 400, "El Idempotency-Key debe ser un UUID v4 válido"))
	}

	var req dto.SharedQuoteRequest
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

	_ = middleware.GetUserID(c)

	result, err := h.sharedQuoteUC.Execute(c.Context(), usecase.SharedQuoteInput{
		RouteID:            req.RouteID,
		PickupStopID:       req.PickupStopID,
		DropoffStopID:      req.DropoffStopID,
		Seats:              req.Seats,
		ExpectedPassengers: req.ExpectedPassengers,
		ScheduleID:         req.ScheduleID,
		Date:               date,
	})
	if err != nil {
		return respondError(c, err)
	}

	return c.Status(201).JSON(result)
}

// POST /api/v1/pricing/private/quote
func (h *PricingHandler) PrivateQuote(c *fiber.Ctx) error {
	// Require Idempotency-Key
	idempotencyKey := c.Get("Idempotency-Key")
	if idempotencyKey == "" {
		return respondError(c, domain.ErrMissingIdempotencyKey)
	}
	if _, err := uuid.Parse(idempotencyKey); err != nil {
		return respondError(c, domain.NewAppError("INVALID_IDEMPOTENCY_KEY", "Idempotency-Key inválido", 400, "El Idempotency-Key debe ser un UUID v4 válido"))
	}

	var req dto.PrivateQuoteRequest
	if err := c.BodyParser(&req); err != nil {
		return c.Status(400).JSON(fiber.Map{"type": "VALIDATION_ERROR", "status": 400, "detail": err.Error()})
	}
	if err := h.validate.Struct(req); err != nil {
		return c.Status(400).JSON(fiber.Map{"type": "VALIDATION_ERROR", "status": 400, "detail": err.Error()})
	}

	_ = middleware.GetUserID(c)

	dateTimeRequested, err := time.Parse(time.RFC3339, req.DateTimeRequested)
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"type": "INVALID_DATE", "status": 400, "detail": "Formato de dateTimeRequested inválido. Usar RFC3339"})
	}

	result, err := h.privateQuoteUC.Execute(c.Context(), usecase.PrivateQuoteInput{
		OriginLat:         req.OriginLat,
		OriginLng:         req.OriginLng,
		DestLat:           req.DestLat,
		DestLng:           req.DestLng,
		CategoryID:        req.CategoryID,
		DateTimeRequested: dateTimeRequested,
	})
	if err != nil {
		return respondError(c, err)
	}

	return c.Status(201).JSON(result)
}

// GET /api/v1/pricing/surge?lat=X&lng=Y
func (h *PricingHandler) GetSurge(c *fiber.Ctx) error {
	latStr := c.Query("lat")
	lngStr := c.Query("lng")

	if latStr == "" || lngStr == "" {
		return c.Status(400).JSON(fiber.Map{"type": "VALIDATION_ERROR", "status": 400, "detail": "lat and lng query params are required"})
	}

	lat, err := strconv.ParseFloat(latStr, 64)
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"type": "VALIDATION_ERROR", "status": 400, "detail": "Invalid lat value"})
	}

	lng, err := strconv.ParseFloat(lngStr, 64)
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"type": "VALIDATION_ERROR", "status": 400, "detail": "Invalid lng value"})
	}

	result, err := h.getSurgeUC.Execute(c.Context(), usecase.GetSurgeInput{Lat: lat, Lng: lng})
	if err != nil {
		return respondError(c, err)
	}

	return c.Status(200).JSON(result)
}

// POST /api/v1/pricing/reconcile
func (h *PricingHandler) Reconcile(c *fiber.Ctx) error {
	var req dto.ReconcileRequest
	if err := c.BodyParser(&req); err != nil {
		return c.Status(400).JSON(fiber.Map{"type": "VALIDATION_ERROR", "status": 400, "detail": err.Error()})
	}
	if err := h.validate.Struct(req); err != nil {
		return c.Status(400).JSON(fiber.Map{"type": "VALIDATION_ERROR", "status": 400, "detail": err.Error()})
	}

	result, err := h.reconcileUC.Execute(c.Context(), usecase.ReconcileInput{
		TripInstanceID:   req.TripInstanceID,
		ActualPassengers: req.ActualPassengers,
	})
	if err != nil {
		return respondError(c, err)
	}

	return c.Status(200).JSON(result)
}

// GET /api/v1/quotes/:id
func (h *PricingHandler) GetQuote(c *fiber.Ctx) error {
	quoteID, err := uuid.Parse(c.Params("id"))
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"type": "INVALID_ID", "status": 400, "detail": "ID inválido"})
	}

	result, err := h.getQuoteUC.Execute(c.Context(), quoteID)
	if err != nil {
		return respondError(c, err)
	}

	return c.Status(200).JSON(result)
}

func respondError(c *fiber.Ctx, err error) error {
	if appErr, ok := domain.IsAppError(err); ok {
		return c.Status(appErr.Status).JSON(appErr)
	}
	return c.Status(500).JSON(fiber.Map{
		"type":   "INTERNAL_ERROR",
		"title":  "Error interno",
		"status": 500,
		"detail": "Error interno del servidor",
	})
}
