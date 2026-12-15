import { Response, NextFunction } from 'express';
import { db, activityLogs } from '../db';
import logger from '../utils/logger';

/**
 * Activity logging middleware — call AFTER auth middleware
 * Logs authenticated user actions to the activity_logs table
 */
export const logActivity = (action: string, module: string) => {
  return async (req: any, _res: Response, next: NextFunction) => {
    next(); // Process request first

    // After response, log the activity asynchronously
    if (req.user) {
      db.insert(activityLogs)
        .values({
          user: req.user.id,
          action,
          module,
          details: JSON.stringify({ params: req.params, query: req.query }),
          ipAddress: req.ip || String(req.headers['x-forwarded-for'] || ''),
          userAgent: req.headers['user-agent'],
        })
        .catch((err: Error) => logger.error('Activity log write failed', { error: err.message }));
    }
  };
};
