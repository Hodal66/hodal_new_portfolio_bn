import httpStatus from 'http-status';
import ApiError from '../utils/ApiError';
import { and, arrayContains, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import { db, conversations, messages } from '../db';
import { toDoc, toDocs, loadUsers, loadFiles } from '../db/serialize';
import { emitMessage, getIO } from '../utils/socket';
import { createNotification } from './notification.service';
import { getAdmins, getUserById } from './user.service';
import * as emailService from './email.service';
import { config } from '../config';

const PARTICIPANT_FIELDS = ['name', 'email', 'avatar', 'roles'] as const;

type ConversationRow = typeof conversations.$inferSelect;
type MessageRow = typeof messages.$inferSelect;

/** Equivalent of populating sender + attachments on messages. */
const populateMessages = async (rows: MessageRow[], { sender = true, attachments = true } = {}) => {
  const [userMap, fileMap] = await Promise.all([
    sender ? loadUsers(rows.map((m) => m.sender), [...PARTICIPANT_FIELDS]) : Promise.resolve(new Map()),
    attachments ? loadFiles(rows.flatMap((m) => m.attachments)) : Promise.resolve(new Map()),
  ]);
  return toDocs(rows).map((m) => ({
    ...m,
    sender: sender ? userMap.get(m.sender) ?? m.sender : m.sender,
    attachments: attachments ? m.attachments.map((id) => fileMap.get(id)).filter(Boolean) : m.attachments,
  }));
};

/** Equivalent of populating participants (+ lastMessage.sender) on conversations. */
const populateConversations = async (rows: ConversationRow[], withLastMessage = false) => {
  const userMap = await loadUsers(rows.flatMap((c) => c.participants), [...PARTICIPANT_FIELDS]);
  let lastMap = new Map<string, any>();
  if (withLastMessage) {
    const ids = rows.map((c) => c.lastMessage).filter((v): v is string => !!v);
    if (ids.length) {
      const last = await db.select().from(messages).where(inArray(messages.id, ids));
      const populated = await populateMessages(last, { attachments: false });
      lastMap = new Map(populated.map((m) => [m._id, m]));
    }
  }
  return toDocs(rows).map((c) => ({
    ...c,
    participants: c.participants.map((id) => userMap.get(id)).filter(Boolean),
    lastMessage: withLastMessage ? (c.lastMessage ? lastMap.get(c.lastMessage) ?? null : null) : c.lastMessage,
  }));
};

/**
 * Get or create a conversation between a user and the admin(s)
 */
export const getOrCreateConversation = async (userId: string, adminId?: string) => {
  // If no adminId provided, find the primary admin or first admin
  let targetAdminId = adminId ? String(adminId) : undefined;
  if (!targetAdminId) {
    const [admin] = await getAdmins();
    if (!admin) throw new Error('No admin user found in system!');
    targetAdminId = admin.id;
  }

  if (String(userId) === targetAdminId) {
    throw new Error('You cannot start a conversation with yourself');
  }

  // Find existing conversation between the two participants
  let [conversation] = await db
    .select()
    .from(conversations)
    .where(arrayContains(conversations.participants, [String(userId), targetAdminId]))
    .limit(1);

  if (!conversation) {
    [conversation] = await db
      .insert(conversations)
      .values({ participants: [String(userId), targetAdminId] })
      .returning();
  }

  const [populated] = await populateConversations([conversation]);
  return populated;
};

/**
 * Send a message within a conversation
 */
export const sendMessage = async (
  conversationId: string,
  senderId: string,
  content: string,
  attachmentIds?: string[]
) => {
  const [conversation] = await db.select().from(conversations).where(eq(conversations.id, String(conversationId))).limit(1);
  if (!conversation) throw new ApiError(httpStatus.NOT_FOUND, 'Conversation not found');
  if (!conversation.participants.includes(String(senderId))) {
    throw new ApiError(httpStatus.FORBIDDEN, 'You are not part of this conversation');
  }
  if (!String(content || '').trim()) throw new ApiError(httpStatus.BAD_REQUEST, 'Message content is required');

  const [message] = await db
    .insert(messages)
    .values({
      conversation: conversation.id,
      sender: String(senderId),
      content: String(content || '').trim(),
      status: 'sent',
      attachments: (attachmentIds || []).map(String),
    })
    .returning();

  // Update conversation lastMessage and timestamp
  await db.update(conversations).set({ lastMessage: message.id }).where(eq(conversations.id, conversation.id));

  // Populate sender for real-time events & emails
  const [populatedMessage] = await populateMessages([message]);

  // Notify other participants (not the sender)
  const recipientIds = conversation.participants.filter((p) => p !== String(senderId));
  const sender = await getUserById(String(senderId));

  for (const recipientId of recipientIds) {
    const recipient = await getUserById(recipientId);

    // Emit real-time message event
    emitMessage(recipientId, {
      ...populatedMessage,
      conversationId: conversation.id,
    });

    // Create persistent notification
    await createNotification(
      recipientId,
      'New Message',
      `${sender?.name || 'Someone'} sent you a message.`,
      'message',
      { conversationId: conversation.id, messageId: message.id }
    );

    // Send email notification
    if (recipient?.email) {
      const convUrl = `${config.frontendUrl}/dashboard/messages`;
      // Fire-and-forget; failures are logged by the email service
      emailService.sendMessageNotificationEmail(
        recipient.email,
        sender?.name || 'User',
        String(content).substring(0, 100) + (String(content).length > 100 ? '...' : ''),
        convUrl
      );
    }
  }

  return populatedMessage;
};

/**
 * Mark all messages in a conversation as read for a specific user
 */
export const markConversationAsRead = async (conversationId: string, userId: string) => {
  // Update all unread messages in this conversation where the sender is NOT the current user
  const updated = await db
    .update(messages)
    .set({ isRead: true, status: 'read' })
    .where(and(eq(messages.conversation, conversationId), ne(messages.sender, userId), eq(messages.isRead, false)))
    .returning({ id: messages.id });

  // Notify other participants that messages were read
  const [conversation] = await db.select().from(conversations).where(eq(conversations.id, conversationId)).limit(1);
  if (conversation) {
    const io = getIO();
    conversation.participants
      .filter((p) => p !== String(userId))
      .forEach((otherId) => {
        io.to(otherId).emit('messages-read', { conversationId, readBy: userId });
      });
  }

  return { modifiedCount: updated.length };
};

/**
 * Update message status (delivered, etc.)
 */
export const updateMessageStatus = async (messageId: string, status: 'delivered' | 'read') => {
  const [message] = await db
    .update(messages)
    .set({ status, isRead: status === 'read' })
    .where(eq(messages.id, messageId))
    .returning();

  if (!message) return null;

  // Notify sender of status update
  emitMessage(message.sender, {
    type: 'status_update',
    messageId,
    status,
  });

  const [populated] = await populateMessages([message], { attachments: false });
  return populated;
};

/**
 * Get messages in a conversation
 */
export const getConversationMessages = async (conversationId: string, limit = 50, skip = 0) => {
  const [rows, [{ total }]] = await Promise.all([
    db
      .select()
      .from(messages)
      .where(eq(messages.conversation, conversationId))
      .orderBy(desc(messages.createdAt))
      .offset(skip)
      .limit(limit),
    db.select({ total: sql<number>`count(*)::int` }).from(messages).where(eq(messages.conversation, conversationId)),
  ]);

  // Sender stays an id here, as before; attachments are populated
  const populated = await populateMessages(rows, { sender: false });
  return { messages: populated, total, limit, skip };
};

/**
 * Get all conversations for a user (Inbox view)
 */
export const getUserConversations = async (userId: string) => {
  const rows = await db
    .select()
    .from(conversations)
    .where(arrayContains(conversations.participants, [String(userId)]))
    .orderBy(desc(conversations.updatedAt));
  return populateConversations(rows, true);
};

