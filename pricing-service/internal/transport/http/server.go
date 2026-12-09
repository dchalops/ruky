package http

import (
	"fmt"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/gofiber/fiber/v2/middleware/cors"
	"github.com/gofiber/fiber/v2/middleware/recover"
	"github.com/prometheus/client_golang/prometheus/promhttp"
	"github.com/ruky-app/pricing-service/internal/config"
	"github.com/ruky-app/pricing-service/internal/transport/http/handlers"
	"github.com/ruky-app/pricing-service/internal/transport/http/middleware"
	"github.com/valyala/fasthttp/fasthttpadaptor"
)

type Server struct {
	app            *fiber.App
	cfg            *config.Config
	pricingHandler *handlers.PricingHandler
}

func NewServer(
	cfg *config.Config,
	pricingHandler *handlers.PricingHandler,
) *Server {
	app := fiber.New(fiber.Config{
		AppName:               "pricing-service",
		ReadTimeout:           10 * time.Second,
		WriteTimeout:          10 * time.Second,
		IdleTimeout:           60 * time.Second,
		DisableStartupMessage: cfg.Environment == "production",
		ErrorHandler:          globalErrorHandler,
	})

	s := &Server{
		app: app, cfg: cfg,
		pricingHandler: pricingHandler,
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
		return c.JSON(fiber.Map{"status": "ok", "service": "pricing-service"})
	})

	// Prometheus metrics
	s.app.Get("/metrics", func(c *fiber.Ctx) error {
		handler := fasthttpadaptor.NewFastHTTPHandler(promhttp.Handler())
		handler(c.Context())
		return nil
	})

	api := s.app.Group("/api/v1", middleware.JWTAuth(s.cfg.JWTAccessSecret))

	// Pricing
	pricing := api.Group("/pricing")
	pricing.Post("/shared/quote", middleware.RateLimit(100, time.Minute), s.pricingHandler.SharedQuote)
	pricing.Post("/private/quote", middleware.RateLimit(100, time.Minute), s.pricingHandler.PrivateQuote)
	pricing.Get("/surge", s.pricingHandler.GetSurge)
	pricing.Post("/reconcile", s.pricingHandler.Reconcile)

	// Quotes
	quotes := api.Group("/quotes")
	quotes.Get("/:id", s.pricingHandler.GetQuote)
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
