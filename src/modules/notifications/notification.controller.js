import {
  getNotifications,
  markNotificationRead,
  markAllNotificationsRead,
} from "./notification.service.js";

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
