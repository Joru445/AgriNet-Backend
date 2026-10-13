import {
  getConversations,
  getConversationById,
  findOrCreateConversation,
  markConversationAsRead,
  markEndedLocations,
} from "./conversation.service.js";
import { db } from "../../config/firebase.js";
import { openRealtimeStream } from "../realtime/realtime.service.js";

function millis(value) {
  return value?.toMillis?.() ?? (value?.seconds != null ? value.seconds * 1000 : null);
}

function streamConversation(doc) {
  const data = doc.data();
  return { id: doc.id, ...data, createdAt: millis(data.createdAt), lastMessageAt: millis(data.lastMessageAt) };
}

export async function getConversationsController(req, res, next) {
  try {
    const cursor = req.query.cursor || null;
    const limit = req.query.limit ? Number(req.query.limit) : undefined;

    const result = await getConversations(req.user.uid, { cursor, limit });

    res.status(200).json({
      success: true,
      data: result.conversations,
      pagination: {
        limit: result.conversations.length,
        cursor: result.cursor,
        hasMore: result.hasMore,
      },
    });
  } catch (error) {
    next(error);
  }
}

export async function getConversationByIdController(req, res, next) {
  try {
    const conversation = await getConversationById(
      req.params.id,
      req.user.uid,
    );

    res.status(200).json({
      success: true,
      data: conversation,
    });
  } catch (error) {
    next(error);
  }
}

export async function findOrCreateConversationController(req, res, next) {
  try {
    const conversation = await findOrCreateConversation(
      req.user.uid,
      req.body,
    );

    if (req.body.findOnly && !conversation) {
      return res.status(404).json({
        success: false,
        message: "Conversation not found.",
      });
    }

    res.status(200).json({
      success: true,
      data: conversation,
    });
  } catch (error) {
    next(error);
  }
}

export async function markConversationAsReadController(req, res, next) {
  try {
    const result = await markConversationAsRead(
      req.params.id,
      req.user.uid,
    );

    res.status(200).json({
      success: true,
      data: result,
    });
  } catch (error) {
    next(error);
  }
}

export async function markEndedLocationsController(req, res, next) {
  try {
    const result = await markEndedLocations(req.params.id, req.user.uid, req.body.messageIds);
    res.status(200).json({ success: true, data: result });
  } catch (error) { next(error); }
}

export async function streamConversationsController(req, res, next) {
  try {
    openRealtimeStream(req, res, (send, fail) => db.collection("conversations")
      .where("participants", "array-contains", req.user.uid)
      .orderBy("lastMessageAt", "desc")
      .onSnapshot((snapshot) => send(snapshot.docs.map(streamConversation)), () => fail()));
  } catch (error) { next(error); }
}
