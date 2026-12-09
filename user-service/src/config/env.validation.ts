import * as Joi from 'joi';

export const envValidationSchema = Joi.object({
  NODE_ENV: Joi.string()
    .valid('development', 'production', 'test')
    .default('development'),
  PORT: Joi.number().default(3002),

  DATABASE_URL: Joi.string().uri().required(),
  REDIS_URL: Joi.string().required(),
  RABBITMQ_URL: Joi.string().required(),

  JWT_ACCESS_SECRET: Joi.string().min(32).required(),

  // auth-service: identity (name/phone/email) is fetched from GET /api/v1/auth/me
  AUTH_SERVICE_URL: Joi.string().uri().default('http://auth-service:3001'),
  // catalog-service: vehicles assigned to drivers (vehicles.driver_id)
  CATALOG_SERVICE_URL: Joi.string().uri().default('http://catalog-service:3003'),
  // notification-service: FCM device-token registry (POST /internal/device-tokens)
  NOTIFICATION_SERVICE_URL: Joi.string().uri().default('http://notification-service:3011'),
  // Shared key for /internal service-to-service routes (empty = network isolation only)
  INTERNAL_API_KEY: Joi.string().allow('').default(''),
  PAYMENT_SERVICE_URL: Joi.string().allow('').default('http://payment-service:3009'),

  // Local file storage (mount a volume here in docker/k8s)
  UPLOAD_DIR: Joi.string().default('uploads'),
  // Optional absolute base for public file URLs (e.g. https://api.ruky.ec).
  // When empty, relative paths (/api/v1/users/avatars/...) are returned.
  PUBLIC_FILES_BASE_URL: Joi.string().allow('').default(''),
  MAX_UPLOAD_BYTES: Joi.number().default(5 * 1024 * 1024),
  // Driver documents (PII) are only downloadable through short-lived signed URLs.
  // Empty secret = derived from JWT_ACCESS_SECRET.
  FILE_URL_SIGNING_SECRET: Joi.string().allow('').default(''),
  FILE_URL_TTL_SECONDS: Joi.number().min(30).max(86400).default(900),

  // Document types a driver must have APPROVED for KYC to be APPROVED
  REQUIRED_DRIVER_DOCUMENTS: Joi.string().default(
    'LICENSE,ID_CARD,VEHICLE_REGISTRATION,INSURANCE,CRIMINAL_RECORD,PHOTO',
  ),

  // Driver monthly subscription fee (USD) to keep the driver app enabled
  DRIVER_MONTHLY_FEE: Joi.number().min(0).default(25),

  // Right to be forgotten: grace period before anonymization (days)
  ACCOUNT_DELETION_GRACE_DAYS: Joi.number().default(7),
});
