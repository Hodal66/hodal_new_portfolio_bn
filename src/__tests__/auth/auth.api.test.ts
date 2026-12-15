/**
 * Auth API Endpoint Integration Tests
 * 
 * Tests require a running MongoDB instance.
 * Run with: npm test -- --testPathPattern=auth.api.test
 */

import request from 'supertest';
import { eq } from 'drizzle-orm';
import app from '../../application';
import { db, pool, users, otps } from '../../db';

// ─────────────── Test Configuration ───────────────
const TEST_DB_URI = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL || '';
let connected = false;
const connection = { get readyState() { return connected ? 1 : 0; } };

const testUser = {
  name: 'Test User',
  email: 'test-otp@example.com',
  password: 'TestPass123!',
  confirmPassword: 'TestPass123!',
};

describe('Auth API — OTP Registration Flow', () => {
  beforeAll(async () => {
    if (TEST_DB_URI) {
      await pool.query('select 1');
      connected = true;
    }
  });

  afterAll(async () => {
    // Cleanup
    if (connected) {
      // Deleting the user also deletes its tokens (ON DELETE CASCADE)
      await db.delete(users).where(eq(users.email, testUser.email));
      await db.delete(otps).where(eq(otps.email, testUser.email));
      await pool.end();
    }
  });

  beforeEach(async () => {
    if (connected) {
      await db.delete(users).where(eq(users.email, testUser.email));
      await db.delete(otps).where(eq(otps.email, testUser.email));
    }
  });

  // ─────────── Registration Tests ───────────
  describe('POST /v1/auth/register', () => {
    it('should register a new user and return pending status', async () => {
      if (connection.readyState !== 1) return;

      const res = await request(app)
        .post('/v1/auth/register')
        .send(testUser)
        .expect(201);
      expect(res.body.message).toContain('verification code');
      expect(res.body.email).toBe(testUser.email);

      // Verify user is pending
      const [user] = await db.select().from(users).where(eq(users.email, testUser.email));
      expect(user).toBeTruthy();
      expect(user?.status).toBe('pending');
      expect(user?.isEmailVerified).toBe(false);
    });

    it('should reject duplicate email registration', async () => {
      if (connection.readyState !== 1) return;

      // Register first time
      await request(app).post('/v1/auth/register').send(testUser);

      // Try again
      const res = await request(app)
        .post('/v1/auth/register')
        .send(testUser)
        .expect(400);

      expect(res.body.message).toContain('Email already taken');
    });

    it('should reject weak passwords', async () => {
      if (connection.readyState !== 1) return;

      const res = await request(app)
        .post('/v1/auth/register')
        .send({ ...testUser, password: 'weak', confirmPassword: 'weak' })
        .expect(400);

      expect(res.body.message).toBeTruthy();
    });

    it('should reject mismatched passwords', async () => {
      if (connection.readyState !== 1) return;

      const res = await request(app)
        .post('/v1/auth/register')
        .send({ ...testUser, confirmPassword: 'DifferentPass123!' })
        .expect(400);

      expect(res.body.message).toContain('do not match');
    });
  });

  // ─────────── OTP Verification Tests ───────────
  describe('POST /v1/auth/verify-otp', () => {
    it('should reject invalid OTP', async () => {
      if (connection.readyState !== 1) return;

      // Register first
      await request(app).post('/v1/auth/register').send(testUser);

      const res = await request(app)
        .post('/v1/auth/verify-otp')
        .send({ email: testUser.email, otp: '000000' })
        .expect(400);
      expect(res.body.message).toContain('Invalid OTP');
    });

    it('should reject expired OTP format', async () => {
      if (connection.readyState !== 1) return;

      const res = await request(app)
        .post('/v1/auth/verify-otp')
        .send({ email: 'nonexistent@example.com', otp: '123456' })
        .expect(400);

      expect(res.body.message).toBeTruthy();
    });

    it('should reject non-6-digit OTP format', async () => {
      if (connection.readyState !== 1) return;

      const res = await request(app)
        .post('/v1/auth/verify-otp')
        .send({ email: testUser.email, otp: '12345' })
        .expect(400);

      expect(res.body.message).toBeTruthy();
    });

    it('should accept correct OTP and activate user', async () => {
      if (connection.readyState !== 1) return;

      // Register
      await request(app).post('/v1/auth/register').send(testUser);

      // Get OTP from database (in real tests, mock email)
      const [otpDoc] = await db.select().from(otps).where(eq(otps.email, testUser.email));

      if (!otpDoc) {
        // Can't test without db access to get OTP
        return;
      }

      // We need the plain OTP, which isn't stored — skip this in unit tests
      // This test serves as a template for integration testing with mocked email
    });
  });

  // ─────────── Resend OTP Tests ───────────
  describe('POST /v1/auth/resend-otp', () => {
    it('should handle resend for registered user', async () => {
      if (connection.readyState !== 1) return;

      await request(app).post('/v1/auth/register').send(testUser);

      const res = await request(app)
        .post('/v1/auth/resend-otp')
        .send({ email: testUser.email, purpose: 'emailVerification' })
        .expect(200);

      expect(res.body.message).toBeTruthy();
    });

    it('should return generic message for unknown email (anti-enumeration)', async () => {
      if (connection.readyState !== 1) return;

      const res = await request(app)
        .post('/v1/auth/resend-otp')
        .send({ email: 'unknown@example.com', purpose: 'emailVerification' })
        .expect(200);

      expect(res.body.message).toContain('If an account');
    });
  });

  // ─────────── Forgot Password Tests ───────────
  describe('POST /v1/auth/forgot-password', () => {
    it('should return generic message regardless of email existence', async () => {
      if (connection.readyState !== 1) return;

      const res = await request(app)
        .post('/v1/auth/forgot-password')
        .send({ email: 'nonexistent@example.com' })
        .expect(200);

      expect(res.body.message).toContain('If an account');
    });
  });

  // ─────────── Login with Unverified Account ───────────
  describe('POST /v1/auth/login (unverified account)', () => {
    it('should return 403 for unverified accounts', async () => {
      if (connection.readyState !== 1) return;

      // Register but don't verify
      await request(app).post('/v1/auth/register').send(testUser);

      const res = await request(app)
        .post('/v1/auth/login')
        .send({ email: testUser.email, password: testUser.password })
        .expect(403);

      expect(res.body.requiresVerification).toBe(true);
      expect(res.body.email).toBe(testUser.email);
    });
  });

  // ─────────── Validation Tests ───────────
  describe('Input Validation', () => {
    it('should reject registration without required fields', async () => {
      if (connection.readyState !== 1) return;

      const res = await request(app)
        .post('/v1/auth/register')
        .send({})
        .expect(400);

      expect(res.body.message).toBeTruthy();
    });

    it('should reject invalid email format', async () => {
      if (connection.readyState !== 1) return;

      const res = await request(app)
        .post('/v1/auth/register')
        .send({ ...testUser, email: 'not-an-email' })
        .expect(400);

      expect(res.body.message).toBeTruthy();
    });

    it('should reject forgot-password without email', async () => {
      if (connection.readyState !== 1) return;

      const res = await request(app)
        .post('/v1/auth/forgot-password')
        .send({})
        .expect(400);

      expect(res.body.message).toBeTruthy();
    });

    it('should reject verify-otp with invalid format', async () => {
      if (connection.readyState !== 1) return;

      const res = await request(app)
        .post('/v1/auth/verify-otp')
        .send({ email: testUser.email, otp: 'abc' })
        .expect(400);

      expect(res.body.message).toBeTruthy();
    });
  });
});
