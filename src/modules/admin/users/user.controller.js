import { updateUserStatus } from "./user.service.js";

export async function changeUserStatus(req, res, next) {
  try {
    const { uid } = req.params;
    const { status, duration, durationPreset, reason } = req.body;

    const updatedUser = await updateUserStatus(
      uid,
      status,
      req.user.uid,
      { duration, durationPreset, reason },
    );

    res.status(200).json({
      success: true,
      message: `User status updated to ${status}.`,
      user: updatedUser,
    });
  } catch (error) {
    next(error);
  }
}
