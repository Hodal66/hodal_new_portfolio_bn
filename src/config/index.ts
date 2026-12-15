import dotenv from 'dotenv';
import path from 'path';
import Joi from 'joi';

dotenv.config({ path: path.join(__dirname, '../../.env') });

const envVarsSchema = Joi.object()
  .keys({
    NODE_ENV: Joi.string().valid('production', 'development', 'test').required(),
    PORT: Joi.number().default(10000),
    DATABASE_URL: Joi.string().description('Postgres connection string (set by the Neon integration)'),
    POSTGRES_URL: Joi.string().description('Fallback Postgres connection string'),
    JWT_ACCESS_SECRET: Joi.string().required().description('JWT Access Secret'),
    JWT_REFRESH_SECRET: Joi.string().required().description('JWT Refresh Secret'),
    JWT_ACCESS_EXPIRATION_MINUTES: Joi.number().default(60),
    JWT_REFRESH_EXPIRATION_DAYS: Joi.number().default(7),
    EMAIL_HOST: Joi.string().default('smtp.gmail.com'),
    EMAIL_PORT: Joi.number().default(587),
    EMAIL_USER: Joi.string().required(),
    EMAIL_PASS: Joi.string().required(),
    EMAIL_FROM: Joi.string().description('the from field in the emails sent by the app'),
    EMAIL_SECURE: Joi.string().default('false'),
    ENABLE_EMAIL_NOTIFICATIONS: Joi.string().default('false'),
    ADMIN_EMAILS: Joi.string().allow('').default(''),
    HodalTechGridAPIKey: Joi.string().description('SendGrid API Key'),
    CLOUDINARY_CLOUD_NAME: Joi.string().required(),
    CLOUDINARY_API_KEY: Joi.string().required(),
    CLOUDINARY_API_SECRET: Joi.string().required(),
    REDIS_URL: Joi.string().description('Redis URL for rate limiting, OTP storage and realtime fan-out'),
    KV_URL: Joi.string().description('Redis URL set by the Upstash integration (used if REDIS_URL is missing)'),
    SENDGRID_DYNAMIC_TEMPLATE_ID: Joi.string().required().description('SendGrid Dynamic Template ID'),
    FRONTEND_URL: Joi.string().default('https://hodaltech.online'),
    CORS_ORIGINS: Joi.string().allow('').default('').description('Extra comma-separated origins allowed to call the API'),
  })
  .or('DATABASE_URL', 'POSTGRES_URL')
  .or('REDIS_URL', 'KV_URL')
  .unknown();

const { value: envVars, error } = envVarsSchema.prefs({ errors: { label: 'key' } }).validate(process.env);

if (error) {
  throw new Error(`Config validation error: ${error.message}`);
}

const env = envVars.NODE_ENV || 'development';

export const config = {
  env,
  port: envVars.PORT,
  frontendUrl: envVars.FRONTEND_URL,

  database: {
    url: (envVars.DATABASE_URL || envVars.POSTGRES_URL) as string,
  },

  corsOrigins: (envVars.CORS_ORIGINS as string)
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean),

  jwt: {
    secret: envVars.JWT_ACCESS_SECRET,
    refreshSecret: envVars.JWT_REFRESH_SECRET,
    accessExpirationMinutes: envVars.JWT_ACCESS_EXPIRATION_MINUTES,
    refreshExpirationDays: envVars.JWT_REFRESH_EXPIRATION_DAYS,
    resetPasswordExpirationMinutes: 30,
  },

  cloudinary: {
    cloud_name: envVars.CLOUDINARY_CLOUD_NAME,
    api_key: envVars.CLOUDINARY_API_KEY,
    api_secret: envVars.CLOUDINARY_API_SECRET,
  },

  email: {
    smtp: {
      host: envVars.EMAIL_HOST,
      port: envVars.EMAIL_PORT,
      secure: envVars.EMAIL_SECURE === 'true',
      auth: {
        user: envVars.EMAIL_USER,
        pass: envVars.EMAIL_PASS,
      },
    },
    from: envVars.EMAIL_FROM || `"Hodaltech" <noreply@hodaltech.com>`,
    adminEmails: envVars.ADMIN_EMAILS || '',
    enableNotifications:
      env === 'production'
        ? envVars.ENABLE_EMAIL_NOTIFICATIONS === 'true'
        : true,
    sendgridApiKey: envVars.HodalTechGridAPIKey,
    dynamicTemplateId: envVars.SENDGRID_DYNAMIC_TEMPLATE_ID,
  },

  redis: {
    url: (envVars.REDIS_URL || envVars.KV_URL) as string,
  },

  otp: {
    expiryMinutes: Number(envVars.OTP_EXPIRY_MINUTES) || 5,
    maxAttempts: Number(envVars.OTP_MAX_ATTEMPTS) || 5,
    maxResendsPerHour: Number(envVars.OTP_MAX_RESENDS_PER_HOUR) || 5,
    cooldownSeconds: Number(envVars.OTP_COOLDOWN_SECONDS) || 60,
  },
};
