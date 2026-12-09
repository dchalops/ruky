import * as Joi from 'joi';

export const envValidationSchema = Joi.object({
  NODE_ENV: Joi.string().valid('development', 'production', 'test').default('development'),
  PORT: Joi.number().default(3003),

  DATABASE_URL: Joi.string().required(),
  REDIS_URL: Joi.string().required(),
  RABBITMQ_URL: Joi.string().required(),

  JWT_ACCESS_SECRET: Joi.string().min(32).required(),

  PG_HOST: Joi.string().default('localhost'),
  PG_PORT: Joi.number().default(5432),
  PG_USER: Joi.string().default('ruky'),
  PG_PASSWORD: Joi.string().default('ruky_secret'),
  PG_DATABASE: Joi.string().default('catalog_db'),

  CACHE_ROUTES_LIST_TTL: Joi.number().default(60),
  CACHE_ROUTE_DETAIL_TTL: Joi.number().default(300),
  CACHE_ROUTE_STOPS_TTL: Joi.number().default(600),
  CACHE_CATEGORIES_TTL: Joi.number().default(3600),
});
