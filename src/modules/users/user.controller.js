import {
  createUser,
  getUsers,
  getUserProfile,
  updateUser,
  updateMyProfile,
  syncTransactionStats,
  updateUserRole,
  updateUserStatus,
  updateManagedUser,
  updateNotificationPreferences,
  deleteUserProfile,
  searchUsers,
} from "./user.service.js";

const CREATE_ALLOWED_FIELDS = [
  "fullname",
  "fullnameLower",
  "username",
  "email",
  "phone",
  "location",
];

export async function createUserController(
  req,
  res,
  next,
) {
  try {
    const body = {};

    for (const field of CREATE_ALLOWED_FIELDS) {
      if (req.body[field] !== undefined) {
        body[field] = req.body[field];
      }
    }

    const data = {
      ...body,
      uid: req.user.uid,
      role: "consumer",
    };

    const user = await createUser(data);

    res.status(201).json({
      success: true,
      user,
    });
  } catch (error) {
    next(error);
  }
}

export async function getUsersController(
  req,
  res,
  next,
) {
  try {
    const users = await getUsers();

    res.status(200).json({
      success: true,
      users,
    });
  } catch (error) {
    next(error);
  }
}

export async function getUserProfileController(
  req,
  res,
  next,
) {
  try {
    const requesterUid = req.user?.uid || null;
    const user = await getUserProfile(req.params.uid, requesterUid);

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User profile not found.",
      });
    }

    res.status(200).json({
      success: true,
      user,
    });
  } catch (error) {
    next(error);
  }
}

export async function updateUserController(
  req,
  res,
  next,
) {
  try {
    const user = await updateUser(
      req.params.uid,
      req.body,
    );

    res.status(200).json({
      success: true,
      user,
    });
  } catch (error) {
    next(error);
  }
}

export async function updateMyProfileController(
  req,
  res,
  next,
) {
  try {
    const user = await updateMyProfile(req.user.uid, req.body);

    res.status(200).json({
      success: true,
      user,
    });
  } catch (error) {
    next(error);
  }
}

export async function syncTransactionStatsController(
  req,
  res,
  next,
) {
  try {
    const stats = await syncTransactionStats(req.user.uid);

    res.status(200).json({
      success: true,
      ...stats,
    });
  } catch (error) {
    next(error);
  }
}

export async function updateUserRoleController(
  req,
  res,
  next,
) {
  try {
    const user = await updateUserRole(
      req.params.uid,
      req.body.role,
    );

    res.status(200).json({
      success: true,
      user,
    });
  } catch (error) {
    next(error);
  }
}

export async function updateUserStatusController(
  req,
  res,
  next,
) {
  try {
    const { status, duration, durationPreset, reason } = req.body;

    const user = await updateUserStatus(
      req.params.uid,
      status,
      req.user.uid,
      { duration, durationPreset, reason },
    );

    res.status(200).json({
      success: true,
      user,
    });
  } catch (error) {
    next(error);
  }
}

export async function updateManagedUserController(
  req,
  res,
  next,
) {
  try {
    const user = await updateManagedUser(
      req.params.uid,
      req.body,
      req.user.uid,
    );

    res.status(200).json({
      success: true,
      user,
    });
  } catch (error) {
    next(error);
  }
}

export async function deleteUserProfileController(
  req,
  res,
  next,
) {
  try {
    const user = await deleteUserProfile(
      req.params.uid,
    );

    res.status(200).json({
      success: true,
      user,
    });
  } catch (error) {
    next(error);
  }
}

export async function searchUsersController(
  req,
  res,
  next,
) {
  try {
    const users = await searchUsers(
      req.query.q,
      req.user.uid,
    );

    res.status(200).json({
      success: true,
      users,
    });
  } catch (error) {
    next(error);
  }
}

export async function updateNotificationPreferencesController(
  req,
  res,
  next,
) {
  try {
    const result = await updateNotificationPreferences(
      req.user.uid,
      req.body,
    );

    res.status(200).json({
      success: true,
      ...result,
    });
  } catch (error) {
    next(error);
  }
}