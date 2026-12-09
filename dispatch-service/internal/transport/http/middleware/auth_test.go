package middleware

import (
	"net/http/httptest"
	"testing"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const secret = "test-secret-at-least-32-characters-long"

func sign(t *testing.T, claims jwt.MapClaims, method jwt.SigningMethod) string {
	t.Helper()
	claims["exp"] = time.Now().Add(time.Minute).Unix()
	s, err := jwt.NewWithClaims(method, claims).SignedString([]byte(secret))
	require.NoError(t, err)
	return s
}

func newApp() *fiber.App {
	app := fiber.New()
	app.Get("/admin", JWTAuth(secret), RequireRole("ADMIN", "SUPER_ADMIN", "SUPPORT", RoleService), func(c *fiber.Ctx) error {
		return c.SendString(GetUserID(c).String())
	})
	return app
}

func status(t *testing.T, app *fiber.App, token string) (int, string) {
	t.Helper()
	req := httptest.NewRequest("GET", "/admin", nil)
	req.Header.Set("Authorization", "Bearer "+token)
	resp, err := app.Test(req)
	require.NoError(t, err)
	body := make([]byte, 64)
	n, _ := resp.Body.Read(body)
	return resp.StatusCode, string(body[:n])
}

func TestJWTAuth_ServiceTokenWithNonUUIDSubject(t *testing.T) {
	app := newApp()

	code, body := status(t, app, sign(t, jwt.MapClaims{"sub": "admin-bff", "role": "SERVICE"}, jwt.SigningMethodHS256))
	assert.Equal(t, 200, code)
	assert.Equal(t, uuid.Nil.String(), body)

	// Non-service tokens must carry a UUID subject
	code, _ = status(t, app, sign(t, jwt.MapClaims{"sub": "admin-bff", "role": "ADMIN"}, jwt.SigningMethodHS256))
	assert.Equal(t, 401, code)

	admin := uuid.New()
	code, body = status(t, app, sign(t, jwt.MapClaims{"sub": admin.String(), "role": "SUPPORT"}, jwt.SigningMethodHS256))
	assert.Equal(t, 200, code)
	assert.Equal(t, admin.String(), body)

	code, _ = status(t, app, sign(t, jwt.MapClaims{"sub": uuid.NewString(), "role": "CLIENT"}, jwt.SigningMethodHS256))
	assert.Equal(t, 403, code)

	// Only HS256 is accepted
	code, _ = status(t, app, sign(t, jwt.MapClaims{"sub": admin.String(), "role": "ADMIN"}, jwt.SigningMethodHS512))
	assert.Equal(t, 401, code)
}
