package handlers

import (
	"github.com/go-playground/validator/v10"
	"github.com/gofiber/fiber/v2"
	"github.com/ruky-app/location-service/internal/domain"
	"github.com/ruky-app/location-service/internal/transport/http/dto"
	"github.com/ruky-app/location-service/internal/transport/http/middleware"
	"github.com/ruky-app/location-service/internal/usecase"
)

type LocationHandler struct {
	validate *validator.Validate
	pingUC   *usecase.PingUseCase
	nearbyUC *usecase.NearbyUseCase
}

func NewLocationHandler(
	pingUC *usecase.PingUseCase,
	nearbyUC *usecase.NearbyUseCase,
) *LocationHandler {
	return &LocationHandler{
		validate: validator.New(),
		pingUC:   pingUC,
		nearbyUC: nearbyUC,
	}
}

// POST /api/v1/locations/ping
func (h *LocationHandler) Ping(c *fiber.Ctx) error {
	var req dto.PingRequest
	if err := c.BodyParser(&req); err != nil {
		return c.Status(400).JSON(fiber.Map{"type": "VALIDATION_ERROR", "status": 400, "detail": err.Error()})
	}
	if err := h.validate.Struct(req); err != nil {
		return c.Status(400).JSON(fiber.Map{"type": "VALIDATION_ERROR", "status": 400, "detail": err.Error()})
	}

	ids, err := req.Normalize()
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"type": "VALIDATION_ERROR", "status": 400, "detail": err.Error()})
	}

	driverID := middleware.GetUserID(c)

	result, err := h.pingUC.Execute(c.Context(), usecase.PingInput{
		DriverID:          driverID,
		TripInstanceID:    ids.TripInstanceID,
		Lat:               req.Lat,
		Lng:               req.Lng,
		Heading:           req.Heading,
		Speed:             req.Speed,
		Accuracy:          req.Accuracy,
		CategoryID:        ids.CategoryID,
		VehiclePlate:      ids.VehiclePlate,
		DispatchRequestID: ids.DispatchRequestID,
	})
	if err != nil {
		return respondError(c, err)
	}

	// 200 in both cases: the driver app treats any error as a retryable failure.
	body := fiber.Map{"status": "ok", "indexed": result.Indexed}
	if result.Reason != "" {
		body["reason"] = result.Reason
	}
	return c.Status(200).JSON(body)
}

// GET /api/v1/locations/drivers/nearby
func (h *LocationHandler) NearbyDrivers(c *fiber.Ctx) error {
	query, err := dto.ParseNearbyQuery(func(key string) string { return c.Query(key) })
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"type": "VALIDATION_ERROR", "status": 400, "detail": err.Error()})
	}
	if err := h.validate.Struct(query); err != nil {
		return c.Status(400).JSON(fiber.Map{"type": "VALIDATION_ERROR", "status": 400, "detail": err.Error()})
	}

	drivers, err := h.nearbyUC.Execute(c.Context(), usecase.NearbyInput{
		Lat:        query.Lat,
		Lng:        query.Lng,
		RadiusKm:   query.RadiusKm,
		Limit:      query.Limit,
		CategoryID: query.CategoryID,
	})
	if err != nil {
		return respondError(c, err)
	}

	return c.Status(200).JSON(fiber.Map{"drivers": drivers, "count": len(drivers)})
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
