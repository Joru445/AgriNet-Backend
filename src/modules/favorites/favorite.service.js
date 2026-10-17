import { db } from "../../config/firebase.js";

function favoritesCol(uid) {
  return db.collection("users").doc(uid).collection("favorites");
}

function favoriteId(type, targetId) {
  return `${type}_${targetId}`;
}

function decodeCursor(cursor) {
  if (!cursor || typeof cursor !== "string") return null;
  try {
    const decoded = JSON.parse(Buffer.from(cursor, "base64").toString("utf8"));
    if (typeof decoded.id !== "string") return null;
    return { ts: decoded.ts, id: decoded.id };
  } catch {
    return null;
  }
}

function encodeCursor(date, id) {
  const ts = date instanceof Date ? date.toISOString() : String(date);
  return Buffer.from(JSON.stringify({ ts, id })).toString("base64");
}

export async function listFavorites(uid, { limit: pageSize = 20, cursor, type, includeTotal = true } = {}) {
  const col = favoritesCol(uid);
  let query = type ? col.where("type", "==", type) : col;
  query = query.orderBy("createdAt", "desc").orderBy("__name__", "asc").limit(pageSize);

  const decoded = decodeCursor(cursor);
  if (decoded) {
    const cursorDoc = await col.doc(decoded.id).get();
    if (!cursorDoc.exists) throw new Error("Invalid favorites cursor");
    query = query.startAfter(cursorDoc);
  }

  const snap = await query.get();
  const rawItems = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const refs = rawItems.flatMap((item) => item.type === "farmer"
    ? [db.collection("users").doc(item.targetId), db.collection("farmers").doc(item.targetId)]
    : [db.collection("products").doc(item.targetId)]);
  const entitySnaps = refs.length ? await db.getAll(...refs) : [];
  const items = rawItems.map((item, index) => {
    const offset = rawItems.slice(0, index).reduce((sum, previous) => sum + (previous.type === "farmer" ? 2 : 1), 0);
    const entitySnap = item.type === "farmer"
      ? { user: entitySnaps[offset], farmer: entitySnaps[offset + 1] }
      : entitySnaps[offset];
    const entityExists = item.type === "farmer"
      ? Boolean(entitySnap.user?.exists || entitySnap.farmer?.exists)
      : Boolean(entitySnap?.exists);
    const entity = item.type === "farmer"
      ? (entityExists ? { uid: item.targetId, ...(entitySnap.user?.exists ? entitySnap.user.data() : {}), ...(entitySnap.farmer?.exists ? entitySnap.farmer.data() : {}) } : null)
      : (entityExists ? { id: entitySnap.id, ...entitySnap.data() } : null);
    return {
      ...item,
      entity,
      missing: !entityExists,
    };
  });

  const lastDoc = snap.docs[snap.docs.length - 1];
  const nextCursor = items.length === pageSize && lastDoc
    ? encodeCursor(lastDoc.data().createdAt, lastDoc.id)
    : null;

  // Total count uses a single aggregation read (not a full scan). Older pages
  // do not need to repeat this aggregation; the first page's total is carried
  // by the account-scoped frontend cache.
  let total = null;
  if (includeTotal) {
    const countQuery = type ? col.where("type", "==", type) : col;
    const countSnap = await countQuery.count().get();
    total = countSnap.data().count;
  }

  return { items, total, cursor: nextCursor, hasMore: items.length === pageSize };
}

export async function addFavorite(uid, { type, targetId }) {
  const docId = favoriteId(type, targetId);
  const ref = favoritesCol(uid).doc(docId);
  const existing = await ref.get();

  if (existing.exists) {
    return { id: docId, ...existing.data() };
  }

  const data = { type, targetId, createdAt: new Date().toISOString() };
  await ref.set(data);
  return { id: docId, ...data };
}

export async function removeFavorite(uid, { type, targetId }) {
  const docId = favoriteId(type, targetId);
  const ref = favoritesCol(uid).doc(docId);
  const existing = await ref.get();

  if (!existing.exists) {
    return false;
  }

  await ref.delete();
  return true;
}

export async function getFavoriteIds(uid) {
  const snap = await favoritesCol(uid).get();
  return snap.docs.map((d) => d.id);
}

export async function checkFavorite(uid, { type, targetId }) {
  const docId = favoriteId(type, targetId);
  const snap = await favoritesCol(uid).doc(docId).get();
  return snap.exists;
}
