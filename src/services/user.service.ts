import httpStatus from 'http-status';
import bcrypt from 'bcrypt';
import validator from 'validator';
import { and, desc, eq, ilike, ne, or, sql, SQL } from 'drizzle-orm';
import { db, users, User } from '../db';
import { toDoc, toDocs } from '../db/serialize';
import ApiError from '../utils/ApiError';

export type { User };

const PASSWORD_ROUNDS = 12;
const ROLES = ['user', 'admin'];

export const normalizeEmail = (email: string) => email.toLowerCase().trim();

export const hashPassword = (password: string) => bcrypt.hash(password, PASSWORD_ROUNDS);

export const comparePassword = async (user: User, password: string): Promise<boolean> => {
  if (!user.password) return false;
  return bcrypt.compare(password, user.password);
};

/** Validation the Mongoose schema used to do on save. */
const validateUserFields = (body: any) => {
  if (body.email !== undefined && !validator.isEmail(String(body.email))) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'Invalid email');
  }
  if (body.phoneNumber && !validator.isMobilePhone(String(body.phoneNumber))) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'Invalid phone number');
  }
  if (body.password !== undefined && String(body.password).length < 8) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'Password must be at least 8 characters');
  }
  if (body.roles && !(body.roles as string[]).every((r) => ROLES.includes(r))) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'Invalid role');
  }
};

/** Only these columns can be written from request bodies. */
const pickWritable = (body: any) => {
  const out: Partial<typeof users.$inferInsert> = {};
  for (const key of ['name', 'email', 'password', 'status', 'isEmailVerified', 'provider', 'providerId', 'avatar', 'phoneNumber', 'roles'] as const) {
    if (body[key] !== undefined) (out as any)[key] = body[key];
  }
  if (typeof out.name === 'string') out.name = out.name.trim();
  if (typeof out.email === 'string') out.email = normalizeEmail(out.email);
  if (typeof out.phoneNumber === 'string') out.phoneNumber = out.phoneNumber.trim();
  return out;
};

export const isEmailTaken = async (email: string, excludeUserId?: string): Promise<boolean> => {
  const where = excludeUserId
    ? and(eq(users.email, normalizeEmail(email)), ne(users.id, excludeUserId))
    : eq(users.email, normalizeEmail(email));
  const [row] = await db.select({ id: users.id }).from(users).where(where).limit(1);
  return !!row;
};

/**
 * Create a user
 */
export const createUser = async (userBody: any): Promise<User> => {
  // Map 'fullName' field from frontend to 'name'
  if (userBody.fullName && !userBody.name) {
    userBody.name = userBody.fullName;
  }
  validateUserFields(userBody);
  if (await isEmailTaken(userBody.email)) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'Email already taken');
  }
  const values = pickWritable(userBody) as typeof users.$inferInsert;
  if (values.password) values.password = await hashPassword(values.password);
  const [user] = await db.insert(users).values(values).returning();
  return user;
};

/**
 * Get user by email (includes the password hash, for auth comparisons only)
 */
export const getUserByEmail = async (email: string): Promise<User | null> => {
  const [user] = await db.select().from(users).where(eq(users.email, normalizeEmail(email))).limit(1);
  return user ?? null;
};

/**
 * Get user by id
 */
export const getUserById = async (id: string): Promise<User | null> => {
  if (!id) return null;
  const [user] = await db.select().from(users).where(eq(users.id, String(id))).limit(1);
  return user ?? null;
};

/**
 * Low-level update used by auth flows (can set status, password, roles...)
 */
export const setUserFields = async (userId: string, fields: any): Promise<User> => {
  validateUserFields(fields);
  const values = pickWritable(fields);
  if (values.password) values.password = await hashPassword(values.password);
  const [user] = await db.update(users).set(values).where(eq(users.id, userId)).returning();
  if (!user) throw new ApiError(httpStatus.NOT_FOUND, 'User not found');
  return user;
};

/**
 * Update user by id (profile endpoints; roles cannot be changed here)
 */
export const updateUserById = async (userId: string, updateBody: any): Promise<User> => {
  const user = await getUserById(userId);
  if (!user) {
    throw new ApiError(httpStatus.NOT_FOUND, 'User not found');
  }
  const body = { ...updateBody };
  // Prevent direct role escalation from this endpoint
  delete body.roles;
  if (body.email && (await isEmailTaken(body.email, userId))) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'Email already taken');
  }
  return setUserFields(userId, body);
};

/**
 * Delete user by id
 */
export const deleteUserById = async (userId: string): Promise<User> => {
  const user = await getUserById(userId);
  if (!user) {
    throw new ApiError(httpStatus.NOT_FOUND, 'User not found');
  }
  await db.delete(users).where(eq(users.id, userId));
  return user;
};

/**
 * Get paginated list of users, optionally searching name/email
 */
export const queryUsers = async (search?: string, options: { limit?: number; skip?: number } = {}) => {
  const { limit = 20, skip = 0 } = options;
  let where: SQL | undefined;
  if (search) {
    const pattern = `%${search.replace(/[%_\\]/g, '\\$&')}%`;
    where = or(ilike(users.name, pattern), ilike(users.email, pattern));
  }
  const [rows, [{ count }]] = await Promise.all([
    db.select().from(users).where(where).orderBy(desc(users.createdAt)).limit(limit).offset(skip),
    db.select({ count: sql<number>`count(*)::int` }).from(users).where(where),
  ]);
  return { users: toDocs(rows), total: count, limit, skip };
};

export const getAdmins = async (): Promise<User[]> =>
  db.select().from(users).where(sql`'admin' = ANY(${users.roles})`);

/** Public JSON for a user (no password). */
export const userJson = (user: User | null) => toDoc(user);
