package http

import (
	"fmt"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/gofiber/fiber/v2/middleware/cors"
	"github.com/gofiber/fiber/v2/middleware/recover"
	"github.com/prometheus/client_golang/prometheus/promhttp"
	"github.com/ruky-ec/dispatch-service/internal/config"
	"github.com/ruky-ec/dispatch-service/internal/transport/http/handlers"
	"github.com/ruky-ec/dispatch-service/internal/transport/http/middleware"
	"github.com/valyala/fasthttp/fasthttpadaptor"
)

type Server struct {
	app             *fiber.App
	cfg             *config.Config
	dispatchHandler *handlers.DispatchHandler
	tripHandler     *handlers.TripHandler
	adminHandler    *handlers.AdminHandler
	wsHandler       *handlers.WSHandler
	boardHandler    *handlers.DriverBoardHandler
}

func NewServer(
	cfg *config.Config,
	dispatchHandler *handlers.DispatchHandler,
	tripHandler *handlers.TripHandler,
	adminHandler *handlers.AdminHandler,
	wsHandler *handlers.WSHandler,
	boardHandler *handlers.DriverBoardHandler,
) *Server {
	app := fiber.New(fiber.Config{
		AppName:               "dispatch-service",
		ReadTimeout:           10 * time.Second,
		WriteTimeout:          10 * time.Second,
		IdleTimeout:           60 * time.Second,
		DisableStartupMessage: cfg.Environment == "production",
		ErrorHandler:          globalErrorHandler,
	})

	s := &Server{
		app: app, cfg: cfg,
		dispatchHandler: dispatchHandler,
		tripHandler:     tripHandler,
		adminHandler:    adminHandler,
		wsHandler:       wsHandler,
		boardHandler:    boardHandler,
	}
	s.setupMiddleware()
	s.setupRoutes()
	return s
}

func (s *Server) setupMiddleware() {
	s.app.Use(recover.New())
	s.app.Use(cors.New())
	s.app.Use(middleware.TraceID())
}

func (s *Server) setupRoutes() {
	// Health
	s.app.Get("/health", func(c *fiber.Ctx) error {
		return c.JSON(fiber.Map{"status": "ok", "service": "dispatch-service"})
	})

	// Prometheus metrics
	s.app.Get("/metrics", func(c *fiber.Ctx) error {
		handler := fasthttpadaptor.NewFastHTTPHandler(promhttp.Handler())
		handler(c.Context())
		return nil
	})

	// WebSocket route (before JWT middleware)
	s.app.Use("/ws", s.wsHandler.UpgradeMiddleware())
	s.app.Get("/ws/dispatch/request/:id", s.wsHandler.HandleWS())

	// Authenticated API routes
	api := s.app.Group("/api/v1", middleware.JWTAuth(s.cfg.JWTAccessSecret))

	// Dispatch
	dispatch := api.Group("/dispatch")
	dispatch.Post("/quote", middleware.RateLimit(60, time.Minute), s.dispatchHandler.CreateQuote)
	dispatch.Post("/request", middleware.RateLimit(30, time.Minute), s.dispatchHandler.CreateRequest)
	dispatch.Get("/request/:id", s.dispatchHandler.GetRequest)
	dispatch.Get("/requests/me", s.dispatchHandler.ListMyRequests)
	dispatch.Post("/request/:id/cancel", s.dispatchHandler.CancelRequest)
	dispatch.Post("/request/:id/change-destination", s.dispatchHandler.ChangeDestination)
	dispatch.Post("/request/:id/change-destination/confirm", s.dispatchHandler.ConfirmChangeDestination)

	// Offers (driver endpoints)
	dispatch.Get("/offers/me", middleware.RequireRole("DRIVER"), s.boardHandler.MyOffers)
	dispatch.Post("/offers/:id/respond", middleware.RequireRole("DRIVER"), s.dispatchHandler.RespondOffer)

	// Scheduled rides a driver can take in advance
	scheduled := dispatch.Group("/scheduled", middleware.RequireRole("DRIVER"))
	scheduled.Get("/available", s.boardHandler.AvailableScheduled)
	scheduled.Get("/me", s.boardHandler.MyScheduled)
	scheduled.Post("/:id/reserve", s.boardHandler.Reserve)
	scheduled.Delete("/:id/reserve", s.boardHandler.Release)

	// Private trip lifecycle (assigned driver only)
	trips := dispatch.Group("/trips", middleware.RequireRole("DRIVER"))
	trips.Get("/active", s.boardHandler.ActiveTrip) // before /:id
	trips.Get("/:id", s.tripHandler.GetTrip)
	trips.Post("/:id/arrive", s.tripHandler.Arrive)
	trips.Post("/:id/start", s.tripHandler.Start)
	trips.Post("/:id/complete", s.tripHandler.Complete)
	trips.Post("/:id/cancel", s.tripHandler.Cancel)

	// Back-office (admin-bff: forwarded admin JWT or SERVICE token)
	admin := dispatch.Group("/admin", middleware.RequireRole("ADMIN", "SUPER_ADMIN", "SUPPORT", middleware.RoleService))
	admin.Get("/metrics", s.adminHandler.Metrics)
	admin.Get("/requests", s.adminHandler.ListRequests)
	admin.Get("/requests/:id", s.adminHandler.GetRequest)
}

func (s *Server) Listen() error {
	return s.app.Listen(fmt.Sprintf(":%d", s.cfg.Port))
}

func (s *Server) Shutdown() error {
	return s.app.Shutdown()
}

func globalErrorHandler(c *fiber.Ctx, err error) error {
	return c.Status(500).JSON(fiber.Map{
		"type":   "INTERNAL_ERROR",
		"title":  "Error interno",
		"status": 500,
		"detail": "Error interno del servidor",
	})
}
