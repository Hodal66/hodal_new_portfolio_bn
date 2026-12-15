import httpStatus from 'http-status';
import { Request, Response } from 'express';
import crypto from 'crypto';
import { createUser, getUserByEmail, getUserById, setUserFields } from '../services/user.service';
import { loginUserWithEmailAndPassword } from '../services/auth.service';
import {
  generateAuthTokens,
  generateResetPasswordToken,
  verifyToken,
  blacklistUserTokens,
  blacklistToken,
  findToken,
  TokenType,
} from '../services/token.service';
import catchAsync from '../utils/catchAsync';
import { sendRegistrationEmail, sendAdminNotification, sendOtpEmail, sendPasswordResetOtpEmail, logOtpForDev } from '../services/email.service';
import { db, notifications } from '../db';
import { toDoc } from '../db/serialize';
import ApiError from '../utils/ApiError';
import logger from '../utils/logger';
import { config } from '../config';
import redis from '../utils/redis';

/** ──────────────────────── Helpers ──────────────────────── */

const sanitizeUser = (user: any) => toDoc(user);

/**
 * Professional OTP Generator & Redis Storer.
 * Uses crypto.randomInt for high-entropy 6-digit codes.
 * Stores in Redis with 10-minute TTL.
 */
const issueOtp = async (email: string, purpose: 'verify' | 'reset'): Promise<string> => {
  const otp = crypto.randomInt(100000, 999999).toString();
  const key = `otp:${purpose}:${email.toLowerCase().trim()}`;
  
  // Store in Redis: { otp, attempts: 0 } with 10 min TTL
  await redis.set(key, JSON.stringify({ otp, attempts: 0 }), 'EX', 600);
  
  logOtpForDev(email, otp, purpose);
  return otp;
};

/** ──────────────────────── Auth Handlers ──────────────────────── */

export const register = catchAsync(async (req: Request, res: Response) => {
  const user = await createUser(req.body);
  const otp = await issueOtp(user.email, 'verify');

  // Async notifications
  sendOtpEmail(user.email, user.name, otp).catch(e => logger.error('OTP Email Fail', e));
  sendAdminNotification(user.email, user.name).catch(e => logger.error('Admin Alert Fail', e));
  
  db.insert(notifications)
    .values({
      title: 'New User Registration',
      message: `${user.name} (${user.email}) initiated registration.`,
      type: 'newUser',
    })
    .catch(() => {});

  res.status(httpStatus.CREATED).json({
    message: 'Entity initialized. Security token dispatched to email ecosystem.',
    email: user.email,
    ...(config.env !== 'production' ? { devOtp: otp } : {}),
  });
});

export const verifyRegistrationOtp = catchAsync(async (req: Request, res: Response) => {
  const { email, otp } = req.body;
  const key = `otp:verify:${email.toLowerCase().trim()}`;
  const data = await redis.get(key);

  if (!data) throw new ApiError(httpStatus.BAD_REQUEST, 'Security token expired or invalid initialization.');
  const { otp: storedOtp } = JSON.parse(data);

  if (storedOtp !== otp) {
    throw new ApiError(httpStatus.UNAUTHORIZED, 'Invalid security token sequence.');
  }

  // Success: Burn the OTP
  await redis.del(key);

  const existing = await getUserByEmail(email);
  if (!existing) throw new ApiError(httpStatus.NOT_FOUND, 'Entity not found in cryptovault.');

  const user = await setUserFields(existing.id, { status: 'active', isEmailVerified: true });

  const tokens = await generateAuthTokens(user);
  sendRegistrationEmail(user.email, user.name); // fire-and-forget; errors are logged inside

  res.json({ message: 'Identity verified. Access tokens granted.', user: sanitizeUser(user), tokens });
});

export const login = catchAsync(async (req: Request, res: Response) => {
  const { email, password } = req.body;
  const user = await loginUserWithEmailAndPassword(email, password);

  if (user.status === 'pending') {
    const otp = await issueOtp(user.email, 'verify');
    sendOtpEmail(user.email, user.name, otp).catch(() => {});
    return res.status(httpStatus.FORBIDDEN).json({
      message: 'Verification required. A new security token has been dispatched.',
      email: user.email,
      requiresVerification: true,
      ...(config.env !== 'production' ? { devOtp: otp } : {}),
    });
  }

  const tokens = await generateAuthTokens(user);
  res.send({ user: sanitizeUser(user), tokens });
});

export const forgotPassword = catchAsync(async (req: Request, res: Response) => {
  const { email } = req.body;
  const user = await getUserByEmail(email);

  // Safety: Always return 200, but only issue OTP if user exists
  if (user) {
    const otp = await issueOtp(user.email, 'reset');
    sendPasswordResetOtpEmail(user.email, otp).catch(() => {});
  }

  res.json({ message: 'If the entity exists in our vault, a recovery sequence has been dispatched.' });
});

export const verifyResetOtp = catchAsync(async (req: Request, res: Response) => {
  const { email, otp } = req.body;
  const key = `otp:reset:${email.toLowerCase().trim()}`;
  const data = await redis.get(key);

  if (!data) throw new ApiError(httpStatus.BAD_REQUEST, 'Recovery sequence expired.');
  const { otp: storedOtp } = JSON.parse(data);

  if (storedOtp !== otp) throw new ApiError(httpStatus.UNAUTHORIZED, 'Invalid recovery token.');

  await redis.del(key);
  const user = await getUserByEmail(email);
  if (!user) throw new ApiError(httpStatus.NOT_FOUND, 'User not found.');

  const resetToken = await generateResetPasswordToken(user.id);
  res.json({ message: 'Recovery authorized.', resetToken });
});

export const resetPassword = catchAsync(async (req: Request, res: Response) => {
  const { resetToken, password } = req.body;
  const tokenDoc = await verifyToken(resetToken, TokenType.RESET_PASSWORD);
  const user = await getUserById(tokenDoc.user);

  if (!user) throw new ApiError(httpStatus.UNAUTHORIZED, 'Identity verification failed.');

  await setUserFields(user.id, { password });

  await blacklistToken(tokenDoc.id);
  await blacklistUserTokens(user.id);

  res.json({ message: 'Password overwrite successful. Access restored.' });
});

export const logout = catchAsync(async (req: Request, res: Response) => {
  const { refreshToken } = req.body;
  const tokenDoc = refreshToken ? await findToken(refreshToken, TokenType.REFRESH) : null;
  if (tokenDoc) {
    await blacklistToken(tokenDoc.id);
  }
  res.status(httpStatus.NO_CONTENT).send();
});

export const refreshTokens = catchAsync(async (req: Request, res: Response) => {
  const { refreshToken } = req.body;
  const tokenDoc = await verifyToken(refreshToken, TokenType.REFRESH);
  const user = await getUserById(tokenDoc.user);
  if (!user) throw new ApiError(httpStatus.UNAUTHORIZED, 'Invalid session.');

  await blacklistToken(tokenDoc.id);
  const tokens = await generateAuthTokens(user);
  res.send(tokens);
});

export const resendOtpHandler = catchAsync(async (req: Request, res: Response) => {
  const { email, purpose } = req.body;
  const user = await getUserByEmail(email);
  if (!user) return res.json({ message: 'Dispatched.' });

  const type = purpose === 'passwordReset' ? 'reset' : 'verify';
  const otp = await issueOtp(email, type);
  
  if (type === 'verify') sendOtpEmail(email, user.name, otp).catch(() => {});
  else sendPasswordResetOtpEmail(email, otp).catch(() => {});

  res.json({ message: 'New security token dispatched.', ...(config.env !== 'production' ? { devOtp: otp } : {}) });
});
