import {
  getNotifications,
  markNotificationRead,
  markAllNotificationsRead,
} from "./notification.service.js";
import { db } from "../../config/firebase.js";
import { openRealtimeStream } from "../realtime/realtime.service.js";

function millis(value) { return value?.toMillis?.() ?? (value?.seconds != null ? value.seconds * 1000 : null); }
function streamNotification(doc) {
  const data = doc.data();
  return { id: doc.id, ...data, createdAt: millis(data.createdAt) };
}

export async function getNotificationsController(req, res, next) {
  try {
    const { cursor, limit } = req.query;

    const result = await getNotifications(req.user.uid, {
      cursor: cursor || null,
      pageSize: limit ? Number(limit) : undefined,
    });

    res.status(200).json({
      success: true,
      data: result.notifications,
      cursor: result.cursor,
      hasMore: result.hasMore,
    });
  } catch (error) {
    next(error);
  }
}

export async function markNotificationReadController(req, res, next) {
  try {
    const result = await markNotificationRead(req.params.id, req.user.uid);

    res.status(200).json({
      success: true,
      data: result,
    });
  } catch (error) {
    next(error);
  }
}

export async function markAllNotificationsReadController(req, res, next) {
  try {
    const result = await markAllNotificationsRead(req.user.uid);

    res.status(200).json({
      success: true,
      data: result,
    });
  } catch (error) {
    next(error);
  }
}

export async function streamNotificationsController(req, res, next) {
  try {
    openRealtimeStream(req, res, (send, fail) => db.collection("notifications")
      .where("recipientId", "==", req.user.uid)
      .orderBy("createdAt", "desc")
      .limit(100)
      .onSnapshot((snapshot) => send(snapshot.docs.map(streamNotification)), () => fail()));
  } catch (error) { next(error); }
}
