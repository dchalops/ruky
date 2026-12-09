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

const testSecret = "test-secret-at-least-32-characters-long!!"

func sign(t *testing.T, sub, role string) string {
	t.Helper()
	tok := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.MapClaims{
		"sub": sub, "role": role, "exp": time.Now().Add(time.Hour).Unix(),
	})
	s, err := tok.SignedString([]byte(testSecret))
	require.NoError(t, err)
	return s
}

func newTestApp() *fiber.App {
	app := fiber.New()
	app.Get("/api/v1/bookings/count",
		StaffOrService(testSecret, "ADMIN", "SUPER_ADMIN", "SUPPORT", RoleService),
		func(c *fiber.Ctx) error { return c.SendString(GetRole(c)) })
	api := app.Group("/api/v1", JWTAuth(testSecret))
	api.Get("/bookings/me", func(c *fiber.Ctx) error { return c.SendString(GetUserID(c).String()) })
	return app
}

func status(t *testing.T, app *fiber.App, path, token string) int {
	t.Helper()
	req := httptest.NewRequest("GET", path, nil)
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	resp, err := app.Test(req)
	require.NoError(t, err)
	return resp.StatusCode
}

func TestStaffOrService(t *testing.T) {
	app := newTestApp()
	user := uuid.NewString()

	assert.Equal(t, 401, status(t, app, "/api/v1/bookings/count", ""), "token required")
	assert.Equal(t, 401, status(t, app, "/api/v1/bookings/count", "garbage"))
	assert.Equal(t, 200, status(t, app, "/api/v1/bookings/count", sign(t, "admin-bff", RoleService)))
	for _, role := range []string{"ADMIN", "SUPER_ADMIN", "SUPPORT"} {
		assert.Equal(t, 200, status(t, app, "/api/v1/bookings/count", sign(t, user, role)), role)
	}
	for _, role := range []string{"CLIENT", "DRIVER", ""} {
		assert.Equal(t, 403, status(t, app, "/api/v1/bookings/count", sign(t, user, role)), role)
	}
}

func TestJWTAuth_RejectsServiceTokens(t *testing.T) {
	app := newTestApp()
	assert.Equal(t, 403, status(t, app, "/api/v1/bookings/me", sign(t, "admin-bff", RoleService)))
	assert.Equal(t, 401, status(t, app, "/api/v1/bookings/me", sign(t, "not-a-uuid", "CLIENT")), "user tokens need a UUID subject")
	assert.Equal(t, 200, status(t, app, "/api/v1/bookings/me", sign(t, uuid.NewString(), "CLIENT")))
}
