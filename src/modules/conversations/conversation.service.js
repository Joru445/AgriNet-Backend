import { db } from "../../config/firebase.js";

function createError(message, statusCode) {
  const error = new Error(message);
  error.statusCode = statusCode;
  if (statusCode < 500) {
    error.expose = true;
  }
  return error;
}

/**
 * Generate a deterministic ID for a one-to-one conversation.
 *
 * Sorting the UIDs guarantees that:
 *
 * getConversationId("userA", "userB")
 * and
 * getConversationId("userB", "userA")
 *
 * always produce the same ID.
 */
function getConversationId(uid1, uid2) {
  return [uid1, uid2].sort().join("_");
}

function serializeTimestamp(ts) {
  if (!ts) return null;
  if (typeof ts.toMillis === "function") return ts.toMillis();
  if (ts.seconds != null) return ts.seconds * 1000;
  return null;
}

function serializeConversation(doc) {
  const data = doc.data();
  return {
    id: doc.id,
    ...data,
    createdAt: serializeTimestamp(data.createdAt),
    lastMessageAt: serializeTimestamp(data.lastMessageAt),
  };
}

/**
 * Look up a user profile from the users or farmers collection.
 */
async function getUserProfile(uid) {
  const userDoc = await db.collection("users").doc(uid).get();
  if (userDoc.exists) {
    return { uid: userDoc.id, ...userDoc.data() };
  }

  const farmerDoc = await db.collection("farmers").doc(uid).get();
  if (farmerDoc.exists) {
    const data = farmerDoc.data();
    return {
      uid: farmerDoc.id,
      ...data,
      role: data.role || "farmer",
      verified: data.verified === true,
    };
  }

  return null;
}

function buildParticipantInfo(userData) {
  return {
    fullname: userData.fullname || "",
    username: userData.username || "",
    profilePicture: userData.profilePicture || "",
    role: userData.role || "consumer",
    verified: userData.verified === true,
  };
}

/*
 * ============================================================
 * GET CONVERSATIONS
 * ============================================================
 */

export async function getConversations(uid, { cursor = null, limit: pageSize = 50 } = {}) {
  if (!uid || typeof uid !== "string") {
    throw createError("Invalid user ID.", 400);
  }

  pageSize = Math.min(Math.max(Math.floor(pageSize), 1), 200);

  let query = db
    .collection("conversations")
    .where("participants", "array-contains", uid)
    .orderBy("lastMessageAt", "desc")
    .limit(pageSize + 1);

  if (cursor) {
    const cursorDoc = await db.collection("conversations").doc(cursor).get();
    if (cursorDoc.exists) {
      const cursorData = cursorDoc.data();
      query = query.startAfter(cursorData.lastMessageAt ?? null, cursorDoc.id);
    }
  }

  const snapshot = await query.get();

  const hasMore = snapshot.docs.length > pageSize;
  const docs = snapshot.docs.slice(0, pageSize);
  const nextCursor = hasMore ? docs[docs.length - 1].id : null;

  const conversations = docs.map(serializeConversation);

  return { conversations, cursor: nextCursor, hasMore };
}

/*
 * ============================================================
 * GET CONVERSATION BY ID
 * ============================================================
 */

export async function getConversationById(conversationId, uid) {
  if (!conversationId || typeof conversationId !== "string") {
    throw createError("Invalid conversation ID.", 400);
  }

  if (!uid || typeof uid !== "string") {
    throw createError("Invalid user ID.", 400);
  }

  const snapshot = await db
    .collection("conversations")
    .doc(conversationId)
    .get();

  if (!snapshot.exists) {
    throw createError("Conversation not found.", 404);
  }

  const conversation = snapshot.data();

  if (!conversation.participants?.includes(uid)) {
    throw createError("Conversation not found.", 404);
  }

  return serializeConversation(snapshot);
}

/*
 * ============================================================
 * FIND OR CREATE CONVERSATION
 * ============================================================
 *
 * Uses the deterministic ID strategy so duplicate conversations
 * cannot be created for the same pair of users.
 *
 * The backend retrieves authoritative participant information
 * from Firestore, preventing client-side spoofing.
 */

export async function findOrCreateConversation(uid, data) {
  if (!uid || typeof uid !== "string") {
    throw createError("Invalid user ID.", 400);
  }

  const { otherUserId, findOnly } = data;

  if (!otherUserId || typeof otherUserId !== "string") {
    throw createError("Other user ID is required.", 400);
  }

  if (otherUserId === uid) {
    throw createError("Cannot create a conversation with yourself.", 400);
  }

  const conversationId = getConversationId(uid, otherUserId);
  const conversationRef = db.collection("conversations").doc(conversationId);

  const existing = await conversationRef.get();

  if (existing.exists) {
    return serializeConversation(existing);
  }

  if (findOnly) {
    return null;
  }

  const [currentUserProfile, otherUserProfile] = await Promise.all([
    getUserProfile(uid),
    getUserProfile(otherUserId),
  ]);

  if (!currentUserProfile) {
    throw createError("Your user profile was not found.", 404);
  }

  if (!otherUserProfile) {
    throw createError("The other user was not found.", 404);
  }

  const conversationData = {
    participants: [uid, otherUserId],
    participantInfo: {
      [uid]: buildParticipantInfo(currentUserProfile),
      [otherUserId]: buildParticipantInfo(otherUserProfile),
    },
    lastMessage: "",
    lastMessageSender: "",
    lastMessageAt: null,
    unreadCount: {
      [uid]: 0,
      [otherUserId]: 0,
    },
    createdAt: new Date(),
  };

  await conversationRef.set(conversationData);

  return {
    id: conversationId,
    ...conversationData,
    createdAt: Date.now(),
    lastMessageAt: null,
  };
}

/*
 * ============================================================
 * MARK CONVERSATION AS READ
 * ============================================================
 *
 * Only updates the authenticated user's read/unread fields.
 * Verifies the user is a participant before writing.
 */

export async function markConversationAsRead(conversationId, uid) {
  if (!conversationId || typeof conversationId !== "string") {
    throw createError("Invalid conversation ID.", 400);
  }

  if (!uid || typeof uid !== "string") {
    throw createError("Invalid user ID.", 400);
  }

  const conversationRef = db
    .collection("conversations")
    .doc(conversationId);

  const snapshot = await conversationRef.get();

  if (!snapshot.exists) {
    throw createError("Conversation not found.", 404);
  }

  const conversation = snapshot.data();

  if (!conversation.participants?.includes(uid)) {
    throw createError("Conversation not found.", 404);
  }

  const currentCount = conversation.unreadCount?.[uid] ?? 0;

  if (currentCount === 0) {
    return { id: conversationId, updated: false };
  }

  await conversationRef.update({
    [`lastRead.${uid}`]: new Date(),
    [`unreadCount.${uid}`]: 0,
  });

  return { id: conversationId, updated: true };
}

export async function markEndedLocations(conversationId, uid, messageIds) {
  if (!Array.isArray(messageIds) || messageIds.length === 0 || messageIds.length > 100 ||
    messageIds.some((id) => typeof id !== "string" || id.length > 128)) {
    throw createError("Invalid live-location messages.", 400);
  }
  await getConversationById(conversationId, uid);
  const endedLocations = Object.fromEntries(messageIds.map((id) => [id, true]));
  await db.collection("conversations").doc(conversationId).update({ endedLocations, lastEndedLocationAt: new Date() });
  return { id: conversationId, endedLocations };
}
