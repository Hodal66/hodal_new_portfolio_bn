import { and, desc, eq } from 'drizzle-orm';
import { db, users, files, notifications } from '../db';
import { toDoc, toDocs } from '../db/serialize';
import { getUserById, updateUserById, deleteUserById, setUserFields } from '../services/user.service';
import { listActivityLogs } from '../controllers/dashboard.controller';
import { getStatsCounts } from '../services/stats.service';

// Helper to assert authenticated admin context
const requireAuth = (context: any) => {
  if (!context.user) throw new Error('Authentication required');
};
const requireAdmin = (context: any) => {
  requireAuth(context);
  if (!context.user.roles?.includes('admin')) throw new Error('Admin access required');
};

const resolvers = {
  Query: {
    me: async (_: any, __: any, context: any) => {
      if (!context.user) return null;
      return toDoc(await getUserById(context.user.id));
    },
    users: async (_: any, { page = 1, limit = 10 }: any, context: any) => {
      requireAdmin(context);
      const size = Math.min(limit, 100);
      const rows = await db
        .select()
        .from(users)
        .orderBy(desc(users.createdAt))
        .offset((page - 1) * size)
        .limit(size);
      return toDocs(rows);
    },
    stats: async (_: any, __: any, context: any) => {
      requireAdmin(context);
      const counts = await getStatsCounts();
      return {
        totalUsers: counts.totalUsers,
        newUsersToday: counts.newUsersToday,
        totalProjects: counts.totalProjects,
        totalRevenue: 0, // Connect to real payment provider (e.g. Stripe) when available
        activeSubscriptions: counts.activeSubscriptions,
      };
    },
    activityLogs: async (_: any, { limit = 20 }: any, context: any) => {
      requireAdmin(context);
      return listActivityLogs(Math.min(limit, 100));
    },
    files: async (_: any, { category }: any, context: any) => {
      requireAuth(context);
      const conditions = [eq(files.isDeleted, false)];
      if (category) conditions.push(eq(files.category, category));
      // Non-admins see only their own files
      if (!context.user.roles?.includes('admin')) {
        conditions.push(eq(files.user, context.user.id));
      }
      const rows = await db.select().from(files).where(and(...conditions)).orderBy(desc(files.createdAt));
      return toDocs(rows);
    },
    userById: async (_: any, { id }: any, context: any) => {
      requireAdmin(context);
      return toDoc(await getUserById(id));
    },
  },
  Mutation: {
    updateProfile: async (_: any, { name, avatar }: any, context: any) => {
      requireAuth(context);
      return toDoc(
        await updateUserById(context.user.id, { ...(name ? { name } : {}), ...(avatar ? { avatar } : {}) })
      );
    },
    deleteUser: async (_: any, { id }: any, context: any) => {
      requireAdmin(context);
      await deleteUserById(id);
      return true;
    },
    updateUserRole: async (_: any, { id, roles }: any, context: any) => {
      requireAdmin(context);
      return toDoc(await setUserFields(id, { roles }));
    },
    broadcastNotification: async (_: any, { message }: any, context: any) => {
      requireAdmin(context);
      const all = await db.select({ id: users.id }).from(users);
      if (all.length) {
        await db.insert(notifications).values(
          all.map((u) => ({
            recipient: u.id,
            title: 'System Notification',
            message,
            type: 'broadcast',
            isRead: false,
          }))
        );
      }
      return true;
    },
  },
};

export default resolvers;
