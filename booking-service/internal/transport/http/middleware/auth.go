package middleware

import (
	"strings"

	"github.com/gofiber/fiber/v2"
	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
)

// RoleService is carried by service-to-service JWTs (e.g. admin-bff signs
// {sub:"admin-bff", role:"SERVICE"} with the shared secret). Its subject is not
// a user ID, so it is only accepted by StaffOrService endpoints.
const RoleService = "SERVICE"

// JWTClaims: `sub` is read through RegisteredClaims.Subject (a user UUID for
// end users, a service name for RoleService tokens).
type JWTClaims struct {
	Role string `json:"role"`
	jwt.RegisteredClaims
}

func unauthorized(c *fiber.Ctx, title, detail string) error {
	return c.Status(401).JSON(fiber.Map{"type": "UNAUTHORIZED", "title": title, "status": 401, "detail": detail})
}

func forbidden(c *fiber.Ctx, detail string) error {
	return c.Status(403).JSON(fiber.Map{"type": "FORBIDDEN", "title": "Sin permisos", "status": 403, "detail": detail})
}

// authenticate validates the bearer token; on failure it has already written
// the 401 response and returns ok=false.
func authenticate(c *fiber.Ctx, secret string) (claims *JWTClaims, ok bool, err error) {
	authHeader := c.Get("Authorization")
	if authHeader == "" {
		return nil, false, unauthorized(c, "Token requerido", "Authorization header is required")
	}
	tokenStr := strings.TrimPrefix(authHeader, "Bearer ")
	if tokenStr == authHeader || tokenStr == "" {
		return nil, false, unauthorized(c, "Token inválido", "Bearer token expected")
	}
	token, perr := jwt.ParseWithClaims(tokenStr, &JWTClaims{}, func(t *jwt.Token) (interface{}, error) {
		if _, isHMAC := t.Method.(*jwt.SigningMethodHMAC); !isHMAC {
			return nil, jwt.ErrSignatureInvalid
		}
		return []byte(secret), nil
	})
	if perr != nil || !token.Valid {
		return nil, false, unauthorized(c, "Token inválido", "Invalid or expired token")
	}
	return token.Claims.(*JWTClaims), true, nil
}

// JWTAuth authenticates end users (passengers, drivers, staff). Service
// tokens are rejected: they may only reach StaffOrService endpoints.
func JWTAuth(secret string) fiber.Handler {
	return func(c *fiber.Ctx) error {
		claims, ok, err := authenticate(c, secret)
		if !ok {
			return err
		}
		if claims.Role == RoleService {
			return forbidden(c, "Los tokens de servicio no tienen acceso a este endpoint")
		}
		userID, perr := uuid.Parse(claims.Subject)
		if perr != nil {
			return unauthorized(c, "Token inválido", "Invalid subject")
		}
		c.Locals("userId", userID)
		c.Locals("role", claims.Role)
		return c.Next()
	}
}

// StaffOrService protects read-only aggregate endpoints used by the admin
// dashboard (admin-bff): a valid JWT whose role is one of roles is required
// (typically ADMIN, SUPER_ADMIN, SUPPORT and SERVICE); anything else gets 403.
func StaffOrService(secret string, roles ...string) fiber.Handler {
	allowed := make(map[string]bool, len(roles))
	for _, r := range roles {
		allowed[r] = true
	}
	return func(c *fiber.Ctx) error {
		claims, ok, err := authenticate(c, secret)
		if !ok {
			return err
		}
		if !allowed[claims.Role] {
			return forbidden(c, "Endpoint reservado a personal administrativo y servicios internos")
		}
		if id, perr := uuid.Parse(claims.Subject); perr == nil {
			c.Locals("userId", id)
		}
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
