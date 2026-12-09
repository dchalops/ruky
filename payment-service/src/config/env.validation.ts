import * as Joi from 'joi';

export const envValidationSchema = Joi.object({
  NODE_ENV: Joi.string()
    .valid('development', 'production', 'test')
    .default('development'),
  PORT: Joi.number().default(3009),

  DATABASE_URL: Joi.string().uri().required(),
  REDIS_URL: Joi.string().required(),
  RABBITMQ_URL: Joi.string().required(),

  JWT_ACCESS_SECRET: Joi.string().min(32).required(),

  STRIPE_SECRET_KEY: Joi.string().default(''),
  STRIPE_WEBHOOK_SECRET: Joi.string().default(''),

  DEFAULT_PLATFORM_PCT: Joi.number().default(0.2),
  DEFAULT_DRIVER_PCT: Joi.number().default(0.8),

  // Hosted card setup (Stripe Checkout, mode=setup) redirect pages
  PAYMENT_SETUP_SUCCESS_URL: Joi.string().allow('').default(''),
  PAYMENT_SETUP_CANCEL_URL: Joi.string().allow('').default(''),

  // Public base URL for signed invoice links (default: derived from Kong X-Forwarded-* headers)
  PUBLIC_API_BASE_URL: Joi.string().allow('').default(''),
  INVOICE_LINK_SECRET: Joi.string().allow('').default(''),

  // Bank-transfer receipts (local volume) and the bank account parameter (catalog)
  UPLOAD_DIR: Joi.string().default('uploads'),
  MAX_UPLOAD_BYTES: Joi.number().default(5 * 1024 * 1024),
  CATALOG_SERVICE_URL: Joi.string().allow('').default('http://catalog-service:3003'),
  // Promotions: free subscription days (user-service internal API)
  USER_SERVICE_URL: Joi.string().allow('').default('http://user-service:3002'),
  // Referrals: "no completed trips yet" check with the passenger's token
  BOOKING_SERVICE_URL: Joi.string().allow('').default('http://booking-service:3004'),
  DISPATCH_SERVICE_URL: Joi.string().allow('').default('http://dispatch-service:3008'),
  INTERNAL_API_KEY: Joi.string().allow('').default(''),

  // Driver earnings: hours before an earning becomes withdrawable; minimum withdrawal
  EARNINGS_HOLD_HOURS: Joi.number().min(0).default(24),
  MIN_PAYOUT_AMOUNT: Joi.number().min(0).default(5),
});
