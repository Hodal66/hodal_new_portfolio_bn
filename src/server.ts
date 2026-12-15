/**
 * Entry point. Vercel detects this Express app (src/server.ts) and runs it as one
 * Vercel Function with Fluid compute; the default export is the HTTP server so that
 * Socket.IO WebSocket connections work too. Locally, `npm run dev` listens on PORT.
 */
import express from 'express';
import app, { httpServer } from './application';
import { config } from './config';
import { pool } from './db';
import logger from './utils/logger';
import { initSocket } from './utils/socket';

initSocket(httpServer);
logger.info('Socket.io initialized');

if (!process.env.VERCEL) {
  const server = httpServer.listen(config.port, '0.0.0.0', () => {
    logger.info(`Server listening on port ${config.port} [${config.env}]`);
  });

  const shutdown = (code: number) => {
    server.close(() => {
      pool.end().finally(() => {
        logger.info('Server closed gracefully');
        process.exit(code);
      });
    });
  };

  process.on('uncaughtException', (error: Error) => {
    logger.error('Unexpected error occurred', { error: error.message, stack: error.stack });
    shutdown(1);
  });
  process.on('unhandledRejection', (reason: any) => {
    logger.error('Unhandled promise rejection', { error: reason?.message ?? String(reason) });
  });
  process.on('SIGTERM', () => {
    logger.info('SIGTERM received — shutting down');
    shutdown(0);
  });
}

export const expressApp: express.Application = app;
export default httpServer;
