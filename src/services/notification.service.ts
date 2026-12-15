import { and, desc, eq } from 'drizzle-orm';
import { db, notifications } from '../db';
import { toDoc, toDocs } from '../db/serialize';
import { emitNotification } from '../utils/socket';
import logger from '../utils/logger';

/**
 * Send a notification to a specific user (stored, then pushed in real time)
 */
export const createNotification = async (
  userId: string,
  title: string,
  message: string,
  type: 'message' | 'system' | 'alert' | 'update' = 'system',
  metadata?: any
) => {
  try {
    const [notification] = await db
      .insert(notifications)
      .values({ recipient: String(userId), title, message, type, metadata })
      .returning();

    // Real-time broadcast
    emitNotification(String(userId), {
      id: notification.id,
      title,
      message,
      type,
      metadata,
      createdAt: notification.createdAt,
    });

    return toDoc(notification);
  } catch (error) {
    logger.error('Failed to create notification', { error, userId });
    return null;
  }
};

/**
 * Get unread notifications for a user
 */
export const getUnreadNotifications = async (userId: string) => {
  const rows = await db
    .select()
    .from(notifications)
    .where(and(eq(notifications.recipient, userId), eq(notifications.isRead, false)))
    .orderBy(desc(notifications.createdAt));
  return toDocs(rows);
};

/**
 * Mark a notification as read
 */
export const markAsRead = async (notificationId: string, userId: string) => {
  const [row] = await db
    .update(notifications)
    .set({ isRead: true })
    .where(and(eq(notifications.id, notificationId), eq(notifications.recipient, userId)))
    .returning();
  return toDoc(row);
};
