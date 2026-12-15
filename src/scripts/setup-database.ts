/**
 * Runs on every Vercel build (npm run vercel-build):
 *   1. applies the SQL migrations in /drizzle (creates or updates the tables),
 *   2. fills the projects table with the built-in list if it is empty,
 *   3. creates the admin user if ADMIN_EMAIL and ADMIN_PASSWORD are set and no
 *      user with that email exists yet (an existing admin is never changed).
 *
 * It never deletes data, so it is safe to run on every deploy. It reads only
 * DATABASE_URL / POSTGRES_URL and the ADMIN_* variables, not the app's full config,
 * so a build does not need the other secrets.
 */
import path from 'path';
import bcrypt from 'bcrypt';
import { Pool } from 'pg';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import dotenv from 'dotenv';
import * as schema from '../db/schema';
import { seedProjects } from '../db/seed-projects';

dotenv.config({ path: path.join(__dirname, '../../.env') });

const run = async () => {
  const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (!url) {
    console.warn('[db setup] DATABASE_URL is not set for this environment; skipping database setup.');
    return;
  }

  const pool = new Pool({ connectionString: url, max: 1 });
  const db = drizzle(pool, { schema });
  try {
    await migrate(db, { migrationsFolder: path.join(__dirname, '../../drizzle') });
    console.log('[db setup] Tables are up to date.');

    const [{ count }] = await db.select({ count: sql<number>`count(*)::int` }).from(schema.projects);
    if (count === 0) {
      await db.insert(schema.projects).values(seedProjects as any);
      console.log(`[db setup] Added ${seedProjects.length} starter projects.`);
    }

    const email = process.env.ADMIN_EMAIL?.toLowerCase().trim();
    const password = process.env.ADMIN_PASSWORD;
    if (email && password) {
      const inserted = await db
        .insert(schema.users)
        .values({
          name: process.env.ADMIN_NAME || 'Muheto Hodal',
          email,
          password: await bcrypt.hash(password, 12),
          roles: ['admin', 'user'],
          status: 'active',
          isEmailVerified: true,
          provider: 'local',
        })
        .onConflictDoNothing()
        .returning({ id: schema.users.id });
      if (inserted.length) console.log('[db setup] Created the admin user.');
    }
  } finally {
    await pool.end();
  }
};

run().catch((err) => {
  console.error('[db setup] Failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
