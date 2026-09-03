import {
  sendMessage,
  getMessages,
} from "./message.service.js";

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
