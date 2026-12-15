/**
 * One-time copy of the old MongoDB data into the new Postgres (Neon) database.
 *
 * Usage:
 *   MONGODB_URI='mongodb+srv://...' npm run db:import-mongo -- --dry-run   # counts only, writes nothing
 *   MONGODB_URI='mongodb+srv://...' npm run db:import-mongo                # copy
 *
 * - Run `npm run db:migrate` first so the tables exist.
 * - Original ids are kept, so links between records stay intact.
 * - Safe to re-run: rows that already exist are skipped.
 * - Login sessions (tokens) and one-time codes (otps) are not copied; users just sign in again.
 * - Records that point at a user who no longer exists are skipped and counted.
 */
import { MongoClient, ObjectId } from 'mongodb';
import { getTableColumns } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import {
  db,
  pool,
  users,
  projects,
  files,
  subscriptions,
  notifications,
  activityLogs,
  contactMessages,
  conversations,
  messages,
  callLogs,
  meetings,
  meetingMessages,
  meetingParticipants,
} from '../db';

const DRY_RUN = process.argv.includes('--dry-run');
const BATCH = 200;

const str = (v: any): string | null => {
  if (v === null || v === undefined) return null;
  if (v instanceof ObjectId) return v.toHexString();
  if (typeof v === 'object' && typeof v.toHexString === 'function') return v.toHexString();
  return String(v);
};
const ids = (v: any): string[] => (Array.isArray(v) ? v.map(str).filter((x): x is string => !!x) : []);
const date = (v: any): Date | null => (v ? new Date(v) : null);
const stamps = (d: any) => ({
  createdAt: date(d.createdAt) ?? new Date(),
  updatedAt: date(d.updatedAt) ?? date(d.createdAt) ?? new Date(),
});

type Mapper = (doc: any, ctx: { userIds: Set<string> }) => Record<string, any> | null;

const steps: { collection: string; table: PgTable; map: Mapper }[] = [
  {
    collection: 'users',
    table: users,
    map: (d) => ({
      id: str(d._id),
      name: d.name ?? d.email,
      email: String(d.email).toLowerCase().trim(),
      password: d.password ?? null,
      roles: Array.isArray(d.roles) && d.roles.length ? d.roles : ['user'],
      status: d.status ?? 'active',
      isEmailVerified: !!d.isEmailVerified,
      provider: d.provider ?? 'local',
      providerId: d.providerId ?? null,
      avatar: d.avatar ?? null,
      phoneNumber: d.phoneNumber ?? null,
      ...stamps(d),
    }),
  },
  {
    collection: 'projects',
    table: projects,
    map: (d) => {
      const { _id, __v, createdAt, updatedAt, metrics, ...rest } = d;
      const known = getTableColumns(projects);
      const row: Record<string, any> = { id: str(_id), ...stamps(d) };
      for (const [k, v] of Object.entries(rest)) if (k in known) row[k] = v;
      row.metrics = metrics ?? null;
      row.images = (d.images ?? []).map((i: any) => ({
        url: i.url,
        publicId: i.publicId,
        isFeatured: !!i.isFeatured,
        caption: i.caption ?? '',
      }));
      row.architecture = (d.architecture ?? []).map(({ layer, tech }: any) => ({ layer, tech }));
      row.features = (d.features ?? []).map(({ title, description }: any) => ({ title, description }));
      row.tech = d.tech ?? [];
      row.tags = d.tags ?? [];
      row.lessons = d.lessons ?? [];
      row.links = d.links ?? {};
      row.slug = String(d.slug).toLowerCase();
      return row;
    },
  },
  {
    collection: 'files',
    table: files,
    map: (d, { userIds }) =>
      userIds.has(str(d.user)!)
        ? {
            id: str(d._id),
            user: str(d.user),
            name: d.name,
            originalName: d.originalName ?? d.name,
            url: d.url,
            publicId: d.publicId,
            size: Number(d.size) || 0,
            format: d.format ?? null,
            category: d.category ?? 'other',
            folder: d.folder ?? '/',
            isDeleted: !!d.isDeleted,
            ...stamps(d),
          }
        : null,
  },
  {
    collection: 'subscriptions',
    table: subscriptions,
    map: (d, { userIds }) =>
      userIds.has(str(d.user)!)
        ? {
            id: str(d._id),
            user: str(d.user),
            plan: d.plan ?? 'free',
            status: d.status ?? 'active',
            stripeSubscriptionId: d.stripeSubscriptionId ?? null,
            currentPeriodStart: date(d.currentPeriodStart),
            currentPeriodEnd: date(d.currentPeriodEnd),
            cancelAtPeriodEnd: !!d.cancelAtPeriodEnd,
            ...stamps(d),
          }
        : null,
  },
  {
    collection: 'notifications',
    table: notifications,
    map: (d, { userIds }) => {
      const recipient = str(d.recipient ?? d.user);
      return {
        id: str(d._id),
        recipient: recipient && userIds.has(recipient) ? recipient : null,
        title: d.title ?? 'Notification',
        message: d.message ?? '',
        isRead: !!d.isRead,
        type: d.type ?? 'system',
        metadata: d.metadata ? JSON.parse(JSON.stringify(d.metadata)) : null,
        ...stamps(d),
      };
    },
  },
  {
    collection: 'activitylogs',
    table: activityLogs,
    map: (d, { userIds }) =>
      userIds.has(str(d.user)!)
        ? {
            id: str(d._id),
            user: str(d.user),
            action: d.action,
            module: d.module,
            details: d.details ?? null,
            ipAddress: d.ipAddress ?? null,
            userAgent: d.userAgent ?? null,
            ...stamps(d),
          }
        : null,
  },
  {
    collection: 'contactmessages',
    table: contactMessages,
    map: (d) => ({
      id: str(d._id),
      name: d.name,
      email: d.email,
      subject: d.subject ?? null,
      message: d.message,
      status: d.status ?? 'unread',
      ...stamps(d),
    }),
  },
  {
    collection: 'conversations',
    table: conversations,
    map: (d) => ({
      id: str(d._id),
      participants: ids(d.participants),
      lastMessage: str(d.lastMessage),
      ...stamps(d),
    }),
  },
  {
    collection: 'messages',
    table: messages,
    map: (d, { userIds }) =>
      userIds.has(str(d.sender)!)
        ? {
            id: str(d._id),
            conversation: str(d.conversation),
            sender: str(d.sender),
            content: d.content ?? '',
            isRead: !!d.isRead,
            status: d.status ?? 'sent',
            attachments: ids(d.attachments),
            ...stamps(d),
          }
        : null,
  },
  {
    collection: 'calllogs',
    table: callLogs,
    map: (d, { userIds }) =>
      userIds.has(str(d.caller)!) && userIds.has(str(d.receiver)!)
        ? {
            id: str(d._id),
            caller: str(d.caller),
            receiver: str(d.receiver),
            duration: Number(d.duration) || 0,
            startTime: date(d.startTime) ?? new Date(),
            endTime: date(d.endTime),
            status: d.status ?? 'completed',
            type: d.type ?? 'voice',
            ...stamps(d),
          }
        : null,
  },
  {
    collection: 'meetings',
    table: meetings,
    map: (d, { userIds }) =>
      userIds.has(str(d.host)!)
        ? {
            id: str(d._id),
            title: d.title,
            description: d.description ?? null,
            participants: ids(d.participants),
            startTime: date(d.startTime),
            endTime: date(d.endTime),
            status: d.status ?? 'scheduled',
            meetingLink: d.meetingLink,
            meetingId: d.meetingId,
            roomId: d.roomId,
            host: str(d.host),
            isRecordingEnabled: !!d.isRecordingEnabled,
            maxParticipants: Number(d.maxParticipants) || 20,
            ...stamps(d),
          }
        : null,
  },
  {
    collection: 'meetingmessages',
    table: meetingMessages,
    map: (d, { userIds }) =>
      userIds.has(str(d.sender)!)
        ? {
            id: str(d._id),
            meetingId: d.meetingId,
            sender: str(d.sender),
            content: d.content ?? '',
            type: d.type ?? 'text',
            fileUrl: d.fileUrl ?? null,
            fileName: d.fileName ?? null,
            ...stamps(d),
          }
        : null,
  },
  {
    collection: 'meetingparticipants',
    table: meetingParticipants,
    map: (d, { userIds }) =>
      userIds.has(str(d.userId)!)
        ? {
            id: str(d._id),
            meetingId: d.meetingId,
            userId: str(d.userId),
            joinedAt: date(d.joinedAt) ?? new Date(),
            leftAt: date(d.leftAt),
            isActive: !!d.isActive,
            isMuted: !!d.isMuted,
            isCameraOff: !!d.isCameraOff,
            isScreenSharing: !!d.isScreenSharing,
            hasRaisedHand: !!d.hasRaisedHand,
            ...stamps(d),
          }
        : null,
  },
];

const run = async () => {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error('Set MONGODB_URI to the old MongoDB connection string');

  const mongo = new MongoClient(uri);
  await mongo.connect();
  const source = mongo.db(); // database named in the connection string
  console.log(`Reading from MongoDB database "${source.databaseName}"${DRY_RUN ? ' (dry run)' : ''}`);

  const userIds = new Set<string>();
  const summary: Record<string, { found: number; written: number; skipped: number }> = {};

  for (const step of steps) {
    const docs = await source.collection(step.collection).find({}).toArray();
    const rows = docs
      .map((d) => step.map(d, { userIds }))
      .filter((r): r is Record<string, any> => !!r);
    if (step.collection === 'users') rows.forEach((r) => userIds.add(r.id));

    let written = 0;
    if (!DRY_RUN) {
      for (let i = 0; i < rows.length; i += BATCH) {
        const inserted = await db
          .insert(step.table)
          .values(rows.slice(i, i + BATCH) as any)
          .onConflictDoNothing()
          .returning();
        written += inserted.length;
      }
    }
    summary[step.collection] = { found: docs.length, written, skipped: docs.length - rows.length };
  }

  console.table(summary);
  await mongo.close();
  await pool.end();
};

run().catch((err) => {
  console.error('Import failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
