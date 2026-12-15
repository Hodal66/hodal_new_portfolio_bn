import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import moment, { Moment } from 'moment';
import httpStatus from 'http-status';
import { config } from '../config';
import { and, eq } from 'drizzle-orm';
import { db, tokens, User } from '../db';
import ApiError from '../utils/ApiError';

export enum TokenType {
  ACCESS = 'access',
  REFRESH = 'refresh',
  RESET_PASSWORD = 'resetPassword',
  VERIFY_EMAIL = 'verifyEmail',
}

/**
 * Generate a JWT token
 */
export const generateToken = (userId: string, expires: Moment, type: string, secret = config.jwt.secret as string): string => {
  const payload = {
    sub: userId,
    iat: moment().unix(),
    exp: expires.unix(),
    type,
    // Unique per token, so two tokens issued in the same second never collide
    jti: crypto.randomUUID(),
  };
  return jwt.sign(payload, secret);
};

/**
 * Save a token to the database
 */
export const saveToken = async (
  token: string,
  userId: string,
  expires: Moment,
  type: TokenType,
  blacklisted = false
) => {
  const [tokenDoc] = await db
    .insert(tokens)
    .values({ token, user: userId, expires: expires.toDate(), type, blacklisted })
    .returning();
  return tokenDoc;
};

/**
 * Verify a token and return the token document
 */
export const verifyToken = async (token: string, type: TokenType) => {
  let payload: any;
  try {
    payload = jwt.verify(token, config.jwt.secret as string);
  } catch {
    throw new ApiError(httpStatus.UNAUTHORIZED, 'Token invalid or expired');
  }
  const [tokenDoc] = await db
    .select()
    .from(tokens)
    .where(
      and(
        eq(tokens.token, token),
        eq(tokens.type, type),
        eq(tokens.user, String(payload.sub)),
        eq(tokens.blacklisted, false)
      )
    )
    .limit(1);
  if (!tokenDoc) {
    throw new ApiError(httpStatus.UNAUTHORIZED, 'Token not found or already used');
  }
  return tokenDoc;
};

/**
 * Generate auth tokens (access + refresh) and persist refresh token
 */
export const generateAuthTokens = async (user: User) => {
  const userId = user.id;

  const accessTokenExpires = moment().add(
    Number(config.jwt.accessExpirationMinutes),
    'minutes'
  );
  const accessToken = generateToken(userId, accessTokenExpires, TokenType.ACCESS);

  const refreshTokenExpires = moment().add(
    Number(config.jwt.refreshExpirationDays),
    'days'
  );
  const refreshToken = generateToken(userId, refreshTokenExpires, TokenType.REFRESH);

  // Persist refresh token in DB
  await saveToken(refreshToken, userId, refreshTokenExpires, TokenType.REFRESH);

  return {
    access: {
      token: accessToken,
      expires: accessTokenExpires.toDate(),
    },
    refresh: {
      token: refreshToken,
      expires: refreshTokenExpires.toDate(),
    },
  };
};

/**
 * Generate a password reset token (raw + hashed stored)
 */
export const generateResetPasswordToken = async (userId: string): Promise<string> => {
  const expires = moment().add(30, 'minutes'); // 30-minute window
  const token = generateToken(userId, expires, TokenType.RESET_PASSWORD);
  await saveToken(token, userId, expires, TokenType.RESET_PASSWORD);
  return token;
};

/**
 * Blacklist all refresh tokens for a user (logout)
 */
export const blacklistUserTokens = async (userId: string): Promise<void> => {
  await db
    .update(tokens)
    .set({ blacklisted: true })
    .where(and(eq(tokens.user, userId), eq(tokens.type, TokenType.REFRESH), eq(tokens.blacklisted, false)));
};

/**
 * Blacklist a single token row
 */
export const blacklistToken = async (tokenId: string): Promise<void> => {
  await db.update(tokens).set({ blacklisted: true }).where(eq(tokens.id, tokenId));
};

/**
 * Find a token row by its value and type (no JWT verification)
 */
export const findToken = async (token: string, type: TokenType) => {
  const [row] = await db
    .select()
    .from(tokens)
    .where(and(eq(tokens.token, token), eq(tokens.type, type)))
    .limit(1);
  return row ?? null;
};
