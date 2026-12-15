import jwt from 'jsonwebtoken';
import { Response, NextFunction } from 'express';
import httpStatus from 'http-status';
import { config } from '../config';
import { getUserById } from '../services/user.service';
import { toDoc } from '../db/serialize';
import ApiError from '../utils/ApiError';

/**
 * Verifies the Bearer token and sets req.user to the user's public record
 * (`_id`, `id`, name, email, roles...; never the password hash).
 */
export const auth = async (req: any, _res: Response, next: NextFunction) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new ApiError(httpStatus.UNAUTHORIZED, 'Please authenticate');
    }

    const token = authHeader.split(' ')[1];
    const payload: any = jwt.verify(token, config.jwt.secret);

    const user = await getUserById(String(payload.sub));
    if (!user) {
      throw new ApiError(httpStatus.UNAUTHORIZED, 'User not found');
    }

    req.user = toDoc(user);
    next();
  } catch (error) {
    next(new ApiError(httpStatus.UNAUTHORIZED, 'Please authenticate'));
  }
};

/**
 * Like auth, but lets anonymous requests through (used by GraphQL, where
 * each resolver decides whether a user is required).
 */
export const optionalAuth = async (req: any, res: Response, next: NextFunction) => {
  if (!req.headers.authorization) return next();
  return auth(req, res, next);
};

export const authorize = (...roles: string[]) => {
  return (req: any, _res: Response, next: NextFunction) => {
    if (!req.user || !roles.some((role) => req.user.roles.includes(role))) {
      return next(new ApiError(httpStatus.FORBIDDEN, 'Forbidden'));
    }
    next();
  };
};
