import { and, arrayContains, asc, desc, eq, inArray, or } from 'drizzle-orm';
import { db, meetings, meetingMessages, meetingParticipants } from '../db';
import { toDoc, toDocs, loadUsers } from '../db/serialize';
import { getUserById } from './user.service';
import crypto from 'crypto';
import httpStatus from 'http-status';
import ApiError from '../utils/ApiError';
import { config } from '../config';
import * as emailService from './email.service';
import { createNotification } from './notification.service';
import logger from '../utils/logger';

/**
 * Schedule a new meeting
 */
export const scheduleMeeting = async (meetingData: any, hostId: string) => {
  const startTime = new Date(meetingData?.startTime);
  const endTime = new Date(meetingData?.endTime);
  if (!meetingData?.title || isNaN(startTime.getTime()) || isNaN(endTime.getTime())) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'Title, start time and end time are required');
  }

  const meetingId = crypto.randomUUID();
  const roomId = `room_${crypto.randomUUID().replace(/-/g, '').substring(0, 12)}`;
  const meetingLink = `${config.frontendUrl}/dashboard/meeting/${meetingId}`;

  const [row] = await db
    .insert(meetings)
    .values({
      title: String(meetingData.title || '').trim(),
      description: meetingData.description,
      participants: Array.isArray(meetingData.participants) ? meetingData.participants.map(String) : [],
      startTime,
      endTime,
      isRecordingEnabled: !!meetingData.isRecordingEnabled,
      maxParticipants: Number(meetingData.maxParticipants) || 20,
      meetingId,
      roomId,
      meetingLink,
      host: String(hostId),
    })
    .returning();
  const meeting = toDoc(row)!;

  // Notify participants
  const sender = await getUserById(String(hostId));
  for (const participantId of meeting.participants) {
    const participant = await getUserById(participantId);
    if (participant) {
      // Create notification
      await createNotification(
        participantId,
        'New Meeting Scheduled',
        `You have been invited to a meeting: ${meeting.title}`,
        'alert',
        { meetingId: meeting.id, externalId: meetingId, roomId }
      );

      // Send email
      if (participant.email) {
        const joinLink = meetingLink;
        const startTimeStr = new Date(meeting.startTime).toLocaleString();
        const subject = `Meeting Invitation: ${meeting.title}`;
        const text = `Hi,\n\nYou are invited to a meeting: ${meeting.title}\nTime: ${startTimeStr}\nJoin link: ${joinLink}`;
        const html = `
          <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;padding:24px;background:#f9fafb;border-radius:16px;border:1px solid #e5e7eb;">
            <h2 style="color:#3b82f6;text-align:center;">Meeting Invitation</h2>
            <p><strong>${sender?.name || 'Admin'}</strong> has invited you to a video meeting.</p>
            <div style="background:#fff;padding:20px;border-radius:12px;margin:24px 0;">
              <h3 style="margin:0 0 10px 0;">${meeting.title}</h3>
              <p style="margin:0;color:#6b7280;font-size:14px;">${meeting.description || 'No description'}</p>
              <hr style="margin:16px 0;border:none;border-top:1px solid #f3f4f6;" />
              <p style="margin:0;"><strong>Time:</strong> ${startTimeStr}</p>
            </div>
            <div style="text-align:center;">
              <a href="${joinLink}" style="display:inline-block;background:#3b82f6;color:#fff;padding:12px 32px;border-radius:12px;text-decoration:none;font-weight:bold;box-shadow:0 4px 12px rgba(59,130,246,0.3);">Join Meeting</a>
            </div>
          </div>
        `;
        emailService.sendEmail(participant.email, subject, text, html).catch(err => logger.error('Email failed:', err));
      }
    }
  }

  return meeting;
};

type MeetingRow = typeof meetings.$inferSelect;

/** Equivalent of `.populate('host', 'name email').populate('participants', 'name email')`. */
const populateMeetings = async (rows: MeetingRow[]) => {
  const userMap = await loadUsers(rows.flatMap((m) => [m.host, ...m.participants]), ['name', 'email']);
  return toDocs(rows).map((m) => ({
    ...m,
    host: userMap.get(m.host) ?? null,
    participants: m.participants.map((id) => userMap.get(id)).filter(Boolean),
  }));
};

const involves = (userId: string) =>
  or(eq(meetings.host, userId), arrayContains(meetings.participants, [userId]));

/**
 * Get user's meetings
 */
export const getUserMeetings = async (userId: string) => {
  const rows = await db.select().from(meetings).where(involves(userId)).orderBy(desc(meetings.startTime));
  return populateMeetings(rows);
};

/**
 * Get meeting by its meetingId (UUID)
 */
export const getMeetingByMeetingId = async (meetingId: string) => {
  const rows = await db.select().from(meetings).where(eq(meetings.meetingId, meetingId)).limit(1);
  const [meeting] = await populateMeetings(rows);
  return meeting ?? null;
};

/**
 * Update meeting status (accepts the record id or the public meetingId)
 */
export const updateMeetingStatus = async (meetingId: string, status: string) => {
  const [row] = await db
    .update(meetings)
    .set({ status })
    .where(or(eq(meetings.id, meetingId), eq(meetings.meetingId, meetingId)))
    .returning();
  return toDoc(row);
};

/**
 * Start a meeting (set status to active)
 */
export const startMeeting = async (meetingId: string, hostId: string) => {
  const [row] = await db
    .update(meetings)
    .set({ status: 'active' })
    .where(and(eq(meetings.meetingId, meetingId), eq(meetings.host, hostId)))
    .returning();
  return toDoc(row);
};

/**
 * End a meeting (set status to completed)
 */
export const endMeeting = async (meetingId: string) => {
  const [row] = await db
    .update(meetings)
    .set({ status: 'completed' })
    .where(eq(meetings.meetingId, meetingId))
    .returning();
  if (!row) return null;

  // Mark all active participants as left
  await db
    .update(meetingParticipants)
    .set({ isActive: false, leftAt: new Date() })
    .where(and(eq(meetingParticipants.meetingId, meetingId), eq(meetingParticipants.isActive, true)));

  return toDoc(row);
};

/**
 * Join meeting - create or update participant record
 */
export const joinMeeting = async (meetingId: string, userId: string) => {
  const now = new Date();
  const [row] = await db
    .insert(meetingParticipants)
    .values({ meetingId, userId, joinedAt: now, isActive: true })
    .onConflictDoUpdate({
      target: [meetingParticipants.meetingId, meetingParticipants.userId],
      set: { isActive: true, joinedAt: now, leftAt: null },
    })
    .returning();
  return toDoc(row);
};

/**
 * Leave meeting
 */
export const leaveMeeting = async (meetingId: string, userId: string) => {
  const [row] = await db
    .update(meetingParticipants)
    .set({ isActive: false, leftAt: new Date(), hasRaisedHand: false })
    .where(and(eq(meetingParticipants.meetingId, meetingId), eq(meetingParticipants.userId, userId)))
    .returning();
  return toDoc(row);
};

/**
 * Get active participants in a meeting (userId populated with name/email)
 */
export const getActiveParticipants = async (meetingId: string) => {
  const rows = await db
    .select()
    .from(meetingParticipants)
    .where(and(eq(meetingParticipants.meetingId, meetingId), eq(meetingParticipants.isActive, true)));
  const userMap = await loadUsers(rows.map((r) => r.userId), ['name', 'email']);
  return toDocs(rows).map((r) => ({ ...r, userId: userMap.get(r.userId) ?? r.userId }));
};

/**
 * Update participant state (mute, camera, screen share, raise hand)
 */
export const updateParticipantState = async (
  meetingId: string,
  userId: string,
  update: Partial<{ isMuted: boolean; isCameraOff: boolean; isScreenSharing: boolean; hasRaisedHand: boolean }>
) => {
  const [row] = await db
    .update(meetingParticipants)
    .set(update)
    .where(and(eq(meetingParticipants.meetingId, meetingId), eq(meetingParticipants.userId, userId)))
    .returning();
  return toDoc(row);
};

type MeetingMessageRow = typeof meetingMessages.$inferSelect;

const populateSenders = async (rows: MeetingMessageRow[]) => {
  const userMap = await loadUsers(rows.map((r) => r.sender), ['name', 'email']);
  return toDocs(rows).map((r) => ({ ...r, sender: userMap.get(r.sender) ?? r.sender }));
};

/**
 * Save meeting chat message
 */
export const saveMeetingMessage = async (
  meetingId: string,
  senderId: string,
  content: string,
  type: 'text' | 'file' | 'system' = 'text',
  fileUrl?: string,
  fileName?: string
) => {
  const [row] = await db
    .insert(meetingMessages)
    .values({ meetingId, sender: senderId, content, type: type || 'text', fileUrl, fileName })
    .returning();
  const [populated] = await populateSenders([row]);
  return populated;
};

/**
 * Get meeting chat messages
 */
export const getMeetingMessages = async (meetingId: string, limit = 100, skip = 0) => {
  const rows = await db
    .select()
    .from(meetingMessages)
    .where(eq(meetingMessages.meetingId, meetingId))
    .orderBy(asc(meetingMessages.createdAt))
    .offset(skip)
    .limit(limit);
  return populateSenders(rows);
};

/**
 * Check if a user is authorized to join a meeting
 */
export const isUserAuthorizedForMeeting = async (meetingId: string, userId: string): Promise<boolean> => {
  const [meeting] = await db.select().from(meetings).where(eq(meetings.meetingId, meetingId)).limit(1);
  if (!meeting) return false;
  return meeting.host === userId || meeting.participants.includes(userId);
};

/**
 * Get meeting history
 */
export const getMeetingHistory = async (userId: string, limit = 20, skip = 0) => {
  const rows = await db
    .select()
    .from(meetings)
    .where(and(involves(userId), inArray(meetings.status, ['completed', 'cancelled'])))
    .orderBy(desc(meetings.startTime))
    .offset(skip)
    .limit(limit);
  return populateMeetings(rows);
};

/**
 * Get all active meetings (admin)
 */
export const getActiveMeetings = async () => {
  const rows = await db.select().from(meetings).where(eq(meetings.status, 'active'));
  return populateMeetings(rows);
};
