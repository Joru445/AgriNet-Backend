import { db, adminAuth } from "../../config/firebase.js";
import { createNotificationFireAndForget, getSystemNotificationId } from "../notifications/notification.service.js";

const USER_PAGE_SIZE = 100;

const ALLOWED_ROLES = ["consumer", "farmer", "admin"];
const ALLOWED_STATUSES = ["active", "suspended"];

const PROFILE_FIELDS = [
  "fullname",
  "fullnameLower",
  "username",
  "phone",
  "bio",
  "location",
  "profilePicture",
  "profilePictureId",
  "profileVisibility",
];

const FARMER_PROFILE_FIELDS = [
  "username",
  "fullname",
  "fullnameLower",
  "phone",
  "location",
  "profilePicture",
  "profilePictureId",
  "storeName",
  "description",
];

const ALLOWED_PREFERENCE_FIELDS = ["messages", "transactions"];
const USERNAME_INDEX = "usernames";
const USERNAME_PATTERN = /^[a-z0-9][a-z0-9._]{2,29}$/;
const RESERVED_USERNAMES = new Set([
  "admin", "farmer", "manage", "marketplace", "nearby", "messages",
  "transactions", "settings", "notifications", "favorites", "groups",
  "product", "profile", "me", "login", "register", "landing", "suspended",
  "verify-account", "forgot-password", "passkey-test", "users", "api",
  "assets", "index", "privacy", "terms",
]);

function createError(message, statusCode) {
  const error = new Error(message);
  error.statusCode = statusCode;
  if (statusCode < 500) {
    error.expose = true;
  }
  return error;
}

function removeUndefined(data) {
  return Object.fromEntries(
    Object.entries(data).filter(([, value]) => value !== undefined),
  );
}

function normalizeUsername(value) {
  return String(value || "").trim().toLowerCase();
}

function assertValidUsername(value) {
  const username = normalizeUsername(value);
  if (!USERNAME_PATTERN.test(username)) {
    throw createError("Username must be 3-30 characters and use lowercase letters, numbers, dots, or underscores.", 400);
  }
  if (RESERVED_USERNAMES.has(username)) {
    throw createError("This username is reserved.", 400);
  }
  return username;
}

function usernameRef(username) {
  return db.collection(USERNAME_INDEX).doc(username);
}

export async function checkUsernameAvailability(value, currentUid = null) {
  const username = normalizeUsername(value);
  if (!USERNAME_PATTERN.test(username)) {
    return { available: false, username, reason: "invalid" };
  }
  if (RESERVED_USERNAMES.has(username)) {
    return { available: false, username, reason: "reserved" };
  }
  const indexed = await usernameRef(username).get();
  if (indexed.exists) {
    return { available: indexed.data()?.uid === currentUid, username, reason: indexed.data()?.uid === currentUid ? null : "taken" };
  }
  return { available: true, username, reason: null };
}

async function commitProfileUpdates(uid, userUpdates, farmerUpdates = null) {
  const userRef = db.collection("users").doc(uid);
  const username = userUpdates.username !== undefined
    ? assertValidUsername(userUpdates.username)
    : null;
  if (!username) {
    await userRef.update({ ...removeUndefined(userUpdates), updatedAt: new Date() });
    if (farmerUpdates) {
      const farmerRef = db.collection("farmers").doc(uid);
      if ((await farmerRef.get()).exists) {
        await farmerRef.update({ ...removeUndefined(farmerUpdates), updatedAt: new Date() });
      }
    }
    return;
  }

  userUpdates.username = username;
  userUpdates.usernameLower = username;
  if (farmerUpdates) {
    farmerUpdates.username = username;
    farmerUpdates.usernameLower = username;
  }

  await db.runTransaction(async (transaction) => {
    const currentSnapshot = await transaction.get(userRef);
    if (!currentSnapshot.exists) throw createError("User profile not found.", 404);
    const current = currentSnapshot.data();
    const previousUsername = normalizeUsername(current.username);
    const farmerRef = farmerUpdates ? db.collection("farmers").doc(uid) : null;
    const [claimed, previousClaim, farmerSnapshot] = await Promise.all([
      transaction.get(usernameRef(username)),
      previousUsername && previousUsername !== username
        ? transaction.get(usernameRef(previousUsername))
        : Promise.resolve(null),
      farmerRef ? transaction.get(farmerRef) : Promise.resolve(null),
    ]);
    if (claimed.exists && claimed.data().uid !== uid) throw createError("Username is already in use.", 409);

    transaction.update(userRef, { ...removeUndefined(userUpdates), updatedAt: new Date() });
    transaction.set(usernameRef(username), { uid, username, createdAt: claimed.data()?.createdAt || new Date(), updatedAt: new Date() });
    if (previousUsername && previousUsername !== username && previousClaim?.exists && previousClaim.data().uid === uid) {
      transaction.delete(usernameRef(previousUsername));
    }
    if (farmerRef && farmerSnapshot?.exists) {
      transaction.update(farmerRef, { ...removeUndefined(farmerUpdates), updatedAt: new Date() });
    }
  });
}

const PRIVATE_FIELDS = ["email", "phone", "location"];
const DEFAULT_VISIBILITY = "private";
// Moderation/trust fields must never leave the API boundary for any account
// other than the profile owner, regardless of profileVisibility settings.
const SENSITIVE_FIELDS = ["status", "suspension", "notificationPreferences"];

function applyVisibility(data, requesterUid) {
  if (requesterUid && requesterUid === data.uid) return data;
  const vis = data.profileVisibility || {};
  const result = { ...data };
  for (const field of PRIVATE_FIELDS) {
    const visibility = field === "location"
      ? (vis.location || vis.address || DEFAULT_VISIBILITY)
      : (vis[field] || DEFAULT_VISIBILITY);
    if (visibility === "private") {
      delete result[field];
    }
  }
  for (const field of SENSITIVE_FIELDS) {
    delete result[field];
  }
  return result;
}

/*
 * ============================================================
 * CREATE USER
 * ============================================================
 */

export async function createUser(data) {
  if (!data?.uid) {
    throw createError("User UID is required.", 400);
  }

  if (!ALLOWED_ROLES.includes(data.role)) {
    throw createError("Invalid user role.", 400);
  }

  // Server-side validation so client checks are not the only boundary.
  const fullname = typeof data.fullname === "string" ? data.fullname.trim() : "";
  if (!fullname) {
    throw createError("Full name is required.", 400);
  }

  const email = typeof data.email === "string" ? data.email.trim() : "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw createError("A valid email address is required.", 400);
  }

  const phone = typeof data.phone === "string" ? data.phone.trim() : "";
  if (!/^\+639\d{9}$/.test(phone)) {
    throw createError("A valid Philippine phone number is required.", 400);
  }

  if (data.role === "farmer") {
    const loc = data.location;
    if (
      !loc ||
      typeof loc.lat !== "number" ||
      typeof loc.lng !== "number" ||
      !Number.isFinite(loc.lat) ||
      !Number.isFinite(loc.lng) ||
      loc.lat < -90 ||
      loc.lat > 90 ||
      loc.lng < -180 ||
      loc.lng > 180
    ) {
      throw createError("Farmer location information is required.", 400);
    }
  }

  const userRef = db.collection("users").doc(data.uid);
  const username = assertValidUsername(data.username);

  const userData = {
    uid: data.uid,

    fullname,
    fullnameLower: fullname.toLowerCase(),
    username,
    usernameLower: username,
    email,
    role: data.role,

    profilePicture: data.profilePicture || "",
    profilePictureId: data.profilePictureId || "",

    phone,
    bio: "",

    location: data.location || null,

    notificationPreferences: {
      messages: true,
      transactions: true,
    },

    status: "active",

    createdAt: new Date(),
    updatedAt: new Date(),
  };

  await db.runTransaction(async (transaction) => {
    const [existingUser, existingUsername] = await Promise.all([
      transaction.get(userRef),
      transaction.get(usernameRef(username)),
    ]);
    if (existingUser.exists) return;
    if (existingUsername.exists && existingUsername.data().uid !== data.uid) {
      throw createError("Username is already in use.", 409);
    }
    transaction.set(userRef, userData);
    transaction.set(usernameRef(username), { uid: data.uid, username, createdAt: new Date(), updatedAt: new Date() });
    if (userData.role === "farmer") {
      transaction.set(db.collection("farmers").doc(data.uid), {
      uid: data.uid, fullname: userData.fullname, fullnameLower: userData.fullnameLower,
      username: userData.username, usernameLower: userData.usernameLower, email: userData.email,
      profilePicture: userData.profilePicture, profilePictureId: userData.profilePictureId,
      description: "", location: userData.location, rating: 0, reviewCount: 0,
      verified: false, verificationStatus: "not_applied", createdAt: new Date(), updatedAt: new Date(),
    });
    }
  });

  const created = await userRef.get();
  if (created.exists) return { uid: data.uid, ...created.data() };

  return {
    uid: data.uid,
    ...userData,
  };
}

export async function updateVerifiedPhone(uid, phoneVerified, phone) {
  if (!phoneVerified) throw createError("Link and verify a phone number first.", 403);
  if (!phone || typeof phone !== "string") throw createError("Verified phone number is required.", 400);
  const ref = db.collection("users").doc(uid);
  if (!(await ref.get()).exists) throw createError("User profile not found.", 404);
  await ref.update({ phone, updatedAt: new Date() });
  return getUserProfile(uid, uid);
}

export async function getMyPrivateProfile(uid) {
  const userDoc = await db.collection("users").doc(uid).get();
  if (!userDoc.exists) return null;
  const user = { uid: userDoc.id, ...userDoc.data() };
  let farmer = null;
  if (user.role === "farmer") {
    const farmerDoc = await db.collection("farmers").doc(uid).get();
    farmer = farmerDoc.exists ? { uid: farmerDoc.id, ...farmerDoc.data() } : null;
  }
  return { user, farmer };
}

/*
 * ============================================================
 * GET USERS
 * ============================================================
 */

export async function getUsers({ cursor = null, limit: pageSize = USER_PAGE_SIZE } = {}) {
  pageSize = Math.min(Math.max(Math.floor(pageSize), 1), USER_PAGE_SIZE);

  let query = db
    .collection("users")
    .orderBy("createdAt", "desc")
    .limit(pageSize + 1);

  if (cursor) {
    const cursorDoc = await db.collection("users").doc(cursor).get();
    if (cursorDoc.exists) {
      query = query.startAfter(cursorDoc);
    }
  }

  const snapshot = await query.get();

  const hasMore = snapshot.docs.length > pageSize;
  const docs = snapshot.docs.slice(0, pageSize);
  const nextCursor = hasMore ? docs[docs.length - 1].id : null;

  const users = docs.map((userDoc) => ({
    uid: userDoc.id,
    ...userDoc.data(),
  }));

  return { users, cursor: nextCursor, hasMore };
}

/*
 * ============================================================
 * GET USER PROFILE
 * ============================================================
 */

export async function getUserProfile(uid, requesterUid) {
  if (!uid || typeof uid !== "string") {
    throw createError("Invalid user UID.", 400);
  }

  const userSnapshot = await db
    .collection("users")
    .doc(uid)
    .get();

  /*
   * Preserve your existing fallback:
   * if users/{uid} doesn't exist, check farmers/{uid}.
   */

  if (!userSnapshot.exists) {
    const farmerSnapshot = await db
      .collection("farmers")
      .doc(uid)
      .get();

    if (!farmerSnapshot.exists) {
      return null;
    }

    const farmerData = farmerSnapshot.data();

    return applyVisibility({
      uid: farmerSnapshot.id,
      ...farmerData,
      role: farmerData.role || "farmer",
      verified: farmerData.verified === true,
    }, requesterUid);
  }

  const data = userSnapshot.data();

  let profilePicture = data.profilePicture || "";
  let profilePictureId = data.profilePictureId || "";
  // users/{uid}.role is authoritative. A stale farmers/{uid} record may
  // enrich a farmer profile, but must never turn a consumer/admin into one.
  let verified = data.role === "farmer" && data.verified === true;

  /*
   * Preserve existing farmer enrichment.
   */

  if (data.role === "farmer" || !profilePicture) {
    try {
      const farmerSnapshot = await db
        .collection("farmers")
        .doc(uid)
        .get();

      if (farmerSnapshot.exists) {
        const farmerData = farmerSnapshot.data();

        if (data.role === "farmer" && farmerData.verified === true) {
          verified = true;
        }

        if (!profilePicture && farmerData.profilePicture) {
          profilePicture = farmerData.profilePicture;
        }

        if (
          !profilePictureId &&
          farmerData.profilePictureId
        ) {
          profilePictureId = farmerData.profilePictureId;
        }
      }
    } catch (error) {
      console.error(
        `Failed to enrich farmer profile ${uid}:`,
        error,
      );
    }
  }

  return applyVisibility({
    uid: userSnapshot.id,
    ...data,
    profilePicture,
    profilePictureId,
    verified,
  }, requesterUid);
}

async function getTransactionStatistics(uid) {
  // Aggregate queries avoid transferring every inquiry on each profile view.
  // An inquiry has distinct consumer/farmer participants, so these two sides
  // are disjoint under the transaction model.
  const count = async (field, status) => {
    let query = db.collection("inquiries").where(field, "==", uid);
    if (status) query = query.where("status", "==", status);
    const snapshot = await query.count().get();
    return Number(snapshot.data().count || 0);
  };
  const [consumerTotal, farmerTotal, consumerCompleted, farmerCompleted, consumerResolved, farmerResolved, consumerCancelled, farmerCancelled] = await Promise.all([
    count("consumerId"), count("farmerId"),
    count("consumerId", "completed"), count("farmerId", "completed"),
    count("consumerId", "resolved"), count("farmerId", "resolved"),
    count("consumerId", "cancelled"), count("farmerId", "cancelled"),
  ]);
  const total = consumerTotal + farmerTotal;
  const completed = consumerCompleted + farmerCompleted + consumerResolved + farmerResolved;
  const cancelled = consumerCancelled + farmerCancelled;
  const finalized = completed + cancelled;
  return {
    total,
    completed,
    cancelled,
    active: Math.max(0, total - finalized),
    successRate: finalized > 0 ? Math.round((completed / finalized) * 100) : null,
  };
}

async function getFarmerProfileStatistics(uid, role) {
  if (role !== "farmer") return { activeProducts: null, averageRating: null, reviewCount: 0 };
  const [farmerSnapshot, countSnapshot] = await Promise.all([
    db.collection("farmers").doc(uid).get(),
    db.collection("products").where("farmerId", "==", uid).where("available", "==", true).count().get(),
  ]);
  const farmer = farmerSnapshot.exists ? farmerSnapshot.data() : {};
  return {
    activeProducts: Number(countSnapshot.data().count || 0),
    averageRating: Number(farmer.rating || 0) || null,
    reviewCount: Number(farmer.reviewCount || 0),
  };
}

export async function getPublicProfile(uid) {
  // Pass no requester UID so this endpoint is always the same public-safe
  // projection, including when the profile owner uses "View as Others".
  const profile = await getUserProfile(uid, null);
  if (!profile) return null;
  const [transactions, farmer] = await Promise.all([
    getTransactionStatistics(uid),
    getFarmerProfileStatistics(uid, profile.role),
  ]);
  return {
    profile,
    stats: { transactions, reputation: { averageRating: farmer.averageRating, reviewCount: farmer.reviewCount }, farmer: { activeProducts: farmer.activeProducts } },
  };
}

export async function getPublicProfileByUsername(value) {
  const username = normalizeUsername(value);

  if (!USERNAME_PATTERN.test(username)) {
    return null;
  }

  // 1. Canonical username reservation
  const indexed = await usernameRef(username).get();

  if (indexed.exists) {
    const uid = indexed.data()?.uid;

    if (!uid) return null;

    return getPublicProfile(uid);
  }

  // 2. Existing normalized user records
  const normalized = await db
    .collection("users")
    .where("usernameLower", "==", username)
    .limit(2)
    .get();

  if (normalized.size > 1) {
    throw createError("Conflicting username records.", 409);
  }

  if (normalized.size === 1) {
    return getPublicProfile(normalized.docs[0].id);
  }

  // 3. Legacy registration records
  const legacy = await db
    .collection("users")
    .where("username", "==", username)
    .limit(2)
    .get();

  if (legacy.size > 1) {
    throw createError("Conflicting username records.", 409);
  }

  if (legacy.size === 1) {
    return getPublicProfile(legacy.docs[0].id);
  }

  return null;
}

/*
 * ============================================================
 * UPDATE USER PROFILE
 * ============================================================
 */

export async function updateUser(uid, data) {
  if (!uid) {
    throw createError("User UID is required.", 400);
  }

  const updates = {};

  for (const field of PROFILE_FIELDS) {
    if (data[field] !== undefined) {
      updates[field] = data[field];
    }
  }
  if (typeof updates.fullname === "string") {
    updates.fullnameLower = updates.fullname.trim().toLowerCase();
  }
  if (typeof updates.username === "string") {
    updates.username = assertValidUsername(updates.username);
    updates.usernameLower = updates.username;
  }

  if (Object.keys(updates).length === 0) {
    throw createError("No valid user fields to update.", 400);
  }

  const userRef = db.collection("users").doc(uid);

  const snapshot = await userRef.get();

  if (!snapshot.exists) {
    throw createError("User profile not found.", 404);
  }
  if (updates.phone !== undefined && updates.phone !== snapshot.data().phone) {
    throw createError("Phone changes require a dedicated Firebase phone re-verification flow.", 403);
  }

  await commitProfileUpdates(uid, updates);

  return getUserProfile(uid);
}

/*
 * ============================================================
 * UPDATE MY PROFILE (user + farmer fields in one call)
 * ============================================================
 *
 * Identity comes from the verified token. The server decides which
 * collections are updated based on the authoritative role field;
 * protected fields (role, status, uid, rating, reviewCount, ...) are
 * never accepted from the client.
 */

export async function updateMyProfile(uid, data = {}) {
  const userUpdates = {};

  for (const field of PROFILE_FIELDS) {
    if (data[field] !== undefined) {
      userUpdates[field] = data[field];
    }
  }

  const userRef = db.collection("users").doc(uid);

  const snapshot = await userRef.get();

  if (!snapshot.exists) {
    throw createError("User profile not found.", 404);
  }

  const userData = snapshot.data();
  if (data.phone !== undefined && data.phone !== userData.phone) {
    throw createError("Phone changes require a dedicated Firebase phone re-verification flow.", 403);
  }
  const isFarmer = userData.role === "farmer";

  const farmerUpdates = {};

  if (isFarmer) {
    for (const field of FARMER_PROFILE_FIELDS) {
      if (data[field] !== undefined) {
        farmerUpdates[field] = data[field];
      }
    }
  }

  if (
    Object.keys(userUpdates).length === 0 &&
    Object.keys(farmerUpdates).length === 0
  ) {
    throw createError("No valid profile fields to update.", 400);
  }

  if (typeof userUpdates.username === "string") {
    userUpdates.username = assertValidUsername(userUpdates.username);
    userUpdates.usernameLower = userUpdates.username;
  }

  await commitProfileUpdates(
    uid,
    userUpdates,
    Object.keys(farmerUpdates).length > 0 ? farmerUpdates : null,
  );

  return getUserProfile(uid);
}

/*
 * ============================================================
 * SYNC CONSUMER TRANSACTION STATS
 * ============================================================
 *
 * Derives completedDeals / totalDeals / cancelledDeals from the user's
 * inquiries collection server-side and persists them only when changed.
 * Replaces the client-side read-and-write fan-out.
 */

export async function syncTransactionStats(uid) {
  const snapshot = await db
    .collection("inquiries")
    .where("consumerId", "==", uid)
    .limit(1000)
    .get();

  let total = 0;
  let completed = 0;
  let cancelled = 0;

  snapshot.forEach((doc) => {
    total += 1;

    const status = doc.data().status;

    if (status === "completed" || status === "resolved") {
      completed += 1;
    } else if (status === "cancelled") {
      cancelled += 1;
    }
  });

  const userRef = db.collection("users").doc(uid);

  const userSnapshot = await userRef.get();

  if (!userSnapshot.exists) {
    throw createError("User profile not found.", 404);
  }

  const current = userSnapshot.data();

  if (
    current.completedDeals !== completed ||
    current.totalDeals !== total ||
    current.cancelledDeals !== cancelled
  ) {
    await userRef.update({
      completedDeals: completed,
      totalDeals: total,
      cancelledDeals: cancelled,
      updatedAt: new Date(),
    });
  }

  return {
    completedDeals: completed,
    totalDeals: total,
    cancelledDeals: cancelled,
  };
}

/*
 * ============================================================
 * ADMIN: UPDATE USER ROLE
 * ============================================================
 */

export async function updateUserRole(uid, role) {
  if (!uid) {
    throw createError("User UID is required.", 400);
  }

  if (!ALLOWED_ROLES.includes(role)) {
    throw createError("Invalid user role.", 400);
  }

  const userRef = db.collection("users").doc(uid);

  const snapshot = await userRef.get();

  if (!snapshot.exists) {
    throw createError("User profile not found.", 404);
  }

  await userRef.update({
    role,
    updatedAt: new Date(),
  });

  return {
    uid,
    role,
  };
}

/*
 * ============================================================
 * ADMIN: UPDATE USER STATUS
 * ============================================================
 */

export async function updateUserStatus(
  uid,
  status,
  requesterUid,
  options = {},
) {
  if (!uid) {
    throw createError("User UID is required.", 400);
  }

  if (uid === requesterUid) {
    throw createError(
      "You cannot change your own account status.",
      400,
    );
  }

  if (!ALLOWED_STATUSES.includes(status)) {
    throw createError("Invalid user status.", 400);
  }

  const userRef = db.collection("users").doc(uid);

  const snapshot = await userRef.get();

  if (!snapshot.exists) {
    throw createError("User profile not found.", 404);
  }

  const userData = snapshot.data();
  const now = new Date();

  const updates = {
    status,
    updatedAt: now,
  };

  if (status === "suspended") {
    const { duration, reason, durationPreset } = options;

    if (!reason || typeof reason !== "string" || reason.trim().length === 0) {
      throw createError("Suspension reason is required.", 400);
    }

    const trimmedReason = reason.trim();
    if (trimmedReason.length > 500) {
      throw createError("Suspension reason must be 500 characters or less.", 400);
    }

    // Suspension duration presets in milliseconds
    const DURATION_PRESETS = {
      "1d": 1 * 24 * 60 * 60 * 1000,
      "3d": 3 * 24 * 60 * 60 * 1000,
      "7d": 7 * 24 * 60 * 60 * 1000,
      "14d": 14 * 24 * 60 * 60 * 1000,
      "30d": 30 * 24 * 60 * 60 * 1000,
      "permanent": null,
    };

    let expiresAt = null;

    if (durationPreset === "permanent" || duration === null) {
      expiresAt = null;
    } else if (durationPreset && DURATION_PRESETS[durationPreset] !== undefined) {
      const durationMs = DURATION_PRESETS[durationPreset];
      if (durationMs !== null) {
        expiresAt = new Date(now.getTime() + durationMs);
      }
    } else if (typeof duration === "number" && duration > 0) {
      const maxDuration = 400 * 24 * 60 * 60 * 1000;
      const clampedDuration = Math.min(duration, maxDuration);
      expiresAt = new Date(now.getTime() + clampedDuration);
    } else {
      throw createError("Invalid suspension duration.", 400);
    }

    updates.suspension = {
      startedAt: now,
      expiresAt,
      reason: trimmedReason,
      suspendedBy: requesterUid,
    };

    // Add to suspension history
    const historyEntry = {
      action: "suspended",
      startedAt: now,
      expiresAt,
      reason: trimmedReason,
      performedBy: requesterUid,
      timestamp: now,
    };

    const currentHistory = userData.suspensionHistory || [];
    updates.suspensionHistory = [...currentHistory, historyEntry].slice(-20);

    // Notify the user
    const userName = userData.fullname || "User";
    const durationText = expiresAt
      ? `until ${expiresAt.toLocaleDateString()}`
      : "permanently";
    createNotificationFireAndForget({
      notificationId: getSystemNotificationId(uid, "suspended"),
      recipientId: uid,
      actorId: requesterUid,
      type: "system",
      title: "Account Suspended",
      body: `Hello ${userName}, your account has been suspended ${durationText}. Reason: ${trimmedReason}`,
      entityType: "user",
      entityId: uid,
      data: { action: "suspended", reason: trimmedReason },
    });
  } else if (status === "active") {
    // Lifting suspension
    const currentSuspension = userData.suspension;
    if (currentSuspension) {
      updates.suspension = null;

      const historyEntry = {
        action: "lifted",
        liftedAt: now,
        liftedBy: requesterUid,
        timestamp: now,
      };

      const currentHistory = userData.suspensionHistory || [];
      updates.suspensionHistory = [...currentHistory, historyEntry].slice(-20);

      // Notify the user
      const userName = userData.fullname || "User";
      createNotificationFireAndForget({
        notificationId: getSystemNotificationId(uid, "lifted"),
        recipientId: uid,
        actorId: requesterUid,
        type: "system",
        title: "Suspension Lifted",
        body: `Hello ${userName}, your account suspension has been lifted. Your account is now active.`,
        entityType: "user",
        entityId: uid,
        data: { action: "lifted" },
      });
    }
  }

  await userRef.update(updates);

  return {
    uid,
    status,
    suspension: updates.suspension || null,
  };
}

/*
 * ============================================================
 * ADMIN: UPDATE MANAGED USER
 * ============================================================
 */

export async function updateManagedUser(
  uid,
  data,
  requesterUid,
) {
  if (!uid) {
    throw createError("User UID is required.", 400);
  }

  if (uid === requesterUid) {
    throw createError(
      "You cannot modify your own managed account fields.",
      400,
    );
  }

  const updates = {};

  if (data.role !== undefined) {
    if (!ALLOWED_ROLES.includes(data.role)) {
      throw createError("Invalid user role.", 400);
    }

    updates.role = data.role;
  }

  if (data.status !== undefined) {
    if (!ALLOWED_STATUSES.includes(data.status)) {
      throw createError("Invalid user status.", 400);
    }

    updates.status = data.status;
  }

  if (Object.keys(updates).length === 0) {
    throw createError(
      "No valid user fields to update.",
      400,
    );
  }

  const userRef = db.collection("users").doc(uid);

  const snapshot = await userRef.get();

  if (!snapshot.exists) {
    throw createError("User profile not found.", 404);
  }

  await userRef.update({
    ...updates,
    updatedAt: new Date(),
  });

  return {
    uid,
    ...updates,
  };
}

/*
 * ============================================================
 * UPDATE NOTIFICATION PREFERENCES
 * ============================================================
 */

export async function updateNotificationPreferences(uid, preferences) {
  if (!uid) {
    throw createError("User UID is required.", 400);
  }

  if (!preferences || typeof preferences !== "object") {
    throw createError("Preferences object is required.", 400);
  }

  const userRef = db.collection("users").doc(uid);

  const snapshot = await userRef.get();

  if (!snapshot.exists) {
    throw createError("User profile not found.", 404);
  }

  const updates = {};

  for (const field of ALLOWED_PREFERENCE_FIELDS) {
    if (field in preferences) {
      if (typeof preferences[field] !== "boolean") {
        throw createError(
          `Preference "${field}" must be a boolean.`,
          400,
        );
      }
      updates[field] = preferences[field];
    }
  }

  if (Object.keys(updates).length === 0) {
    throw createError("No valid preference fields to update.", 400);
  }

  await userRef.update({
    "notificationPreferences": Object.assign(
      {},
      snapshot.data().notificationPreferences || {},
      updates,
    ),
    updatedAt: new Date(),
  });

  const updated = await userRef.get();

  return {
    notificationPreferences: updated.data().notificationPreferences || {},
  };
}

/*
 * ============================================================
 * DELETE ACCOUNT — privacy-safe soft deletion of transaction identities
 * ============================================================
 */
export async function deleteUserProfile(uid) {
  if (!uid) throw createError("User UID is required.", 400);
  const userRef = db.collection("users").doc(uid);
  const snapshot = await userRef.get();
  if (!snapshot.exists) throw createError("User profile not found.", 404);

  // Preserve transaction history for dispute resolution. Do not remove a
  // seller with active trades because counterparties need to finish them.
  for (const field of ["farmerId", "consumerId"]) {
    const open = await db.collection("inquiries").where(field, "==", uid)
      .where("status", "in", ["accepted", "reserved", "ongoing", "awaiting_proof", "proof_submitted"])
      .limit(1).get();
    if (!open.empty) {
      throw createError("Complete or cancel active transactions before deleting your account.", 409);
    }
  }

  const auditFields = {
    status: "deleted",
    fullname: "Deleted account",
    fullnameLower: "deleted account",
    username: `deleted_${uid.slice(0, 8)}`,
    email: "", phone: "", location: null,
    profilePicture: "", profilePictureId: "", bio: "",
    updatedAt: new Date(), deletedAt: new Date(),
  };
  // A retained tombstone prevents broken historical references.
  await userRef.update(auditFields);
  const farmerRef = db.collection("farmers").doc(uid);
  if ((await farmerRef.get()).exists) {
    await farmerRef.update({
      fullname: "Deleted account", username: auditFields.username,
      email: "", phone: "", location: null,
      profilePicture: "", profilePictureId: "", description: "",
      deletedAt: new Date(),
    });
  }
  await adminAuth.deleteUser(uid);
  return { uid, deleted: true };
}

/*
 * ============================================================
 * SEARCH USERS
 * ============================================================
 */

export async function searchUsers(
  search,
  currentUserId,
  { excludeCurrentUser = true } = {},
) {
  const keyword = search?.trim().toLowerCase();

  if (!keyword) {
    return [];
  }

  const fullnameQuery = db
    .collection("users")
    .where("fullnameLower", ">=", keyword)
    .where(
      "fullnameLower",
      "<=",
      `${keyword}\uf8ff`,
    )
    .limit(10);

  const usernameQuery = db
    .collection("users")
    .where("usernameLower", ">=", keyword)
    .where(
      "usernameLower",
      "<=",
      `${keyword}\uf8ff`,
    )
    .limit(10);

  const [
    fullnameSnapshot,
    usernameSnapshot,
  ] = await Promise.all([
    fullnameQuery.get(),
    usernameQuery.get(),
  ]);

  const users = new Map();

  [
    ...fullnameSnapshot.docs,
    ...usernameSnapshot.docs,
  ].forEach((userDoc) => {
    if (excludeCurrentUser && userDoc.id === currentUserId) {
      return;
    }

    users.set(userDoc.id, {
      uid: userDoc.id,
      ...userDoc.data(),
    });
  });

  const list = [...users.values()];

  const uidsNeedingFarmerData = list
    .filter((u) => u.role === "farmer" || !u.profilePicture)
    .map((u) => u.uid);

  const farmerDocsByUid = new Map();

  if (uidsNeedingFarmerData.length > 0) {
    const chunks = [];
    for (let i = 0; i < uidsNeedingFarmerData.length; i += 30) {
      chunks.push(uidsNeedingFarmerData.slice(i, i + 30));
    }

    const snapshots = await Promise.all(
      chunks.map((chunk) =>
        db
          .collection("farmers")
          .where("__name__", "in", chunk)
          .get()
          .then((snap) => snap.docs),
      ),
    );

    snapshots.forEach((docs) => {
      docs.forEach((doc) => {
        farmerDocsByUid.set(doc.id, doc.data());
      });
    });
  }

  return list.map((user) => {
    let verified = user.verified === true;
    let profilePicture = user.profilePicture || "";
    let profilePictureId = user.profilePictureId || "";

    if (user.role === "farmer" || !profilePicture) {
      const farmerData = farmerDocsByUid.get(user.uid);
      if (farmerData) {
        if (farmerData.verified === true) {
          verified = true;
        }
        if (!profilePicture && farmerData.profilePicture) {
          profilePicture = farmerData.profilePicture;
        }
        if (!profilePictureId && farmerData.profilePictureId) {
          profilePictureId = farmerData.profilePictureId;
        }
      }
    }

    return applyVisibility({
      ...user,
      profilePicture,
      profilePictureId,
      verified,
    }, currentUserId);
  });
}
