package http

import (
	"fmt"
	"time"

	"github.com/gofiber/contrib/websocket"
	"github.com/gofiber/fiber/v2"
	"github.com/gofiber/fiber/v2/middleware/cors"
	"github.com/gofiber/fiber/v2/middleware/recover"
	"github.com/prometheus/client_golang/prometheus/promhttp"
	"github.com/ruky-app/location-service/internal/config"
	"github.com/ruky-app/location-service/internal/transport/http/handlers"
	"github.com/ruky-app/location-service/internal/transport/http/middleware"
	"github.com/valyala/fasthttp/fasthttpadaptor"
)

type Server struct {
	app             *fiber.App
	cfg             *config.Config
	locationHandler *handlers.LocationHandler
	wsHandler       *handlers.WSHandler
	shareHandler    *handlers.ShareHandler
}

func NewServer(
	cfg *config.Config,
	locationHandler *handlers.LocationHandler,
	wsHandler *handlers.WSHandler,
	shareHandler *handlers.ShareHandler,
) *Server {
	app := fiber.New(fiber.Config{
		AppName:               "location-service",
		ReadTimeout:           10 * time.Second,
		WriteTimeout:          10 * time.Second,
		IdleTimeout:           60 * time.Second,
		DisableStartupMessage: cfg.Environment == "production",
		ErrorHandler:          globalErrorHandler,
	})

	s := &Server{
		app: app, cfg: cfg,
		locationHandler: locationHandler,
		wsHandler:       wsHandler,
		shareHandler:    shareHandler,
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
		return c.JSON(fiber.Map{"status": "ok", "service": "location-service"})
	})

	// Prometheus metrics
	s.app.Get("/metrics", func(c *fiber.Ctx) error {
		handler := fasthttpadaptor.NewFastHTTPHandler(promhttp.Handler())
		handler(c.Context())
		return nil
	})

	// "Compartir viaje": public, read-only (registered before the JWT group,
	// whose middleware applies to every later /api/v1 route).
	s.app.Get("/api/v1/locations/shares/:token/view", s.shareHandler.PublicView)
	s.app.Get("/api/v1/locations/shares/:token", s.shareHandler.PublicGet)

	api := s.app.Group("/api/v1", middleware.JWTAuth(s.cfg.JWTAccessSecret))

	// Locations
	locations := api.Group("/locations")
	locations.Post("/shares", s.shareHandler.Create)
	locations.Delete("/shares/:token", s.shareHandler.Stop)
	locations.Get("/trips/:kind/:id/driver", s.shareHandler.TripDriver)
	locations.Post("/ping", middleware.RateLimit(1, s.cfg.PingRateLimitPerDriver), s.locationHandler.Ping)

	// Nearby drivers (no auth — public endpoint)
	s.app.Get("/api/v1/locations/drivers/nearby", s.locationHandler.NearbyDrivers)

	// WebSocket — JWT via query param
	s.app.Use("/ws", s.wsHandler.UpgradeCheck())
	s.app.Get("/ws/locations/trip/:id", websocket.New(s.wsHandler.HandleUpgrade()))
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
