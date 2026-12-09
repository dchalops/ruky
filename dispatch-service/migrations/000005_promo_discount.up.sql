-- Promotion voucher applied when the ride completes (payment-service).
ALTER TABLE dispatch_requests ADD COLUMN IF NOT EXISTS promo_discount NUMERIC(10,2) NOT NULL DEFAULT 0;
