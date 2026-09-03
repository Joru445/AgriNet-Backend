import {
  createUser,
  getUsers,
  getUserProfile,
  updateUser,
  updateUserRole,
  updateUserStatus,
  updateManagedUser,
  deleteUserProfile,
  searchUsers,
} from "./user.service.js";

export async function createUserController(
  req,
  res,
  next,
) {
  try {
    /*
     * The UID must come from the authenticated Firebase
     * user rather than blindly trusting the request body.
     */
    const data = {
      ...req.body,
      uid: req.user.uid,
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
    const user = await getUserProfile(req.params.uid);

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
    const user = await updateUserStatus(
      req.params.uid,
      req.body.status,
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