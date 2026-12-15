import { desc, eq, or } from 'drizzle-orm';
import { db, callLogs } from '../db';
import { toDoc, toDocs, loadUsers } from '../db/serialize';
import { emitCall } from '../utils/socket';

/**
 * Log a new call attempt
 */
export const initiateCall = async (callerId: string, receiverId: string, type: 'voice' | 'video' = 'voice') => {
  const [call] = await db
    .insert(callLogs)
    .values({ caller: String(callerId), receiver: String(receiverId), type: type || 'voice', status: 'ongoing' })
    .returning();

  const userMap = await loadUsers([call.caller], ['name', 'avatar']);
  const populatedCall = { ...toDoc(call)!, caller: userMap.get(call.caller) ?? call.caller };

  // Real-time notification to the receiver
  emitCall(String(receiverId), {
    callId: call.id,
    caller: populatedCall.caller,
    type,
    timestamp: new Date().toISOString(),
  });

  return populatedCall;
};

/**
 * End a call and update duration
 */
export const endCall = async (callId: string, status: 'completed' | 'missed' | 'rejected') => {
  const [call] = await db.select().from(callLogs).where(eq(callLogs.id, callId)).limit(1);
  if (!call) return null;

  const endTime = new Date();
  const [updated] = await db
    .update(callLogs)
    .set({
      status,
      endTime,
      duration: Math.floor((endTime.getTime() - call.startTime.getTime()) / 1000),
    })
    .where(eq(callLogs.id, callId))
    .returning();
  return toDoc(updated);
};

/**
 * Get call history for a user
 */
export const getCallHistory = async (userId: string) => {
  const rows = await db
    .select()
    .from(callLogs)
    .where(or(eq(callLogs.caller, userId), eq(callLogs.receiver, userId)))
    .orderBy(desc(callLogs.startTime));
  const userMap = await loadUsers(
    rows.flatMap((r) => [r.caller, r.receiver]),
    ['name', 'avatar', 'phoneNumber']
  );
  return toDocs(rows).map((r) => ({
    ...r,
    caller: userMap.get(r.caller) ?? null,
    receiver: userMap.get(r.receiver) ?? null,
  }));
};
