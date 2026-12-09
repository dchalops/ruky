package domain

import "github.com/google/uuid"

// TransferPaymentMethodID is payment-service's well-known id for a bank
// transfer: the passenger sends the transfer number and/or a receipt, the
// booking is confirmed at once and staff verify it later. A rejected
// transfer (payment.transfer_rejected) cancels the booking.
var TransferPaymentMethodID = uuid.MustParse("7a540000-0000-4000-8000-000000000000")

// CashPaymentMethodID is payment-service's well-known id for cash. Shared-route
// bookings are paid before reserving (transfer, card or wallet credit): cash
// is only for private rides (dispatch-service).
var CashPaymentMethodID = uuid.MustParse("ca540000-0000-4000-8000-000000000000")

// ReasonPaymentRejected is the cancellation reason of a booking whose bank
// transfer was rejected by staff.
const ReasonPaymentRejected = "PAYMENT_REJECTED"
