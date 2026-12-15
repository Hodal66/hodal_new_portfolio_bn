import { eq, gte, sql } from 'drizzle-orm';
import { db, notifications, users, projects, subscriptions } from '../db';

const count = sql<number>`count(*)::int`;

/** Counts shown on the admin dashboard. */
export const getStatsCounts = async () => {
  const startOfDay = new Date(new Date().setHours(0, 0, 0, 0));
  const [[{ totalUsers }], [{ newUsersToday }], [{ totalProjects }], [{ totalNotifications }], [{ activeSubscriptions }]] =
    await Promise.all([
      db.select({ totalUsers: count }).from(users),
      db.select({ newUsersToday: count }).from(users).where(gte(users.createdAt, startOfDay)),
      db.select({ totalProjects: count }).from(projects),
      db.select({ totalNotifications: count }).from(notifications).where(eq(notifications.isRead, false)),
      db.select({ activeSubscriptions: count }).from(subscriptions).where(eq(subscriptions.status, 'active')),
    ]);
  return { totalUsers, newUsersToday, totalProjects, totalNotifications, activeSubscriptions };
};
