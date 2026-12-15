import httpStatus from 'http-status';
import validator from 'validator';
import { desc, eq, sql } from 'drizzle-orm';
import ApiError from '../utils/ApiError';
import { db, contactMessages } from '../db';
import { toDoc, toDocs } from '../db/serialize';
import { getAdmins } from './user.service';
import { createNotification } from './notification.service';
import * as emailService from './email.service';
import { config } from '../config';

type ContactInput = { name?: string; email?: string; subject?: string; message?: string };

const STATUSES = ['unread', 'read', 'replied', 'archived'];

/**
 * Submit a new contact message from the website form.
 * Automatically notifies all admin users.
 */
export const submitContactMessage = async (data: ContactInput) => {
  if (!data?.name || !data?.email || !data?.message || !validator.isEmail(String(data.email))) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'Name, a valid email and a message are required');
  }
  const [message] = await db
    .insert(contactMessages)
    .values({
      name: String(data.name || '').trim(),
      email: String(data.email || '').trim().toLowerCase(),
      subject: data.subject?.trim(),
      message: String(data.message || ''),
    })
    .returning();

  // Find all admins to notify them
  const admins = await getAdmins();

  for (const admin of admins) {
    await createNotification(
      admin.id,
      'New Contact Inquiry',
      `You received a new message from ${data.name} (${data.email}).`,
      'system',
      { contactMessageId: message.id }
    );

    // Send email notification to admin
    if (admin.email) {
      // Fire-and-forget; failures are logged by the email service
      emailService.sendMessageNotificationEmail(
        admin.email,
        data.name || 'Anonymous',
        (data.message || '').substring(0, 100),
        `${config.frontendUrl}/dashboard/contact-messages`
      );
    }
  }

  return toDoc(message);
};

/**
 * Get all contact messages (with pagination)
 */
export const getContactMessages = async (limit = 20, skip = 0, status?: string) => {
  const where = status ? eq(contactMessages.status, status) : undefined;
  const [rows, [{ total }]] = await Promise.all([
    db.select().from(contactMessages).where(where).orderBy(desc(contactMessages.createdAt)).offset(skip).limit(limit),
    db.select({ total: sql<number>`count(*)::int` }).from(contactMessages).where(where),
  ]);

  return { messages: toDocs(rows), total, limit, skip };
};

/**
 * Update message status (e.g., mark as read)
 */
export const updateContactMessageStatus = async (id: string, status: string) => {
  if (!STATUSES.includes(status)) return null;
  const [row] = await db.update(contactMessages).set({ status }).where(eq(contactMessages.id, id)).returning();
  return toDoc(row);
};
