import * as Joi from 'joi';

export const envValidationSchema = Joi.object({
  NODE_ENV: Joi.string()
    .valid('development', 'production', 'test')
    .default('development'),
  PORT: Joi.number().default(3010),

  DATABASE_URL: Joi.string().uri().required(),
  REDIS_URL: Joi.string().required(),
  RABBITMQ_URL: Joi.string().required(),

  JWT_ACCESS_SECRET: Joi.string().min(32).required(),

  USER_SERVICE_URL: Joi.string().uri().required(),
  BOOKING_SERVICE_URL: Joi.string().uri().required(),
  DISPATCH_SERVICE_URL: Joi.string().uri().optional(),
  NOTIFICATION_SERVICE_URL: Joi.string().uri().required(),

  VIOLENCE_KEYWORDS: Joi.string().default(
    'amenaza,golpe,arma,agresion,violencia,threat,weapon,assault,violence,attack',
  ),
});
