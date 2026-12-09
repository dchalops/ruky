package handlers

import (
	"github.com/gofiber/fiber/v2"
	"github.com/ruky-ec/dispatch-service/internal/transport/http/dto"
	"github.com/ruky-ec/dispatch-service/internal/usecase"
)

// AdminHandler exposes back-office reads under /api/v1/dispatch/admin
// (roles ADMIN, SUPER_ADMIN, SUPPORT, SERVICE).
type AdminHandler struct {
	adminUC usecase.AdminUseCase
}

func NewAdminHandler(adminUC usecase.AdminUseCase) *AdminHandler {
	return &AdminHandler{adminUC: adminUC}
}

// Metrics handles GET /api/v1/dispatch/admin/metrics
func (h *AdminHandler) Metrics(c *fiber.Ctx) error {
	m, err := h.adminUC.Metrics(c.Context())
	if err != nil {
		return handleError(c, err)
	}
	return c.JSON(dto.NewAdminMetrics(m))
}

// ListRequests handles GET /api/v1/dispatch/admin/requests?page&limit&status=A,B
func (h *AdminHandler) ListRequests(c *fiber.Ctx) error {
	page := c.QueryInt("page", 1)
	limit := c.QueryInt("limit", 20)
	res, err := h.adminUC.ListRequests(c.Context(), page, limit, c.Query("status"))
	if err != nil {
		return handleError(c, err)
	}
	return c.JSON(dto.NewAdminRequestList(res.Items, res.Total, res.Page, res.Limit))
}

// GetRequest handles GET /api/v1/dispatch/admin/requests/:id
func (h *AdminHandler) GetRequest(c *fiber.Ctx) error {
	id, ok := parseRequestID(c)
	if !ok {
		return nil
	}
	req, err := h.adminUC.GetRequest(c.Context(), id)
	if err != nil {
		return handleError(c, err)
	}
	return c.JSON(dto.NewAdminRequestDetail(req))
}
