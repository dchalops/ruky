package handlers

import (
	"context"
	"strings"
	"time"

	ws "github.com/gofiber/contrib/websocket"
	"github.com/gofiber/fiber/v2"
	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
	"github.com/ruky-ec/dispatch-service/internal/usecase"
	"github.com/ruky-ec/dispatch-service/internal/websocket"
)

type WSHandler struct {
	hub          *websocket.Hub
	jwtSecret    string
	getRequestUC usecase.GetRequestUseCase
}

// NewWSHandler creates the WS handler. getRequestUC enforces that only the
// passenger, the assigned driver, a driver holding a live offer, or back-office
// roles can subscribe to a request room.
func NewWSHandler(hub *websocket.Hub, jwtSecret string, getRequestUC usecase.GetRequestUseCase) *WSHandler {
	return &WSHandler{
		hub:          hub,
		jwtSecret:    jwtSecret,
		getRequestUC: getRequestUC,
	}
}

// UpgradeMiddleware checks if the request is a WebSocket upgrade.
func (h *WSHandler) UpgradeMiddleware() fiber.Handler {
	return func(c *fiber.Ctx) error {
		if ws.IsWebSocketUpgrade(c) {
			return c.Next()
		}
		return fiber.ErrUpgradeRequired
	}
}

// HandleWS upgrades the connection and registers the client with the hub.
func (h *WSHandler) HandleWS() fiber.Handler {
	return ws.New(func(c *ws.Conn) {
		requestID := c.Params("id")
		if requestID == "" {
			c.Close()
			return
		}

		// Parse JWT from query param
		tokenStr := c.Query("token")
		if tokenStr == "" {
			_ = c.WriteMessage(ws.CloseMessage,
				ws.FormatCloseMessage(ws.CloseNormalClosure, "token required"))
			c.Close()
			return
		}

		// Validate JWT
		userID, role, err := h.parseToken(tokenStr)
		if err != nil {
			_ = c.WriteMessage(ws.CloseMessage,
				ws.FormatCloseMessage(ws.CloseNormalClosure, "invalid token"))
			c.Close()
			return
		}

		// Validate request ID format
		reqUUID, err := uuid.Parse(requestID)
		if err != nil {
			_ = c.WriteMessage(ws.CloseMessage,
				ws.FormatCloseMessage(ws.CloseNormalClosure, "invalid request_id"))
			c.Close()
			return
		}

		// Access check: the caller must be allowed to read this request
		if h.getRequestUC != nil {
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			_, accessErr := h.getRequestUC.Execute(ctx, reqUUID, userID, role)
			cancel()
			if accessErr != nil {
				_ = c.WriteMessage(ws.CloseMessage,
					ws.FormatCloseMessage(ws.ClosePolicyViolation, "forbidden"))
				c.Close()
				return
			}
		}

		// Register client
		client := websocket.NewClient(h.hub, c, requestID)
		h.hub.Register(client)

		// Start read/write loops
		go client.WriteLoop()
		client.ReadLoop() // blocks until disconnect
	})
}

func (h *WSHandler) parseToken(tokenStr string) (uuid.UUID, string, error) {
	tokenStr = strings.TrimPrefix(tokenStr, "Bearer ")

	type claims struct {
		UserID uuid.UUID `json:"sub"`
		Role   string    `json:"role"`
		jwt.RegisteredClaims
	}

	token, err := jwt.ParseWithClaims(tokenStr, &claims{}, func(t *jwt.Token) (interface{}, error) {
		return []byte(h.jwtSecret), nil
	})
	if err != nil {
		return uuid.UUID{}, "", err
	}
	if !token.Valid {
		return uuid.UUID{}, "", jwt.ErrTokenInvalidClaims
	}

	cl := token.Claims.(*claims)
	return cl.UserID, cl.Role, nil
}
