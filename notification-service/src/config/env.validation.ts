import * as Joi from 'joi';

export const envValidationSchema = Joi.object({
  NODE_ENV: Joi.string()
    .valid('development', 'production', 'test')
    .default('development'),
  PORT: Joi.number().default(3011),

  DATABASE_URL: Joi.string().uri().required(),
  REDIS_URL: Joi.string().required(),
  RABBITMQ_URL: Joi.string().required(),

  JWT_ACCESS_SECRET: Joi.string().min(32).required(),

  TWILIO_ACCOUNT_SID: Joi.string().default(''),
  TWILIO_AUTH_TOKEN: Joi.string().default(''),
  TWILIO_PHONE_NUMBER: Joi.string().default(''),

  SENDGRID_API_KEY: Joi.string().default(''),
  SENDGRID_FROM_EMAIL: Joi.string().default('noreply@ruky.app'),
  SENDGRID_FROM_NAME: Joi.string().default('Ruky'),

  FIREBASE_PROJECT_ID: Joi.string().default(''),
  FIREBASE_SERVICE_ACCOUNT_PATH: Joi.string().default(''),

  ADMIN_PHONE_NUMBER: Joi.string().default('+593999999999'),
  // Optional ops mailbox for SOS alerts (SMS goes to ADMIN_PHONE_NUMBER)
  OPS_ALERT_EMAIL: Joi.string().email().allow('').default(''),

  // Shared secret for /internal/* service-to-service routes (empty = dev, no check)
  INTERNAL_API_KEY: Joi.string().allow('').default(''),
});
