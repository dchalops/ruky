package usecase

import (
	"errors"
	"fmt"
	"net/http"
	"testing"

	"github.com/ruky-ec/dispatch-service/internal/client"
	"github.com/ruky-ec/dispatch-service/internal/domain"
)

func TestPricingErrorKeepsRejectionReason(t *testing.T) {
	rej := &client.PricingRejection{Status: http.StatusBadRequest, Type: "ORIGIN_OUTSIDE_ZONE", Detail: "x"}
	if got := pricingError(fmt.Errorf("wrap: %w", rej)); got != domain.ErrOriginOutsideZone {
		t.Fatalf("origin outside zone: got %v", got)
	}
	other := &client.PricingRejection{Status: http.StatusNotFound, Type: "CATEGORY_NOT_FOUND", Title: "t", Detail: "d"}
	var app *domain.AppError
	if !errors.As(pricingError(other), &app) || app.Status != http.StatusNotFound || app.Type != "CATEGORY_NOT_FOUND" {
		t.Fatalf("other rejection: got %v", app)
	}
	if got := pricingError(errors.New("connection refused")); got != domain.ErrInternal {
		t.Fatalf("network failure: got %v", got)
	}
}
