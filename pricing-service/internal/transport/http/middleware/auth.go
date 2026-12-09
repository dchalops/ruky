package middleware

import (
	"strings"

	"github.com/gofiber/fiber/v2"
	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
)

// JWTClaims are the access-token claims shared by all Ruky services. `sub`
// is a user UUID for end-user tokens; service tokens (role SERVICE, e.g.
// dispatch-service, admin-bff) may carry a non-UUID subject.
type JWTClaims struct {
	Role string `json:"role"`
	jwt.RegisteredClaims
}

// RoleService is the role carried by short-lived service-to-service tokens.
const RoleService = "SERVICE"

func JWTAuth(secret string) fiber.Handler {
	return func(c *fiber.Ctx) error {
		authHeader := c.Get("Authorization")
		if authHeader == "" {
			return c.Status(401).JSON(fiber.Map{
				"type":   "UNAUTHORIZED",
				"title":  "Token requerido",
				"status": 401,
				"detail": "Authorization header is required",
			})
		}

		tokenStr := strings.TrimPrefix(authHeader, "Bearer ")
		if tokenStr == authHeader {
			return c.Status(401).JSON(fiber.Map{
				"type":   "UNAUTHORIZED",
				"title":  "Token inválido",
				"status": 401,
				"detail": "Bearer token expected",
			})
		}

		token, err := jwt.ParseWithClaims(tokenStr, &JWTClaims{}, func(t *jwt.Token) (interface{}, error) {
			return []byte(secret), nil
		}, jwt.WithValidMethods([]string{"HS256"}))
		if err != nil || !token.Valid {
			return c.Status(401).JSON(fiber.Map{
				"type":   "UNAUTHORIZED",
				"title":  "Token inválido",
				"status": 401,
				"detail": "Invalid or expired token",
			})
		}

		claims := token.Claims.(*JWTClaims)
		userID, _ := uuid.Parse(claims.Subject) // uuid.Nil for non-UUID service subjects
		c.Locals("userId", userID)
		c.Locals("role", claims.Role)
		return c.Next()
	}
}

func GetUserID(c *fiber.Ctx) uuid.UUID {
	id, _ := c.Locals("userId").(uuid.UUID)
	return id
}

func GetRole(c *fiber.Ctx) string {
	role, _ := c.Locals("role").(string)
	return role
}
