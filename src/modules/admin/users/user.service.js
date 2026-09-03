import { db } from "../../../config/firebase.js";

const ALLOWED_STATUSES = ["active", "suspended"];

export async function updateUserStatus(uid, status, requesterUid) {
  if (!uid) {
    const error = new Error("User UID is required.");
    error.statusCode = 400;
    error.expose = true;
    throw error;
  }

  if (uid === requesterUid) {
    const error = new Error(
      "You cannot change your own account status.",
    );
    error.statusCode = 400;
    error.expose = true;
    throw error;
  }

  if (!ALLOWED_STATUSES.includes(status)) {
    const error = new Error("Invalid user status.");
    error.statusCode = 400;
    error.expose = true;
    throw error;
  }

  const userRef = db.collection("users").doc(uid);

  const userSnapshot = await userRef.get();

  if (!userSnapshot.exists) {
    const error = new Error("User not found.");
    error.statusCode = 404;
    error.expose = true;
    throw error;
  }

  await userRef.update({
    status,
    updatedAt: new Date(),
  });

  return {
    uid,
    status,
  };
}