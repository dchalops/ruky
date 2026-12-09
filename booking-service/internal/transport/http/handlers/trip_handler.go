package handlers

import (
	"github.com/go-playground/validator/v10"
	"github.com/gofiber/fiber/v2"
	"github.com/google/uuid"
	"github.com/ruky-app/booking-service/internal/transport/http/dto"
	"github.com/ruky-app/booking-service/internal/transport/http/middleware"
	"github.com/ruky-app/booking-service/internal/usecase"
)

type TripHandler struct {
	validate    *validator.Validate
	startUC     *usecase.StartTripUseCase
	completeUC  *usecase.CompleteTripUseCase
	boardUC     *usecase.BoardPassengerUseCase
	noShowUC    *usecase.MarkNoShowUseCase
}

func NewTripHandler(
	startUC *usecase.StartTripUseCase,
	completeUC *usecase.CompleteTripUseCase,
	boardUC *usecase.BoardPassengerUseCase,
	noShowUC *usecase.MarkNoShowUseCase,
) *TripHandler {
	return &TripHandler{
		validate:   validator.New(),
		startUC:    startUC,
		completeUC: completeUC,
		boardUC:    boardUC,
		noShowUC:   noShowUC,
	}
}

// POST /api/v1/trips/:id/start
func (h *TripHandler) StartTrip(c *fiber.Ctx) error {
	tripID, err := uuid.Parse(c.Params("id"))
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"type": "INVALID_ID", "status": 400, "detail": "ID inválido"})
	}

	driverID := middleware.GetUserID(c)

	result, err := h.startUC.Execute(c.Context(), usecase.StartTripInput{
		TripInstanceID: tripID,
		DriverID:       driverID,
	})
	if err != nil {
		return respondError(c, err)
	}

	return c.Status(200).JSON(result)
}

// POST /api/v1/trips/:id/complete
func (h *TripHandler) CompleteTrip(c *fiber.Ctx) error {
	tripID, err := uuid.Parse(c.Params("id"))
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"type": "INVALID_ID", "status": 400, "detail": "ID inválido"})
	}

	driverID := middleware.GetUserID(c)

	result, err := h.completeUC.Execute(c.Context(), usecase.CompleteTripInput{
		TripInstanceID: tripID,
		DriverID:       driverID,
	})
	if err != nil {
		return respondError(c, err)
	}

	return c.Status(200).JSON(result)
}

// POST /api/v1/trips/:id/board
func (h *TripHandler) BoardPassenger(c *fiber.Ctx) error {
	tripID, err := uuid.Parse(c.Params("id"))
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"type": "INVALID_ID", "status": 400, "detail": "ID inválido"})
	}

	var req dto.BoardPassengerRequest
	if err := c.BodyParser(&req); err != nil {
		return c.Status(400).JSON(fiber.Map{"type": "VALIDATION_ERROR", "status": 400, "detail": err.Error()})
	}
	if err := h.validate.Struct(req); err != nil {
		return c.Status(400).JSON(fiber.Map{"type": "VALIDATION_ERROR", "status": 400, "detail": err.Error()})
	}

	driverID := middleware.GetUserID(c)

	result, err := h.boardUC.Execute(c.Context(), usecase.BoardPassengerInput{
		TripInstanceID: tripID,
		BookingID:      req.BookingID,
		DriverID:       driverID,
	})
	if err != nil {
		return respondError(c, err)
	}

	return c.Status(200).JSON(result)
}

// POST /api/v1/trips/:id/no-show
func (h *TripHandler) MarkNoShow(c *fiber.Ctx) error {
	tripID, err := uuid.Parse(c.Params("id"))
	if err != nil {
		return c.Status(400).JSON(fiber.Map{"type": "INVALID_ID", "status": 400, "detail": "ID inválido"})
	}

	var req dto.MarkNoShowRequest
	if err := c.BodyParser(&req); err != nil {
		return c.Status(400).JSON(fiber.Map{"type": "VALIDATION_ERROR", "status": 400, "detail": err.Error()})
	}
	if err := h.validate.Struct(req); err != nil {
		return c.Status(400).JSON(fiber.Map{"type": "VALIDATION_ERROR", "status": 400, "detail": err.Error()})
	}

	driverID := middleware.GetUserID(c)

	result, err := h.noShowUC.Execute(c.Context(), usecase.MarkNoShowInput{
		TripInstanceID: tripID,
		BookingID:      req.BookingID,
		DriverID:       driverID,
	})
	if err != nil {
		return respondError(c, err)
	}

	return c.Status(200).JSON(result)
}

// POST /api/v1/trips/:id/passengers/:bookingId/board (path-param variant of /board)
func (h *TripHandler) BoardPassengerByPath(c *fiber.Ctx) error {
	tripID, bookingID, ok := tripAndBookingParams(c)
	if !ok {
		return c.Status(400).JSON(fiber.Map{"type": "INVALID_ID", "status": 400, "detail": "ID inválido"})
	}
	result, err := h.boardUC.Execute(c.Context(), usecase.BoardPassengerInput{
		TripInstanceID: tripID,
		BookingID:      bookingID,
		DriverID:       middleware.GetUserID(c),
	})
	if err != nil {
		return respondError(c, err)
	}
	return c.Status(200).JSON(result)
}

// POST /api/v1/trips/:id/passengers/:bookingId/no-show (path-param variant of /no-show)
func (h *TripHandler) MarkNoShowByPath(c *fiber.Ctx) error {
	tripID, bookingID, ok := tripAndBookingParams(c)
	if !ok {
		return c.Status(400).JSON(fiber.Map{"type": "INVALID_ID", "status": 400, "detail": "ID inválido"})
	}
	result, err := h.noShowUC.Execute(c.Context(), usecase.MarkNoShowInput{
		TripInstanceID: tripID,
		BookingID:      bookingID,
		DriverID:       middleware.GetUserID(c),
	})
	if err != nil {
		return respondError(c, err)
	}
	return c.Status(200).JSON(result)
}

func tripAndBookingParams(c *fiber.Ctx) (uuid.UUID, uuid.UUID, bool) {
	tripID, err1 := uuid.Parse(c.Params("id"))
	bookingID, err2 := uuid.Parse(c.Params("bookingId"))
	return tripID, bookingID, err1 == nil && err2 == nil
}
