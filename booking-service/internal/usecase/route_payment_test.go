package usecase

import (
	"context"
	"errors"
	"testing"


	"github.com/ruky-app/booking-service/internal/domain"
	"github.com/ruky-app/booking-service/internal/repository"
)

// noIdempotency: no cached response (the validations run first).
type noIdempotency struct{ repository.IdempotencyRepository }

func (noIdempotency) Get(context.Context, string) (*repository.IdempotencyEntry, error) {
	return nil, errors.New("not found")
}

// Shared routes are paid before reserving: cash is rejected up front.
func TestUnitCreateBooking_CashNotAllowedForRoutes(t *testing.T) {
	uc := &CreateBookingUseCase{idempotency: noIdempotency{}}
	_, err := uc.Execute(context.Background(), CreateBookingInput{
		Seats:           1,
		PaymentMethodID: domain.CashPaymentMethodID,
	})
	if !errors.Is(err, domain.ErrCashNotAllowed) {
		t.Fatalf("want CASH_NOT_ALLOWED, got %v", err)
	}

	_, err = uc.Execute(context.Background(), CreateBookingInput{
		Seats:           1,
		PaymentMethodID: domain.TransferPaymentMethodID,
	})
	if !errors.Is(err, domain.ErrTransferProofRequired) {
		t.Fatalf("transfer without proof: want TRANSFER_PROOF_REQUIRED, got %v", err)
	}
}
