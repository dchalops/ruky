package client

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"time"

	"github.com/google/uuid"
	"github.com/shopspring/decimal"
)

// VoucherClient redeems a passenger's promotion voucher ("carrera privada
// gratis hasta $X") when a ride completes (payment-service, SERVICE token).
type VoucherClient interface {
	Redeem(ctx context.Context, passengerID, requestID uuid.UUID, fare decimal.Decimal) (decimal.Decimal, error)
}

type voucherClient struct {
	baseURL string
	http    *http.Client
	tokens  *serviceTokenSource
}

func NewVoucherClient(paymentURL, jwtSecret string) VoucherClient {
	return &voucherClient{
		baseURL: paymentURL,
		http:    &http.Client{Timeout: 3 * time.Second},
		tokens:  newServiceTokenSource(jwtSecret),
	}
}

func (c *voucherClient) Redeem(ctx context.Context, passengerID, requestID uuid.UUID, fare decimal.Decimal) (decimal.Decimal, error) {
	body, _ := json.Marshal(map[string]interface{}{
		"userId":    passengerID.String(),
		"requestId": requestID.String(),
		"fare":      fare.InexactFloat64(),
	})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.baseURL+"/api/v1/payments/ride-vouchers/redeem", bytes.NewReader(body))
	if err != nil {
		return decimal.Zero, err
	}
	req.Header.Set("Content-Type", "application/json")
	if tok, err := c.tokens.Token(); err == nil && tok != "" {
		req.Header.Set("Authorization", "Bearer "+tok)
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return decimal.Zero, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return decimal.Zero, fmt.Errorf("redeem voucher: payment-service returned %d", resp.StatusCode)
	}
	var out struct {
		Discount float64 `json:"discount"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		return decimal.Zero, err
	}
	return decimal.NewFromFloat(out.Discount).Round(2), nil
}
