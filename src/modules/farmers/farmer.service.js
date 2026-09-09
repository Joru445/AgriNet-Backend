import { db } from "../../config/firebase.js";

const PRIVATE_FIELDS = ["email", "phone"];
const DEFAULT_VISIBILITY = "private";

function applyVisibility(data, requesterUid) {
  if (requesterUid && requesterUid === data.uid) return data;
  const vis = data.profileVisibility || {};
  const result = { ...data };
  for (const field of PRIVATE_FIELDS) {
    if ((vis[field] || DEFAULT_VISIBILITY) === "private") {
      delete result[field];
    }
  }
  return result;
}

function serializeTimestamp(ts) {
  return ts?.toDate?.() ?? ts ?? null;
}

/**
 * Derive the `verified` boolean from `verificationStatus`.
 * verificationStatus === "approved" is the source of truth.
 */
function deriveVerified(verificationStatus, legacyVerified) {
  if (verificationStatus) {
    return verificationStatus === "approved";
  }
  return Boolean(legacyVerified);
}

function mergeFarmerData(userData, farmerData) {
  const merged = { ...userData };

  if (farmerData) {
    Object.assign(merged, farmerData);
  }

  merged.rating = Number(farmerData?.rating ?? userData?.rating ?? 0);
  merged.reviewCount = Number(farmerData?.reviewCount ?? userData?.reviewCount ?? 0);

  const verificationStatus =
    farmerData?.verificationStatus || userData?.verificationStatus || null;
  merged.verificationStatus = verificationStatus || "not_applied";
  merged.verified = deriveVerified(
    verificationStatus,
    farmerData?.verified || userData?.verified,
  );

  if (merged.createdAt) {
    merged.createdAt = serializeTimestamp(merged.createdAt);
  }
  if (merged.updatedAt) {
    merged.updatedAt = serializeTimestamp(merged.updatedAt);
  }

  return merged;
}

export async function getFarmers({ hasProducts = false } = {}) {
  const [usersSnap, farmersSnap] = await Promise.all([
    db.collection("users").where("role", "==", "farmer").limit(500).get(),
    db.collection("farmers").limit(500).get(),
  ]);

  const farmersMap = new Map();

  usersSnap.forEach((doc) => {
    const data = doc.data();
    const verificationStatus = data.verificationStatus || null;
    farmersMap.set(doc.id, {
      uid: doc.id,
      fullname: data.fullname || "",
      fullnameLower: data.fullnameLower || "",
      username: data.username || "",
      email: data.email || "",
      phone: data.phone || "",
      role: data.role || "farmer",
      location: data.location || null,
      profilePicture: data.profilePicture || "",
      profilePictureId: data.profilePictureId || "",
      bio: data.bio || "",
      rating: Number(data.rating || 0),
      reviewCount: Number(data.reviewCount || 0),
      verificationStatus: verificationStatus || "not_applied",
      verified: deriveVerified(verificationStatus, data.verified),
      createdAt: serializeTimestamp(data.createdAt),
    });
  });

  farmersSnap.forEach((doc) => {
    const farmerData = doc.data();
    const existing = farmersMap.get(doc.id);

    if (existing) {
      const merged = mergeFarmerData(existing, farmerData);
      farmersMap.set(doc.id, merged);
    } else {
      const verificationStatus = farmerData.verificationStatus || null;
      farmersMap.set(doc.id, {
        uid: doc.id,
        fullname: farmerData.fullname || "",
        fullnameLower: farmerData.fullnameLower || "",
        username: farmerData.username || "",
        email: farmerData.email || "",
        phone: farmerData.phone || "",
        role: "farmer",
        location: farmerData.location || null,
        profilePicture: farmerData.profilePicture || "",
        profilePictureId: farmerData.profilePictureId || "",
        description: farmerData.description || "",
        rating: Number(farmerData.rating || 0),
        reviewCount: Number(farmerData.reviewCount || 0),
        verificationStatus: verificationStatus || "not_applied",
        verified: deriveVerified(verificationStatus, farmerData.verified),
        createdAt: serializeTimestamp(farmerData.createdAt),
      });
    }
  });

  let farmers = [...farmersMap.values()];

  if (hasProducts) {
    const productsSnap = await db.collection("products").where("available", "==", true).select("farmerId").get();
    const farmerIdsWithProducts = new Set();
    productsSnap.forEach((doc) => {
      const fid = doc.data().farmerId;
      if (fid) farmerIdsWithProducts.add(fid);
    });
    farmers = farmers.filter((f) => farmerIdsWithProducts.has(f.uid));
  }

  // Public listing: never expose email/phone (PRIVATE_FIELDS).
  return farmers.map((farmer) => applyVisibility(farmer, null));
}

export async function getFarmerById(uid, requesterUid) {
  const [userSnap, farmerSnap] = await Promise.all([
    db.collection("users").doc(uid).get(),
    db.collection("farmers").doc(uid).get(),
  ]);

  if (!userSnap.exists && !farmerSnap.exists) {
    return null;
  }

  const userData = userSnap.exists
    ? { uid: userSnap.id, ...userSnap.data() }
    : null;
  const farmerData = farmerSnap.exists
    ? { uid: farmerSnap.id, ...farmerSnap.data() }
    : null;

  let merged = mergeFarmerData(userData, farmerData);

  merged = applyVisibility(merged, requesterUid);

  return merged;
}
