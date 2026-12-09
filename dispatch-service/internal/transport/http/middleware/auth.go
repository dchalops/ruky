package middleware

import (
	"strings"

	"github.com/gofiber/fiber/v2"
	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
)

// RoleService identifies service-to-service tokens (e.g. admin-bff). Their
// `sub` is a service name, not a user UUID.
const RoleService = "SERVICE"

type JWTClaims struct {
	Sub  string `json:"sub"`
	Role string `json:"role"`
	jwt.RegisteredClaims
}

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
				"title":  "Token invalido",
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
				"title":  "Token invalido",
				"status": 401,
				"detail": "Invalid or expired token",
			})
		}

		claims := token.Claims.(*JWTClaims)
		userID, uuidErr := uuid.Parse(claims.Sub)
		if uuidErr != nil {
			// Only service tokens may carry a non-UUID subject; they act as uuid.Nil.
			if claims.Role != RoleService {
				return c.Status(401).JSON(fiber.Map{
					"type":   "UNAUTHORIZED",
					"title":  "Token invalido",
					"status": 401,
					"detail": "Invalid subject claim",
				})
			}
			userID = uuid.Nil
		}
		c.Locals("userId", userID)
		c.Locals("subject", claims.Sub)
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

// RequireRole rejects requests whose JWT role is not in the allowed list.
// Must run after JWTAuth.
func RequireRole(roles ...string) fiber.Handler {
	allowed := make(map[string]bool, len(roles))
	for _, r := range roles {
		allowed[r] = true
	}
	return func(c *fiber.Ctx) error {
		if !allowed[GetRole(c)] {
			return c.Status(403).JSON(fiber.Map{
				"type":   "FORBIDDEN",
				"title":  "Rol no permitido",
				"status": 403,
				"detail": "Este endpoint requiere el rol: " + strings.Join(roles, ", "),
			})
		}
		return c.Next()
	}
}
