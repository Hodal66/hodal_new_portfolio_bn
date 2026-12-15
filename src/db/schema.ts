/**
 * Postgres schema (Neon via the Vercel Marketplace), managed with Drizzle ORM.
 *
 * Every table keeps a 24-character hex `id` so that records copied from the old
 * MongoDB database keep their original ids, and new ids look the same.
 * JS property names match the old Mongoose field names (`user`, `sender`,
 * `participants`, ...) so the JSON the API returns keeps the same shape.
 */
import { sql } from 'drizzle-orm';
import {
  pgTable,
  text,
  boolean,
  integer,
  timestamp,
  jsonb,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { newId } from './ids';

const id = () =>
  text('id')
    .primaryKey()
    .$defaultFn(() => newId());

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
};

// ─────────────────────────────── Users ───────────────────────────────

export const users = pgTable(
  'users',
  {
    id: id(),
    name: text('name').notNull(),
    email: text('email').notNull(),
    password: text('password'),
    roles: text('roles').array().notNull().default(sql`ARRAY['user']::text[]`),
    status: text('status').$type<'pending' | 'active'>().notNull().default('pending'),
    isEmailVerified: boolean('is_email_verified').notNull().default(false),
    provider: text('provider').notNull().default('local'),
    providerId: text('provider_id'),
    avatar: text('avatar'),
    phoneNumber: text('phone_number'),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('users_email_unique').on(t.email),
    index('users_status_idx').on(t.status),
    index('users_created_at_idx').on(t.createdAt),
  ]
);

export const tokens = pgTable(
  'tokens',
  {
    id: id(),
    token: text('token').notNull(),
    user: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    type: text('type').notNull(),
    expires: timestamp('expires', { withTimezone: true }).notNull(),
    blacklisted: boolean('blacklisted').notNull().default(false),
    ...timestamps,
  },
  (t) => [index('tokens_token_idx').on(t.token), index('tokens_user_idx').on(t.user)]
);

export const otps = pgTable(
  'otps',
  {
    id: id(),
    email: text('email').notNull(),
    otpHash: text('otp_hash').notNull(),
    purpose: text('purpose').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    attempts: integer('attempts').notNull().default(0),
    used: boolean('used').notNull().default(false),
    ...timestamps,
  },
  (t) => [index('otps_lookup_idx').on(t.email, t.purpose, t.used, t.expiresAt)]
);

// ─────────────────────────────── Projects ───────────────────────────────

export type ProjectImage = { url: string; publicId: string; isFeatured: boolean; caption?: string };

export const projects = pgTable(
  'projects',
  {
    id: id(),
    slug: text('slug').notNull(),
    title: text('title').notNull(),
    subtitle: text('subtitle'),
    category: text('category'),
    year: text('year'),
    duration: text('duration'),
    status: text('status').default('live'),
    role: text('role'),
    team: text('team'),
    description: text('description').notNull(),
    overview: text('overview'),
    challenge: text('challenge'),
    solution: text('solution'),
    image: text('image'),
    gradient: text('gradient'),
    images: jsonb('images').$type<ProjectImage[]>().notNull().default([]),
    tech: text('tech').array().notNull().default(sql`ARRAY[]::text[]`),
    tags: text('tags').array().notNull().default(sql`ARRAY[]::text[]`),
    architecture: jsonb('architecture').$type<{ layer: string; tech: string }[]>().notNull().default([]),
    features: jsonb('features').$type<{ title: string; description: string }[]>().notNull().default([]),
    metrics: jsonb('metrics').$type<Record<string, { value: string; label: string }>>(),
    lessons: text('lessons').array().notNull().default(sql`ARRAY[]::text[]`),
    links: jsonb('links')
      .$type<{ github?: string; live?: string; demo?: string; docs?: string; company?: string }>()
      .notNull()
      .default({}),
    featured: boolean('featured').notNull().default(false),
    order: integer('order').notNull().default(0),
    titleFr: text('title_fr'),
    titleSw: text('title_sw'),
    titleRw: text('title_rw'),
    subtitleFr: text('subtitle_fr'),
    subtitleSw: text('subtitle_sw'),
    subtitleRw: text('subtitle_rw'),
    categoryFr: text('category_fr'),
    categorySw: text('category_sw'),
    categoryRw: text('category_rw'),
    descriptionFr: text('description_fr'),
    descriptionSw: text('description_sw'),
    descriptionRw: text('description_rw'),
    overviewFr: text('overview_fr'),
    overviewSw: text('overview_sw'),
    overviewRw: text('overview_rw'),
    challengeFr: text('challenge_fr'),
    challengeSw: text('challenge_sw'),
    challengeRw: text('challenge_rw'),
    solutionFr: text('solution_fr'),
    solutionSw: text('solution_sw'),
    solutionRw: text('solution_rw'),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('projects_slug_unique').on(t.slug),
    index('projects_featured_idx').on(t.featured),
    index('projects_category_idx').on(t.category),
    index('projects_order_idx').on(t.order),
  ]
);

// ─────────────────────────────── Dashboard ───────────────────────────────

export const notifications = pgTable(
  'notifications',
  {
    id: id(),
    // Nullable: some notifications (new sign-ups) are for the admin dashboard as a whole
    recipient: text('recipient_id').references(() => users.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    message: text('message').notNull(),
    isRead: boolean('is_read').notNull().default(false),
    type: text('type').notNull().default('system'),
    metadata: jsonb('metadata'),
    ...timestamps,
  },
  (t) => [
    index('notifications_recipient_read_idx').on(t.recipient, t.isRead),
    index('notifications_created_at_idx').on(t.createdAt),
  ]
);

export const activityLogs = pgTable(
  'activity_logs',
  {
    id: id(),
    user: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    action: text('action').notNull(),
    module: text('module').notNull(),
    details: text('details'),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    ...timestamps,
  },
  (t) => [index('activity_logs_created_at_idx').on(t.createdAt)]
);

export const subscriptions = pgTable('subscriptions', {
  id: id(),
  user: text('user_id')
    .notNull()
    .unique()
    .references(() => users.id, { onDelete: 'cascade' }),
  plan: text('plan').notNull().default('free'),
  status: text('status').notNull().default('active'),
  stripeSubscriptionId: text('stripe_subscription_id'),
  currentPeriodStart: timestamp('current_period_start', { withTimezone: true }).defaultNow(),
  currentPeriodEnd: timestamp('current_period_end', { withTimezone: true }),
  cancelAtPeriodEnd: boolean('cancel_at_period_end').notNull().default(false),
  ...timestamps,
});

export const contactMessages = pgTable(
  'contact_messages',
  {
    id: id(),
    name: text('name').notNull(),
    email: text('email').notNull(),
    subject: text('subject'),
    message: text('message').notNull(),
    status: text('status').notNull().default('unread'),
    ...timestamps,
  },
  (t) => [
    index('contact_messages_status_idx').on(t.status),
    index('contact_messages_created_at_idx').on(t.createdAt),
  ]
);

export const files = pgTable('files', {
  id: id(),
  user: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  originalName: text('original_name').notNull(),
  url: text('url').notNull(),
  publicId: text('public_id').notNull(),
  size: integer('size').notNull(),
  format: text('format'),
  category: text('category').notNull().default('other'),
  folder: text('folder').notNull().default('/'),
  isDeleted: boolean('is_deleted').notNull().default(false),
  ...timestamps,
});

// ─────────────────────────────── Messaging ───────────────────────────────

export const conversations = pgTable(
  'conversations',
  {
    id: id(),
    participants: text('participant_ids').array().notNull(),
    lastMessage: text('last_message_id'),
    ...timestamps,
  },
  (t) => [index('conversations_participants_idx').using('gin', t.participants)]
);

export const messages = pgTable(
  'messages',
  {
    id: id(),
    conversation: text('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    sender: text('sender_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    content: text('content').notNull(),
    isRead: boolean('is_read').notNull().default(false),
    status: text('status').notNull().default('sent'),
    attachments: text('attachment_ids').array().notNull().default(sql`ARRAY[]::text[]`),
    ...timestamps,
  },
  (t) => [index('messages_conversation_created_idx').on(t.conversation, t.createdAt)]
);

export const callLogs = pgTable(
  'call_logs',
  {
    id: id(),
    caller: text('caller_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    receiver: text('receiver_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    duration: integer('duration').notNull().default(0),
    startTime: timestamp('start_time', { withTimezone: true }).notNull().defaultNow(),
    endTime: timestamp('end_time', { withTimezone: true }),
    status: text('status').notNull().default('ongoing'),
    type: text('type').notNull().default('voice'),
    ...timestamps,
  },
  (t) => [index('call_logs_users_idx').on(t.caller, t.receiver, t.startTime)]
);

// ─────────────────────────────── Meetings ───────────────────────────────

export const meetings = pgTable(
  'meetings',
  {
    id: id(),
    title: text('title').notNull(),
    description: text('description'),
    participants: text('participant_ids').array().notNull().default(sql`ARRAY[]::text[]`),
    startTime: timestamp('start_time', { withTimezone: true }).notNull(),
    endTime: timestamp('end_time', { withTimezone: true }).notNull(),
    status: text('status').notNull().default('scheduled'),
    meetingLink: text('meeting_link').notNull(),
    meetingId: text('meeting_id').notNull(),
    roomId: text('room_id').notNull(),
    host: text('host_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    isRecordingEnabled: boolean('is_recording_enabled').notNull().default(false),
    maxParticipants: integer('max_participants').notNull().default(20),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('meetings_meeting_id_unique').on(t.meetingId),
    uniqueIndex('meetings_room_id_unique').on(t.roomId),
    index('meetings_participants_idx').using('gin', t.participants),
    index('meetings_status_idx').on(t.status),
  ]
);

export const meetingMessages = pgTable(
  'meeting_messages',
  {
    id: id(),
    meetingId: text('meeting_id').notNull(),
    sender: text('sender_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    content: text('content').notNull(),
    type: text('type').notNull().default('text'),
    fileUrl: text('file_url'),
    fileName: text('file_name'),
    ...timestamps,
  },
  (t) => [index('meeting_messages_meeting_created_idx').on(t.meetingId, t.createdAt)]
);

export const meetingParticipants = pgTable(
  'meeting_participants',
  {
    id: id(),
    meetingId: text('meeting_id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    joinedAt: timestamp('joined_at', { withTimezone: true }).notNull().defaultNow(),
    leftAt: timestamp('left_at', { withTimezone: true }),
    isActive: boolean('is_active').notNull().default(true),
    isMuted: boolean('is_muted').notNull().default(false),
    isCameraOff: boolean('is_camera_off').notNull().default(false),
    isScreenSharing: boolean('is_screen_sharing').notNull().default(false),
    hasRaisedHand: boolean('has_raised_hand').notNull().default(false),
    ...timestamps,
  },
  (t) => [uniqueIndex('meeting_participants_meeting_user_unique').on(t.meetingId, t.userId)]
);

export type User = typeof users.$inferSelect;
export type Project = typeof projects.$inferSelect;
export type Token = typeof tokens.$inferSelect;
