package client

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"time"

	"github.com/google/uuid"
)

// DriverAccess says whether a driver may work (account active, KYC approved,
// app enabled: monthly subscription paid and not blocked by an admin).
type DriverAccess struct {
	Allowed bool
	Message string // the admin's message when blocked
}

// UserClient reads driver eligibility from user-service.
type UserClient interface {
	DriverAccess(ctx context.Context, driverID uuid.UUID) (*DriverAccess, error)
}

type userClient struct {
	baseURL    string
	httpClient *http.Client
	tokens     *serviceTokenSource
}

// NewUserClient calls user-service GET /api/v1/users/drivers/:id (SERVICE token).
func NewUserClient(baseURL, jwtSecret string) UserClient {
	return &userClient{
		baseURL:    baseURL,
		httpClient: &http.Client{Timeout: 4 * time.Second},
		tokens:     newServiceTokenSource(jwtSecret),
	}
}

func (c *userClient) DriverAccess(ctx context.Context, driverID uuid.UUID) (*DriverAccess, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.baseURL+"/api/v1/users/drivers/"+driverID.String(), nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "application/json")
	if tok, err := c.tokens.Token(); err != nil {
		return nil, fmt.Errorf("service token: %w", err)
	} else if tok != "" {
		req.Header.Set("Authorization", "Bearer "+tok)
	}
	resp, err := c.httpClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("user-service unreachable: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusNotFound {
		return &DriverAccess{Allowed: false, Message: "No tienes un perfil de conductor."}, nil
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("user-service returned %d", resp.StatusCode)
	}
	var raw struct {
		AccountStatus string `json:"accountStatus"`
		KycStatus     string `json:"kycStatus"`
		Access        *struct {
			Enabled bool    `json:"enabled"`
			Message *string `json:"message"`
		} `json:"access"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&raw); err != nil {
		return nil, fmt.Errorf("decode driver: %w", err)
	}
	a := &DriverAccess{Allowed: raw.AccountStatus == "ACTIVE" && raw.KycStatus == "APPROVED"}
	if !a.Allowed {
		a.Message = "Tu cuenta de conductor aún no está aprobada."
	}
	if raw.Access != nil && !raw.Access.Enabled {
		a.Allowed = false
		a.Message = "Tu aplicación está deshabilitada."
		if raw.Access.Message != nil && *raw.Access.Message != "" {
			a.Message = *raw.Access.Message
		}
	}
	return a, nil
}
