package http

import (
	"fmt"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/gofiber/fiber/v2/middleware/cors"
	"github.com/gofiber/fiber/v2/middleware/recover"
	"github.com/prometheus/client_golang/prometheus/promhttp"
	"github.com/ruky-app/booking-service/internal/config"
	"github.com/ruky-app/booking-service/internal/transport/http/handlers"
	"github.com/ruky-app/booking-service/internal/transport/http/middleware"
	"github.com/valyala/fasthttp/fasthttpadaptor"
)

type Server struct {
	app            *fiber.App
	cfg            *config.Config
	bookingHandler *handlers.BookingHandler
	tripHandler    *handlers.TripHandler
	driverHandler  *handlers.DriverHandler
	appsHandler    *handlers.ApplicationsHandler
}

func NewServer(
	cfg *config.Config,
	bookingHandler *handlers.BookingHandler,
	tripHandler *handlers.TripHandler,
	driverHandler *handlers.DriverHandler,
	appsHandler *handlers.ApplicationsHandler,
) *Server {
	app := fiber.New(fiber.Config{
		AppName:               "booking-service",
		ReadTimeout:           10 * time.Second,
		WriteTimeout:          10 * time.Second,
		IdleTimeout:           60 * time.Second,
		DisableStartupMessage: cfg.Environment == "production",
		ErrorHandler:          globalErrorHandler,
	})

	s := &Server{
		app: app, cfg: cfg,
		bookingHandler: bookingHandler,
		tripHandler:    tripHandler,
		driverHandler:  driverHandler,
		appsHandler:    appsHandler,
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
		return c.JSON(fiber.Map{"status": "ok", "service": "booking-service"})
	})

	// Prometheus metrics
	s.app.Get("/metrics", func(c *fiber.Ctx) error {
		handler := fasthttpadaptor.NewFastHTTPHandler(promhttp.Handler())
		handler(c.Context())
		return nil
	})

	// Read-only aggregates for the admin dashboard (admin-bff): staff JWTs or
	// the admin-bff service JWT (role SERVICE). Registered BEFORE the /api/v1
	// group so the end-user JWT middleware (which rejects SERVICE) never runs.
	staffOrService := middleware.StaffOrService(s.cfg.JWTAccessSecret,
		"ADMIN", "SUPER_ADMIN", "SUPPORT", middleware.RoleService)
	s.app.Get("/api/v1/bookings/count", staffOrService, s.bookingHandler.CountBookings)
	s.app.Get("/api/v1/bookings/route-passengers", staffOrService, s.bookingHandler.RoutePassengers)
	s.app.Get("/api/v1/trips/active", staffOrService, s.driverHandler.ActiveTripForDriver)
	// Drivers' schedule change requests, decided in the panel (admin-bff gateway).
	staffOnly := middleware.StaffOrService(s.cfg.JWTAccessSecret, "ADMIN", "SUPER_ADMIN", "SUPPORT")
	s.app.Get("/api/v1/schedule-changes", staffOnly, s.appsHandler.ListScheduleChanges)
	s.app.Post("/api/v1/schedule-changes/:id/approve", staffOnly, s.appsHandler.DecideScheduleChange(true))
	s.app.Post("/api/v1/schedule-changes/:id/reject", staffOnly, s.appsHandler.DecideScheduleChange(false))
	// One booking for other services (location-service "Compartir viaje"
	// page: status and driver). SERVICE only, read-only.
	s.app.Get("/api/v1/bookings/:id/share-status",
		middleware.StaffOrService(s.cfg.JWTAccessSecret, middleware.RoleService),
		s.bookingHandler.GetBooking)

	api := s.app.Group("/api/v1", middleware.JWTAuth(s.cfg.JWTAccessSecret))

	// Bookings
	bookings := api.Group("/bookings")
	bookings.Post("/", middleware.RateLimit(100, time.Minute), s.bookingHandler.CreateBooking)
	bookings.Get("/", s.bookingHandler.ListBookings)
	bookings.Get("/me", s.bookingHandler.ListMyBookings) // must be registered before /:id
	bookings.Get("/seat-map", s.bookingHandler.SeatMap) // must be registered before /:id
	bookings.Get("/:id", s.bookingHandler.GetBooking)
	bookings.Post("/:id/cancel", s.bookingHandler.CancelBooking)
	bookings.Post("/:id/sos", middleware.RateLimit(5, time.Minute), s.bookingHandler.TriggerSOS)

	// Trips (driver endpoints)
	trips := api.Group("/trips")
	trips.Get("/:id", s.driverHandler.GetTrip)
	trips.Post("/:id/start", s.tripHandler.StartTrip)
	trips.Post("/:id/complete", s.tripHandler.CompleteTrip)
	trips.Post("/:id/board", s.tripHandler.BoardPassenger)   // legacy: {bookingId} in body
	trips.Post("/:id/no-show", s.tripHandler.MarkNoShow)     // legacy: {bookingId} in body
	trips.Post("/:id/passengers/:bookingId/board", s.tripHandler.BoardPassengerByPath)
	trips.Post("/:id/passengers/:bookingId/no-show", s.tripHandler.MarkNoShowByPath)
	trips.Post("/:id/stops/:stopId/arrive", s.driverHandler.ArriveAtStop)
	trips.Post("/:id/stops/:stopId/depart", s.driverHandler.DepartStop)

	// Driver work plan (Kong routes these two paths to booking-service)
	driversMe := api.Group("/drivers/me")
	driversMe.Get("/next-trip", s.driverHandler.NextTrip)
	driversMe.Get("/schedule", s.driverHandler.Schedule)
	// Driver applications to shared-route schedules
	driversMe.Get("/route-offers", s.appsHandler.RouteOffers)
	driversMe.Post("/route-applications", s.appsHandler.Apply)
	driversMe.Delete("/route-applications/:tripId", s.appsHandler.Withdraw)
	driversMe.Post("/route-applications/:tripId/decision", s.appsHandler.Decision)
	driversMe.Post("/route-applications/:tripId/schedule-change", s.appsHandler.RequestScheduleChange)
	driversMe.Get("/schedule-changes", s.appsHandler.MyScheduleChanges)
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
