import {
  sendMessage,
  getMessages,
  updateLiveLocation,
  endLiveLocation,
} from "./message.service.js";
import { db } from "../../config/firebase.js";
import { getConversationById } from "../conversations/conversation.service.js";
import { openRealtimeStream } from "../realtime/realtime.service.js";

function millis(value) { return value?.toMillis?.() ?? (value?.seconds != null ? value.seconds * 1000 : null); }
function streamMessage(doc) {
  const data = doc.data();
  return { id: doc.id, ...data, createdAt: millis(data.createdAt) };
}

export async function sendMessageController(req, res, next) {
  try {
    const message = await sendMessage(req.user.uid, req.body);

    res.status(201).json({
      success: true,
      data: message,
    });
  } catch (error) {
    next(error);
  }
}

export async function getMessagesController(req, res, next) {
  try {
    const { cursor, limit } = req.query;

    const result = await getMessages(
      req.params.conversationId,
      req.user.uid,
      {
        cursor: cursor || null,
        pageSize: limit ? Number(limit) : undefined,
      },
    );

    res.status(200).json({
      success: true,
      data: result.messages,
      cursor: result.cursor,
      hasMore: result.hasMore,
    });
  } catch (error) {
    next(error);
  }
}

export async function streamMessagesController(req, res, next) {
  try {
    // Authorize before attaching the Firestore Admin SDK listener; a user may
    // only open a stream for a conversation they participate in.
    await getConversationById(req.params.conversationId, req.user.uid);
    // Window the NEWEST messages, then return them ascending. Streaming the
    // oldest 100 (the previous `asc` query) meant conversations with more than
    // 100 messages never received updates for anything after message 100.
    // Consumers keep an ascending contract: `slice(-limit)` still selects the
    // most recent page and `hasMore` still reports older pages available.
    openRealtimeStream(req, res, (send, fail) => db.collection("messages")
      .where("conversationId", "==", req.params.conversationId)
      .orderBy("createdAt", "desc")
      .limit(100)
      .onSnapshot((snapshot) => send(snapshot.docs.map(streamMessage).reverse()), () => fail()));
  } catch (error) { next(error); }
}

export async function updateLiveLocationController(req, res, next) {
  try { await updateLiveLocation(req.params.messageId, req.user.uid, req.body.location); res.json({ success: true }); }
  catch (error) { next(error); }
}

export async function endLiveLocationController(req, res, next) {
  try { const data = await endLiveLocation(req.params.messageId, req.user.uid); res.json({ success: true, data }); }
  catch (error) { next(error); }
}
