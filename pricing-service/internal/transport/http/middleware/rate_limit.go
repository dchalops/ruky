package middleware

import (
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/gofiber/fiber/v2/middleware/limiter"
)

func RateLimit(max int, window time.Duration) fiber.Handler {
	return limiter.New(limiter.Config{
		Max:        max,
		Expiration: window,
		KeyGenerator: func(c *fiber.Ctx) string {
			userId := GetUserID(c)
			if userId != [16]byte{} {
				return userId.String()
			}
			return c.IP()
		},
		LimitReached: func(c *fiber.Ctx) error {
			return c.Status(429).JSON(fiber.Map{
				"type":   "TOO_MANY_REQUESTS",
				"title":  "Demasiadas solicitudes",
				"status": 429,
				"detail": "Has excedido el límite de solicitudes. Intenta más tarde.",
			})
		},
	})
}
