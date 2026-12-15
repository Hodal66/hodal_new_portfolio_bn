import httpStatus from 'http-status';
import { Request, Response, NextFunction } from 'express';
import { config } from '../config';
import ApiError from '../utils/ApiError';
import logger from '../utils/logger';

export const errorConverter = (err: any, req: Request, res: Response, next: NextFunction) => {
  let error = err;
  if (!(error instanceof ApiError)) {
    // Postgres errors can arrive directly or wrapped by Drizzle (err.cause)
    const pgCode: string | undefined = error.code || error.cause?.code;
    if (pgCode === '23505') {
      error = new ApiError(httpStatus.CONFLICT, 'A record with this value already exists');
    } else if (pgCode === '23503') {
      error = new ApiError(httpStatus.BAD_REQUEST, 'Referenced record does not exist');
    } else if (pgCode === '22P02' || pgCode === '22007' || pgCode === '22008') {
      error = new ApiError(httpStatus.BAD_REQUEST, 'Invalid value format');
    } else if (pgCode === '23502') {
      error = new ApiError(httpStatus.BAD_REQUEST, 'A required field is missing');
    } else {
      const statusCode = error.statusCode || httpStatus.INTERNAL_SERVER_ERROR;
      const message = error.message || (httpStatus[statusCode as keyof typeof httpStatus] as string);
      error = new ApiError(statusCode, message, false, err.stack);
    }
  }
  next(error);
};

export const errorHandler = (err: ApiError, req: Request, res: Response, _next: NextFunction) => {
  let { statusCode, message } = err;
  if (config.env === 'production' && !err.isOperational) {
    statusCode = httpStatus.INTERNAL_SERVER_ERROR;
    message = 'An unexpected error occurred';
  }

  // Log errors server-side (never expose stack to client in prod)
  if (config.env === 'development') {
    logger.error(`[${statusCode}] ${message}`, { stack: err.stack, url: req.originalUrl });
  } else if (statusCode >= 500) {
    logger.error(`[${statusCode}] ${message} — ${req.method} ${req.originalUrl}`);
  }

  const response: any = {
    code: statusCode,
    message,
  };

  // Only include stack trace in development
  if (config.env === 'development') {
    response.stack = err.stack;
  }

  res.status(statusCode).json(response);
};
