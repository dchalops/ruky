package usecase

import (
	"errors"

	"github.com/ruky-ec/dispatch-service/internal/client"
	"github.com/ruky-ec/dispatch-service/internal/domain"
)

// pricingError turns a pricing-service failure into what the passenger
// should see: a rejected trip (outside the operating zone, …) keeps its
// reason and 4xx status; anything else is an internal error.
func pricingError(err error) error {
	var rej *client.PricingRejection
	if !errors.As(err, &rej) {
		return domain.ErrInternal
	}
	switch rej.Type {
	case domain.ErrOriginOutsideZone.Type:
		return domain.ErrOriginOutsideZone
	case domain.ErrDestOutsideZone.Type:
		return domain.ErrDestOutsideZone
	}
	return domain.NewAppError(rej.Type, rej.Title, rej.Status, rej.Detail)
}
