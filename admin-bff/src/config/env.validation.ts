import * as Joi from 'joi';

export const envValidationSchema = Joi.object({
  NODE_ENV: Joi.string()
    .valid('development', 'production', 'test')
    .default('development'),
  PORT: Joi.number().default(3012),

  REDIS_URL: Joi.string().required(),

  JWT_ACCESS_SECRET: Joi.string().min(32).required(),

  BOOKING_SERVICE_URL: Joi.string().uri().required(),
  AUTH_SERVICE_URL: Joi.string().uri().required(),
  USER_SERVICE_URL: Joi.string().uri().required(),
  PAYMENT_SERVICE_URL: Joi.string().uri().required(),
  RATING_SERVICE_URL: Joi.string().uri().required(),
  LOCATION_SERVICE_URL: Joi.string().uri().required(),
  CATALOG_SERVICE_URL: Joi.string().uri().required(),

  USE_LOCAL_STORAGE: Joi.boolean().default(true),
  LOCAL_STORAGE_PATH: Joi.string().default('./exports'),
});
