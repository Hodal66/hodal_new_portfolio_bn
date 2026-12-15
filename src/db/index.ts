import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { attachDatabasePool } from '@vercel/functions';
import * as schema from './schema';
import { config } from '../config';

/**
 * One pool per function instance. With Fluid compute an instance serves many
 * requests, so connections are reused; attachDatabasePool lets Vercel close idle
 * clients before an instance is suspended.
 */
export const pool = new Pool({
  connectionString: config.database.url,
  max: config.env === 'production' ? 5 : 10,
  idleTimeoutMillis: 5_000,
  connectionTimeoutMillis: 10_000,
});

if (process.env.VERCEL) {
  attachDatabasePool(pool);
}

export const db = drizzle(pool, { schema });
export * from './schema';
