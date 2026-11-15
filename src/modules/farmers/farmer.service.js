import { db } from "../../config/firebase.js";

const PRIVATE_FIELDS = ["email", "phone"];
const DEFAULT_VISIBILITY = "private";
const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 100;

/**
 * Calculate the great-circle distance between two points using the
 * Haversine formula.  Returns distance in kilometres.
 */
function haversineDistance(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function applyVisibility(data, requesterUid) {
  if (requesterUid && requesterUid === data.uid) return data;
  const vis = data.profileVisibility || {};
  const result = { ...data };
  for (const field of PRIVATE_FIELDS) {
    if ((vis[field] || DEFAULT_VISIBILITY) === "private") {
      delete result[field];
    }
  }
  // Geolocation is useful for discovery, but exact pickup addresses should
  // not be exposed through public profiles without explicit opt-in.
  if (vis.location !== "public" && vis.address !== "public") {
    const loc = result.location;
    const lat = Number(loc?.lat ?? loc?.latitude);
    const lng = Number(loc?.lng ?? loc?.longitude);
    result.location = loc && typeof loc === "object" ? {
      ...(Number.isFinite(lat) ? { lat: Math.round(lat * 100) / 100 } : {}),
      ...(Number.isFinite(lng) ? { lng: Math.round(lng * 100) / 100 } : {}),
      ...(typeof loc.city === "string" ? { city: loc.city } : {}),
      ...(typeof loc.province === "string" ? { province: loc.province } : {}),
    } : null;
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

function decodeCursor(cursor) {
  if (!cursor || typeof cursor !== "string") return null;
  try {
    const decoded = JSON.parse(Buffer.from(cursor, "base64").toString("utf8"));
    if (typeof decoded.ts !== "string" || typeof decoded.id !== "string") return null;
    return { ts: new Date(decoded.ts), id: decoded.id };
  } catch {
    return null;
  }
}

function encodeCursor(date, id) {
  const ts = date instanceof Date ? date.toISOString() : String(date);
  return Buffer.from(JSON.stringify({ ts, id })).toString("base64");
}

/**
 * Merge users with role=farmer and the farmers collection into a
 * unified farmer map.  This performs two bounded Firestore reads
 * (one per collection) and merges in memory.
 *
 * When a cursor is provided the query pages through the users
 * collection using startAfter.  The farmers collection is always
 * read in full because it is typically much smaller than users.
 */
async function fetchFarmerPage(cursor, pageSize) {
  const decoded = decodeCursor(cursor);

  let usersQuery = db
    .collection("users")
    .where("role", "==", "farmer")
    .orderBy("createdAt", "desc");

  if (decoded) {
    usersQuery = usersQuery.startAfter(decoded.ts, decoded.id);
  }

  // Fetch one extra to detect whether more pages exist.
  const usersSnap = await usersQuery.limit(pageSize + 1).get();

  const hasMore = usersSnap.size > pageSize;
  const userDocs = hasMore ? usersSnap.docs.slice(0, pageSize) : usersSnap.docs;

  const farmersMap = new Map();

  userDocs.forEach((doc) => {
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

  // Merge with the farmers collection (read in full — typically small).
  const farmersSnap = await db.collection("farmers").get();
  farmersSnap.forEach((doc) => {
    const farmerData = doc.data();
    const existing = farmersMap.get(doc.id);
    if (existing) {
      farmersMap.set(doc.id, mergeFarmerData(existing, farmerData));
    } else {
      // Farmer doc exists without a matching user doc — include it
      // only if it was in the current user page (avoid phantom farmers).
    }
  });

  const lastDoc = userDocs[userDocs.length - 1];
  const nextCursor =
    hasMore && lastDoc
      ? encodeCursor(lastDoc.data().createdAt, lastDoc.id)
      : null;

  return {
    farmers: [...farmersMap.values()],
    cursor: nextCursor,
    hasMore,
  };
}

export async function getFarmers({
  hasProducts = false,
  lat,
  lng,
  maxDistance,
  cursor,
  limit: pageSize = DEFAULT_PAGE_SIZE,
} = {}) {
  const clampedSize = Math.min(MAX_PAGE_SIZE, Math.max(1, Number(pageSize) || DEFAULT_PAGE_SIZE));
  const decoded = decodeCursor(cursor);

  // When distance filtering is requested, we need to fetch ALL matching
  // farmers (not just one page) because Firestore cannot do geospatial
  // queries.  We paginate through the users collection, merge with
  // farmers data, compute distances, and return the requested page.
  if (lat != null && lng != null && maxDistance != null) {
    const userLat = Number(lat);
    const userLng = Number(lng);
    const radius = Number(maxDistance);

    if (Number.isNaN(userLat) || Number.isNaN(userLng) || Number.isNaN(radius)) {
      return { farmers: [], cursor: null, hasMore: false };
    }

    // Collect all matching farmers across pages.
    let allFarmers = [];
    let currentCursor = cursor;
    let keepFetching = true;
    const maxPages = 10; // safety limit

    for (let i = 0; i < maxPages && keepFetching; i++) {
      const page = await fetchFarmerPage(currentCursor, clampedSize);
      allFarmers = [...allFarmers, ...page.farmers];
      currentCursor = page.cursor;
      keepFetching = page.hasMore;
    }

    // Apply distance filter and sort.
    const withDistance = allFarmers
      .map((farmer) => {
        const loc = farmer.location;
        const fLat = Number(loc?.latitude ?? loc?.lat);
        const fLng = Number(loc?.longitude ?? loc?.lng ?? loc?.lon);
        if (Number.isNaN(fLat) || Number.isNaN(fLng)) return null;
        return { ...farmer, distance: haversineDistance(userLat, userLng, fLat, fLng) };
      })
      .filter((f) => f !== null && f.distance <= radius)
      .sort((a, b) => a.distance - b.distance);

    // Apply hasProducts filter if requested.
    let result = withDistance;
    if (hasProducts) {
      const productsSnap = await db
        .collection("products")
        .where("available", "==", true)
        .select("farmerId")
        .get();
      const farmerIdsWithProducts = new Set();
      productsSnap.forEach((doc) => {
        const fid = doc.data().farmerId;
        if (fid) farmerIdsWithProducts.add(fid);
      });
      result = result.filter((f) => farmerIdsWithProducts.has(f.uid));
    }

    // Paginate the filtered results.
    const start = decoded ? 0 : 0; // distance results are pre-filtered, return all
    const page = result.slice(start, start + clampedSize);

    return {
      farmers: page.map((f) => applyVisibility(f, null)),
      cursor: null, // distance results don't support cursor pagination
      hasMore: false,
    };
  }

  // Non-distance path: standard cursor-based pagination.
  const { farmers, cursor: nextCursor, hasMore } = await fetchFarmerPage(cursor, clampedSize);

  let result = farmers;

  if (hasProducts) {
    const productsSnap = await db
      .collection("products")
      .where("available", "==", true)
      .select("farmerId")
      .get();
    const farmerIdsWithProducts = new Set();
    productsSnap.forEach((doc) => {
      const fid = doc.data().farmerId;
      if (fid) farmerIdsWithProducts.add(fid);
    });
    result = result.filter((f) => farmerIdsWithProducts.has(f.uid));
  }

  return {
    farmers: result.map((farmer) => applyVisibility(farmer, null)),
    cursor: nextCursor,
    hasMore,
  };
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
