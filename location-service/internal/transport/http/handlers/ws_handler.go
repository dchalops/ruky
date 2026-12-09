package handlers

import (
	"sync"
	"time"

	"github.com/gofiber/contrib/websocket"
	"github.com/gofiber/fiber/v2"
	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
	locws "github.com/ruky-app/location-service/internal/websocket"
	"github.com/ruky-app/location-service/pkg/metrics"
	"go.uber.org/zap"
)

type WSHandler struct {
	log               *zap.Logger
	hub               *locws.Hub
	jwtSecret         string
	heartbeatInterval time.Duration
	pongTimeout       time.Duration
	sendBufferSize    int
	accessCache       sync.Map // map[string]time.Time for trip access validation cache
	accessCacheTTL    time.Duration
}

func NewWSHandler(
	log *zap.Logger,
	hub *locws.Hub,
	jwtSecret string,
	heartbeatInterval, pongTimeout time.Duration,
	sendBufferSize int,
) *WSHandler {
	return &WSHandler{
		log:               log,
		hub:               hub,
		jwtSecret:         jwtSecret,
		heartbeatInterval: heartbeatInterval,
		pongTimeout:       pongTimeout,
		sendBufferSize:    sendBufferSize,
		accessCacheTTL:    60 * time.Second,
	}
}

// UpgradeCheck is the middleware that validates before upgrading to WS.
func (h *WSHandler) UpgradeCheck() fiber.Handler {
	return func(c *fiber.Ctx) error {
		if !websocket.IsWebSocketUpgrade(c) {
			return c.Status(426).JSON(fiber.Map{"type": "UPGRADE_REQUIRED", "detail": "WebSocket upgrade required"})
		}

		// Parse JWT from query param
		tokenStr := c.Query("token")
		if tokenStr == "" {
			return c.Status(401).JSON(fiber.Map{"type": "UNAUTHORIZED", "detail": "Token query parameter required"})
		}

		type jwtClaims struct {
			UserID uuid.UUID `json:"sub"`
			Role   string    `json:"role"`
			jwt.RegisteredClaims
		}

		token, err := jwt.ParseWithClaims(tokenStr, &jwtClaims{}, func(t *jwt.Token) (interface{}, error) {
			return []byte(h.jwtSecret), nil
		})
		if err != nil || !token.Valid {
			return c.Status(401).JSON(fiber.Map{"type": "UNAUTHORIZED", "detail": "Invalid or expired token"})
		}

		claims := token.Claims.(*jwtClaims)
		c.Locals("userId", claims.UserID)
		c.Locals("role", claims.Role)

		return c.Next()
	}
}

// HandleUpgrade handles the WebSocket connection after upgrade.
func (h *WSHandler) HandleUpgrade() func(*websocket.Conn) {
	return func(conn *websocket.Conn) {
		tripID := conn.Params("id")
		if tripID == "" {
			conn.Close()
			return
		}

		client := locws.NewClient(h.hub, conn, tripID, h.sendBufferSize)
		h.hub.Register(client)

		metrics.WSConnectionsActive.Inc()
		defer metrics.WSConnectionsActive.Dec()

		// Start write loop in goroutine, read loop in current goroutine
		go client.WriteLoop(h.heartbeatInterval, h.pongTimeout)
		client.ReadLoop(h.pongTimeout)
	}
}
