import httpStatus from 'http-status';
import { Request, Response } from 'express';
import { desc, eq, sql } from 'drizzle-orm';
import { getStatsCounts } from '../services/stats.service';
import catchAsync from '../utils/catchAsync';
import { db, notifications, activityLogs } from '../db';
import { toDocs, loadUsers } from '../db/serialize';

const count = sql<number>`count(*)::int`;

export const getStats = catchAsync(async (_req: Request, res: Response) => {
  res.send(await getStatsCounts());
});

export const getNotifications = catchAsync(async (_req: Request, res: Response) => {
  const limit = 50;
  const [rows, [{ unreadCount }]] = await Promise.all([
    db.select().from(notifications).orderBy(desc(notifications.createdAt)).limit(limit),
    db.select({ unreadCount: count }).from(notifications).where(eq(notifications.isRead, false)),
  ]);
  res.send({ notifications: toDocs(rows), unreadCount });
});

export const markNotificationRead = catchAsync(async (req: Request, res: Response) => {
  await db.update(notifications).set({ isRead: true }).where(eq(notifications.id, String(req.params.id)));
  res.status(httpStatus.NO_CONTENT).send();
});

export const markAllNotificationsRead = catchAsync(async (_req: Request, res: Response) => {
  await db.update(notifications).set({ isRead: true }).where(eq(notifications.isRead, false));
  res.status(httpStatus.NO_CONTENT).send();
});

/** Activity logs with `user` populated as { _id, name, email, avatar }. */
export const listActivityLogs = async (limit: number) => {
  const rows = await db.select().from(activityLogs).orderBy(desc(activityLogs.createdAt)).limit(limit);
  const userMap = await loadUsers(rows.map((r) => r.user), ['name', 'email', 'avatar']);
  return toDocs(rows).map((r) => ({ ...r, user: userMap.get(r.user) ?? null }));
};

export const getActivityLogs = catchAsync(async (req: Request, res: Response) => {
  const limit = Math.min(Number(req.query.limit) || 30, 100);
  res.send(await listActivityLogs(limit));
});
