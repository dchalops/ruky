import * as Joi from 'joi';

export const envValidationSchema = Joi.object({
  NODE_ENV: Joi.string()
    .valid('development', 'production', 'test')
    .default('development'),
  PORT: Joi.number().default(3001),

  DATABASE_URL: Joi.string().uri().required(),
  REDIS_URL: Joi.string().required(),
  RABBITMQ_URL: Joi.string().required(),

  JWT_ACCESS_SECRET: Joi.string().min(32).required(),
  JWT_REFRESH_SECRET: Joi.string().min(32).required(),
  JWT_ACCESS_EXPIRES_IN: Joi.number().default(900),
  JWT_REFRESH_EXPIRES_IN: Joi.number().default(2592000),

  TWILIO_ACCOUNT_SID: Joi.string().default(''),
  TWILIO_AUTH_TOKEN: Joi.string().default(''),
  TWILIO_PHONE_NUMBER: Joi.string().default(''),

  OTP_TTL_SECONDS: Joi.number().default(300),
  OTP_MAX_ATTEMPTS: Joi.number().default(5),
  OTP_RATE_LIMIT_MAX: Joi.number().default(3),
  OTP_RATE_LIMIT_WINDOW_SECONDS: Joi.number().default(600),

  // SMS OTP is off: sign-in uses the face (no SMS provider cost).
  OTP_SMS_ENABLED: Joi.boolean().default(false),

  // Face login (see modules/face/face-auth.service.ts).
  FACE_MATCH_THRESHOLD: Joi.number().min(0).max(1).default(0.5),
  FACE_SAME_PERSON_THRESHOLD: Joi.number().min(0).max(1).default(0.4),
  FACE_MIN_LIVENESS: Joi.number().min(0).max(1).default(0.5),
  FACE_MIN_REAL: Joi.number().min(0).max(1).default(0),
  FACE_FRONT_MAX_YAW: Joi.number().default(15),
  FACE_TURN_MIN_YAW: Joi.number().default(18),
  FACE_MIN_SIZE: Joi.number().min(0).max(1).default(0.15),
  FACE_MAX_ATTEMPTS: Joi.number().min(1).default(5),
  FACE_LOCK_SECONDS: Joi.number().min(60).default(900),
  FACE_CHALLENGE_TTL_SECONDS: Joi.number().min(30).default(180),

  LOGIN_RATE_LIMIT_MAX: Joi.number().default(10),
  LOGIN_RATE_LIMIT_WINDOW_SECONDS: Joi.number().default(300),

  BCRYPT_ROUNDS: Joi.number().default(12),
});
