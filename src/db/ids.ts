import crypto from 'crypto';

/** 24-character hex id, the same format as the MongoDB ObjectIds the old database used. */
export const newId = (): string => crypto.randomBytes(12).toString('hex');

export const isId = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f\d]{24}$/i.test(value);
