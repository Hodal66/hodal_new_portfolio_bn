/**
 * Creates or updates the admin user. Safe to run more than once.
 *
 * Usage:
 *   ADMIN_EMAIL=you@example.com ADMIN_PASSWORD='a-strong-password' npm run db:seed-admin
 *
 * Credentials come from the environment and are never printed or committed.
 */
import { pool } from '../db';
import { createUser, getUserByEmail, setUserFields } from '../services/user.service';

const run = async () => {
  const email = process.env.ADMIN_EMAIL;
  const password = process.env.ADMIN_PASSWORD;
  const name = process.env.ADMIN_NAME || 'Muheto Hodal';
  if (!email || !password) {
    console.error('Set ADMIN_EMAIL and ADMIN_PASSWORD to run this script.');
    process.exit(1);
  }

  const fields = {
    name,
    password,
    roles: ['admin', 'user'],
    status: 'active',
    isEmailVerified: true,
    provider: 'local',
  };

  const existing = await getUserByEmail(email);
  if (existing) {
    await setUserFields(existing.id, fields);
    console.log(`Updated admin user ${existing.email}`);
  } else {
    const user = await createUser({ ...fields, email });
    console.log(`Created admin user ${user.email}`);
  }
  await pool.end();
};

run().catch((err) => {
  console.error('Seeding the admin failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
