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
  updateVerifiedPhone,
  deleteUserProfile,
  searchUsers,
  getMyPrivateProfile,
  getPublicProfile,
  getPublicProfileByUsername,
  checkUsernameAvailability,
} from "./user.service.js";

const CREATE_ALLOWED_FIELDS = [
  "fullname",
  "fullnameLower",
  "username",
  "email",
  "phone",
  "location",
  "profilePicture",
  "profilePictureId",
  "role",
];

export async function createUserController(
  req,
  res,
  next,
) {
  try {
    // Bootstrap is self-service only. Administrative roles are assigned by
    // trusted operational tooling, never by a client-supplied registration
    // payload.
    if (!["consumer", "farmer"].includes(req.body.role)) {
      return res.status(400).json({ success: false, message: "Registration role must be consumer or farmer." });
    }
    const body = {};

    for (const field of CREATE_ALLOWED_FIELDS) {
      if (req.body[field] !== undefined) {
        body[field] = req.body[field];
      }
    }

    const data = {
      ...body,
      uid: req.user.uid,
      role: req.body.role,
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
    const cursor = req.query.cursor || null;
    const limit = req.query.limit ? Number(req.query.limit) : undefined;

    const result = await getUsers({ cursor, limit });

    res.status(200).json({
      success: true,
      users: result.users,
      cursor: result.cursor,
      hasMore: result.hasMore,
    });
  } catch (error) {
    next(error);
  }
}

export async function getMyPrivateProfileController(req, res, next) {
  try {
    const profile = await getMyPrivateProfile(req.user.uid);
    if (!profile) return res.status(404).json({ success: false, message: "User profile not found." });
    return res.status(200).json({ success: true, data: profile });
  } catch (error) { return next(error); }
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

export async function getPublicProfileController(req, res, next) {
  try {
    const data = await getPublicProfile(req.params.uid);
    if (!data) return res.status(404).json({ success: false, message: "User profile not found." });
    return res.status(200).json({ success: true, data });
  } catch (error) { return next(error); }
}

export async function getPublicProfileByUsernameController(req, res, next) {
  try {
    const data = await getPublicProfileByUsername(req.params.username);
    if (!data) return res.status(404).json({ success: false, message: "User profile not found." });
    return res.status(200).json({ success: true, data });
  } catch (error) { return next(error); }
}

export async function checkUsernameAvailabilityController(req, res, next) {
  try {
    const result = await checkUsernameAvailability(req.params.username, req.user?.uid || null);
    return res.status(200).json({ success: true, ...result });
  } catch (error) { return next(error); }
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
    const q = typeof req.query.q === "string" ? req.query.q.trim() : "";

    if (!q || q.length < 2) {
      return res.status(400).json({
        success: false,
        message: "Query parameter 'q' must be at least 2 characters.",
      });
    }

    if (q.length > 100) {
      return res.status(400).json({
        success: false,
        message: "Query parameter 'q' must be at most 100 characters.",
      });
    }

    // Messaging keeps its existing self-exclusion. Admin-only manager assignment
    // may include the acting admin as a candidate.
    const includeSelf =
      req.query.includeSelf === "true" && req.user.role === "admin";

    const users = await searchUsers(q, req.user.uid, {
      excludeCurrentUser: !includeSelf,
    });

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

export async function updateVerifiedPhoneController(req, res, next) {
  try {
    const user = await updateVerifiedPhone(req.user.uid, req.user.phoneVerified, req.body.phone);
    return res.status(200).json({ success: true, user });
  } catch (error) { return next(error); }
}
