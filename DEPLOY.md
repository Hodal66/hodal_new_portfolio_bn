# Deploying the backend on Vercel (Neon Postgres)

The API runs as one Vercel Function (Express, Fluid compute) at
**https://hodalmuheto.zebracode.app**. Data lives in Neon Postgres and Upstash Redis,
both added from the Vercel Marketplace so their connection strings are injected
as environment variables.

## One-time setup

1. **Create the Vercel project** from this repository (team `hodal66s-projects`).
   Framework preset: Express (auto-detected from `src/server.ts`).
2. **Add Neon Postgres**: Project > Storage > Create Database > Neon. Connect it to all
   environments. This sets `DATABASE_URL` (and `POSTGRES_URL`).
3. **Add Upstash for Redis** the same way. This sets `REDIS_URL` / `KV_URL`.
4. **Add the other variables** from `.env.example` (JWT secrets, email, Cloudinary,
   SendGrid, `FRONTEND_URL`).
5. **Tables are created automatically.** Every deploy runs `npm run vercel-build`, which
   applies the migrations in `drizzle/`, adds the starter projects if the projects table is
   empty, and creates the admin user if `ADMIN_EMAIL` and `ADMIN_PASSWORD` are set and that
   user doesn't exist yet. It never deletes data. To run the same thing by hand:
   `vercel env pull .env && npm ci && npm run db:setup`.
6. **Copy the old data** (optional, from MongoDB):
   ```bash
   MONGODB_URI='mongodb+srv://...' npm run db:import-mongo -- --dry-run   # counts only
   MONGODB_URI='mongodb+srv://...' npm run db:import-mongo
   ```
7. **Domain**: Project > Settings > Domains > add `hodalmuheto.zebracode.app`.
   zebracode.app's DNS is at Hostinger, so add this record there:
   `CNAME  hodalmuheto  cname.vercel-dns.com`
8. **Frontend**: set `VITE_API_BASE_URL=https://hodalmuheto.zebracode.app/v1` and
   `VITE_SOCKET_URL=https://hodalmuheto.zebracode.app` on the frontend project and redeploy.

## Changing the schema

Edit `src/db/schema.ts`, then `npm run db:generate` (writes SQL to `drizzle/`), commit it.
The next deploy applies it (or run `npm run db:migrate` by hand).

## Realtime (Socket.IO)

Vercel Functions accept WebSocket connections. Clients must connect with
`transports: ['websocket']`. Events are shared between function instances through the
Redis adapter. Connections close when the function reaches `maxDuration` (300 s in
`vercel.json`); the client reconnects automatically.

## Limits to know

- Request bodies are limited to 4.5 MB on Vercel, so uploads larger than that fail.
