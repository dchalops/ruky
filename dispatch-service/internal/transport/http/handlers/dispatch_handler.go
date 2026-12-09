package handlers

import (
	"time"

	"github.com/go-playground/validator/v10"
	"github.com/gofiber/fiber/v2"
	"github.com/google/uuid"
	"github.com/ruky-ec/dispatch-service/internal/domain"
	"github.com/ruky-ec/dispatch-service/internal/transport/http/dto"
	"github.com/ruky-ec/dispatch-service/internal/transport/http/middleware"
	"github.com/ruky-ec/dispatch-service/internal/usecase"
)

type DispatchHandler struct {
	createQuoteUC   usecase.CreateQuoteUseCase
	createRequestUC usecase.CreateRequestUseCase
	cancelRequestUC usecase.CancelRequestUseCase
	respondOfferUC  usecase.RespondOfferUseCase
	changeDestUC    usecase.ChangeDestinationUseCase
	getRequestUC    usecase.GetRequestUseCase
	validate        *validator.Validate
}

func NewDispatchHandler(
	createQuoteUC usecase.CreateQuoteUseCase,
	createRequestUC usecase.CreateRequestUseCase,
	cancelRequestUC usecase.CancelRequestUseCase,
	respondOfferUC usecase.RespondOfferUseCase,
	changeDestUC usecase.ChangeDestinationUseCase,
	getRequestUC usecase.GetRequestUseCase,
) *DispatchHandler {
	return &DispatchHandler{
		createQuoteUC:   createQuoteUC,
		createRequestUC: createRequestUC,
		cancelRequestUC: cancelRequestUC,
		respondOfferUC:  respondOfferUC,
		changeDestUC:    changeDestUC,
		getRequestUC:    getRequestUC,
		validate:        validator.New(),
	}
}

// CreateQuote handles POST /api/v1/dispatch/quote
func (h *DispatchHandler) CreateQuote(c *fiber.Ctx) error {
	userID := middleware.GetUserID(c)

	var req dto.QuoteRequest
	if err := c.BodyParser(&req); err != nil {
		return c.Status(400).JSON(fiber.Map{
			"type": "INVALID_BODY", "title": "Body invalido", "status": 400,
			"detail": "No se pudo parsear el cuerpo de la solicitud",
		})
	}

	if err := h.validate.Struct(req); err != nil {
		return c.Status(400).JSON(fiber.Map{
			"type": "VALIDATION_ERROR", "title": "Error de validacion", "status": 400,
			"detail": err.Error(),
		})
	}

	quote, err := h.createQuoteUC.Execute(c.Context(), userID, &req)
	if err != nil {
		return handleError(c, err)
	}

	return c.Status(201).JSON(dto.QuoteResponse{
		QuoteID:             quote.ID.String(),
		DriversNearby:       quote.DriversNearby,
		SearchWindowMinutes: quote.SearchWindowMinutes,
		PickupETASeconds:    quote.PickupETASeconds,
		TripDurationSeconds: quote.DurationSeconds,
		DistanceKm:          quote.DistanceKm,
		Fare:                quote.Fare,
		Currency:            quote.Currency,
		SurgeMultiplier:     quote.SurgeMultiplier,
		Breakdown: dto.BreakdownDTO{
			BaseFare:       quote.FareBreakdown.BaseFare,
			PerKmCharge:    quote.FareBreakdown.PerKmCharge,
			PerMinCharge:   quote.FareBreakdown.PerMinCharge,
			SurgeCharge:    quote.FareBreakdown.SurgeCharge,
			NightSurcharge: quote.FareBreakdown.NightSurcharge,
			AirportFee:     quote.FareBreakdown.AirportFee,
			PlatformFee:    quote.FareBreakdown.PlatformFee,
		},
		ScheduledAt: dto.TimeStr(quote.ScheduledAt),
		ExpiresAt:   quote.ExpiresAt.Format(time.RFC3339),
	})
}

// CreateRequest handles POST /api/v1/dispatch/request
func (h *DispatchHandler) CreateRequest(c *fiber.Ctx) error {
	userID := middleware.GetUserID(c)

	idempotencyKey := c.Get("Idempotency-Key")
	if idempotencyKey == "" {
		return c.Status(400).JSON(fiber.Map{
			"type": "MISSING_IDEMPOTENCY_KEY", "title": "Header Idempotency-Key requerido", "status": 400,
			"detail": "Este endpoint requiere el header Idempotency-Key (UUID v4)",
		})
	}

	var req dto.CreateRequestDTO
	if err := c.BodyParser(&req); err != nil {
		return c.Status(400).JSON(fiber.Map{
			"type": "INVALID_BODY", "title": "Body invalido", "status": 400,
			"detail": "No se pudo parsear el cuerpo de la solicitud",
		})
	}

	if err := h.validate.Struct(req); err != nil {
		return c.Status(400).JSON(fiber.Map{
			"type": "VALIDATION_ERROR", "title": "Error de validacion", "status": 400,
			"detail": err.Error(),
		})
	}

	request, err := h.createRequestUC.Execute(c.Context(), userID, &req, idempotencyKey)
	if err != nil {
		return handleError(c, err)
	}

	return c.Status(201).JSON(dto.RequestResponse{
		RequestID:   request.ID.String(),
		Status:      string(request.Status),
		ScheduledAt: dto.TimeStr(request.ScheduledAt),
		CreatedAt:   request.CreatedAt.UTC().Format(time.RFC3339),
	})
}

// CancelRequest handles POST /api/v1/dispatch/request/:id/cancel
func (h *DispatchHandler) CancelRequest(c *fiber.Ctx) error {
	userID := middleware.GetUserID(c)

	requestID, err := uuid.Parse(c.Params("id"))
	if err != nil {
		return c.Status(400).JSON(fiber.Map{
			"type": "INVALID_ID", "title": "ID invalido", "status": 400,
			"detail": "El ID proporcionado no es un UUID valido",
		})
	}

	var req dto.CancelRequestDTO
	if len(c.Body()) > 0 {
		if err := c.BodyParser(&req); err != nil {
			return c.Status(400).JSON(fiber.Map{
				"type": "INVALID_BODY", "title": "Body invalido", "status": 400,
				"detail": "No se pudo parsear el cuerpo de la solicitud",
			})
		}
	}
	if len(req.Reason) > 500 {
		req.Reason = req.Reason[:500]
	}

	result, err := h.cancelRequestUC.Execute(c.Context(), requestID, userID, req.Reason)
	if err != nil {
		return handleError(c, err)
	}

	return c.JSON(result)
}

// ChangeDestination handles POST /api/v1/dispatch/request/:id/change-destination
func (h *DispatchHandler) ChangeDestination(c *fiber.Ctx) error {
	userID := middleware.GetUserID(c)

	requestID, err := uuid.Parse(c.Params("id"))
	if err != nil {
		return c.Status(400).JSON(fiber.Map{
			"type": "INVALID_ID", "title": "ID invalido", "status": 400,
			"detail": "El ID proporcionado no es un UUID valido",
		})
	}

	var req dto.ChangeDestDTO
	if err := c.BodyParser(&req); err != nil {
		return c.Status(400).JSON(fiber.Map{
			"type": "INVALID_BODY", "title": "Body invalido", "status": 400,
			"detail": "No se pudo parsear el cuerpo de la solicitud",
		})
	}

	if err := h.validate.Struct(req); err != nil {
		return c.Status(400).JSON(fiber.Map{
			"type": "VALIDATION_ERROR", "title": "Error de validacion", "status": 400,
			"detail": err.Error(),
		})
	}

	result, err := h.changeDestUC.Execute(c.Context(), requestID, userID, &req)
	if err != nil {
		return handleError(c, err)
	}

	return c.JSON(result)
}

// ConfirmChangeDestination handles POST /api/v1/dispatch/request/:id/change-destination/confirm
func (h *DispatchHandler) ConfirmChangeDestination(c *fiber.Ctx) error {
	userID := middleware.GetUserID(c)

	requestID, err := uuid.Parse(c.Params("id"))
	if err != nil {
		return c.Status(400).JSON(fiber.Map{
			"type": "INVALID_ID", "title": "ID invalido", "status": 400,
			"detail": "El ID proporcionado no es un UUID valido",
		})
	}

	var req dto.ConfirmChangeDTO
	if err := c.BodyParser(&req); err != nil {
		return c.Status(400).JSON(fiber.Map{
			"type": "INVALID_BODY", "title": "Body invalido", "status": 400,
			"detail": "No se pudo parsear el cuerpo de la solicitud",
		})
	}
	if err := h.validate.Struct(req); err != nil {
		return c.Status(400).JSON(fiber.Map{
			"type": "VALIDATION_ERROR", "title": "Error de validacion", "status": 400,
			"detail": err.Error(),
		})
	}

	if err := h.changeDestUC.Confirm(c.Context(), requestID, userID, req.ChangeID); err != nil {
		return handleError(c, err)
	}

	return c.JSON(fiber.Map{"request_id": requestID.String(), "change_id": req.ChangeID, "status": "confirmed"})
}

// RespondOffer handles POST /api/v1/dispatch/offers/:id/respond
func (h *DispatchHandler) RespondOffer(c *fiber.Ctx) error {
	driverID := middleware.GetUserID(c)

	offerID, err := uuid.Parse(c.Params("id"))
	if err != nil {
		return c.Status(400).JSON(fiber.Map{
			"type": "INVALID_ID", "title": "ID invalido", "status": 400,
			"detail": "El ID proporcionado no es un UUID valido",
		})
	}

	var req dto.OfferRespondDTO
	if err := c.BodyParser(&req); err != nil {
		return c.Status(400).JSON(fiber.Map{
			"type": "INVALID_BODY", "title": "Body invalido", "status": 400,
			"detail": "No se pudo parsear el cuerpo de la solicitud",
		})
	}

	if err := h.respondOfferUC.Execute(c.Context(), offerID, driverID, req.Accepted); err != nil {
		return handleError(c, err)
	}

	status := "rejected"
	if req.Accepted {
		status = "accepted"
	}
	return c.JSON(fiber.Map{"offer_id": offerID.String(), "status": status})
}

// GetRequest handles GET /api/v1/dispatch/request/:id
func (h *DispatchHandler) GetRequest(c *fiber.Ctx) error {
	userID := middleware.GetUserID(c)

	requestID, err := uuid.Parse(c.Params("id"))
	if err != nil {
		return c.Status(400).JSON(fiber.Map{
			"type": "INVALID_ID", "title": "ID invalido", "status": 400,
			"detail": "El ID proporcionado no es un UUID valido",
		})
	}

	request, err := h.getRequestUC.Execute(c.Context(), requestID, userID, middleware.GetRole(c))
	if err != nil {
		return handleError(c, err)
	}

	return c.JSON(dto.NewRequestDetail(request))
}

// ListMyRequests handles GET /api/v1/dispatch/requests/me?status=SCHEDULED&page&limit
// (the caller's own requests as passenger, newest first).
func (h *DispatchHandler) ListMyRequests(c *fiber.Ctx) error {
	res, err := h.getRequestUC.ListMine(c.Context(), middleware.GetUserID(c),
		c.QueryInt("page", 1), c.QueryInt("limit", 20), c.Query("status"))
	if err != nil {
		return handleError(c, err)
	}
	return c.JSON(dto.NewRequestList(res.Items, res.Total, res.Page, res.Limit))
}

// handleError converts domain errors to HTTP responses.
func handleError(c *fiber.Ctx, err error) error {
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
