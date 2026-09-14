import {
  getConversations,
  getConversationById,
  findOrCreateConversation,
  markConversationAsRead,
} from "./conversation.service.js";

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
