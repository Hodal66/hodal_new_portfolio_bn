import express, { Application, Request, Response, NextFunction } from 'express';
import helmet from 'helmet';
import cors from 'cors';
import morgan from 'morgan';
import compression from 'compression';
import rateLimit from 'express-rate-limit';
import httpStatus from 'http-status';
import { ApolloServer } from '@apollo/server';
import { expressMiddleware } from '@apollo/server/express4';
import { ApolloServerPluginDrainHttpServer } from '@apollo/server/plugin/drainHttpServer';
import http from 'http';
import bodyParser from 'body-parser';
import { isAllowedOrigin } from './utils/origins';

import { config } from './config';
import routes from './routes/v1';
import { errorConverter, errorHandler } from './middlewares/error';
import { schema } from './graphql';
import { optionalAuth } from './middlewares/auth';
import logger from './utils/logger';

const app: Application = express();
const httpServer = http.createServer(app);

// Behind Vercel's proxy: use X-Forwarded-For for req.ip (rate limits, activity logs)
app.set('trust proxy', 1);

// ────────────────────────────── Apollo Server 4 Setup ──────────────────────────────

export const apolloServer = new ApolloServer({
  schema,
  plugins: [ApolloServerPluginDrainHttpServer({ httpServer })],
  formatError: (error) => {
    logger.error('GraphQL Error', {
      message: error.message,
      path: error.path,
      extensions: error.extensions,
    });
    // Don't leak stack traces in production
    if (config.env === 'production') {
      return { message: error.message, code: error.extensions?.code || 'INTERNAL_SERVER_ERROR' };
    }
    return error;
  },
});

// ────────────────────────────── Middleware ──────────────────────────────

if (config.env !== 'test') {
  app.use(morgan(config.env === 'production' ? 'combined' : 'dev'));
}

app.use(helmet({
  crossOriginEmbedderPolicy: false,
  contentSecurityPolicy: config.env === 'production' ? undefined : false,
}));

app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));
app.use(compression());

app.use(cors({
  origin: (origin, callback) => {
    // Non-browser clients (curl, server-to-server) send no Origin header
    if (!origin) return callback(null, true);
    // Unknown origins get no CORS headers (no error, so preflights don't 500)
    callback(null, isAllowedOrigin(origin));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'],
}));

// ── Tiered Rate Limiting ──────────────────────────────────────
// Tier 1: Strict OTP generation limit — 5 requests per 15 min per IP
// (per-email cooldown is enforced separately in otp.service.ts)
const otpGenerationLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  message: { code: 429, message: 'Too many OTP requests. Please try again in 15 minutes.' },
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: false,
});

// Tier 2: OTP verification — 10 per 15 min per IP
const otpVerificationLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: { code: 429, message: 'Too many verification attempts. Please try again in 15 minutes.' },
  standardHeaders: true,
  legacyHeaders: false,
});

// Tier 3: General auth routes (login, logout, refresh)
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: { code: 429, message: 'Too many requests, please try again later.' },
  standardHeaders: true,
  legacyHeaders: false,
});

// ──────────────────────── Health Check ───────────────────────
app.get('/health', (_req: Request, res: Response) => {
  res.status(httpStatus.OK).json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    environment: config.env,
    version: '1.0.0',
  });
});

// ── SEO Handlers (Root Level Visibility) ──────────────────
import * as seoController from './controllers/seo.controller';
app.get('/sitemap.xml', seoController.getSitemap);
app.get('/robots.txt', seoController.getRobots);

// API Routes
app.use('/v1', routes);

// ──────────────────────────── GraphQL (Apollo 4) ────────────────────────────
// Apollo must be started before its middleware is created. On Vercel there is no
// startup hook, so it starts on the first /graphql request and is reused after that.
let graphqlHandler: express.RequestHandler | null = null;
let graphqlStarting: Promise<express.RequestHandler> | null = null;

const getGraphqlHandler = () => {
  if (graphqlHandler) return Promise.resolve(graphqlHandler);
  if (!graphqlStarting) {
    graphqlStarting = apolloServer.start().then(() => {
      graphqlHandler = expressMiddleware(apolloServer, {
        context: async ({ req }) => ({ user: (req as any).user }),
      }) as unknown as express.RequestHandler;
      return graphqlHandler;
    });
  }
  return graphqlStarting;
};

app.use('/graphql', optionalAuth, bodyParser.json(), (req: Request, res: Response, next: NextFunction) => {
  getGraphqlHandler()
    .then((handler) => handler(req, res, next))
    .catch(next);
});

// 404 handler
app.use((_req: Request, res: Response) => {
  res.status(httpStatus.NOT_FOUND).json({ code: 404, message: 'Route not found' });
});

app.use(errorConverter);
app.use(errorHandler);

export default app;
export { app, httpServer };
