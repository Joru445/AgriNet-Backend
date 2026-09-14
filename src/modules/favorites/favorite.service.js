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

export async function listFavorites(uid, { limit: pageSize = 20, cursor } = {}) {
  const col = favoritesCol(uid);
  let query = col.orderBy("createdAt", "desc").limit(pageSize);

  const decoded = decodeCursor(cursor);
  if (decoded) {
    query = query.startAfter(decoded.ts, decoded.id);
  }

  const snap = await query.get();
  const items = snap.docs.map((d) => ({ id: d.id, ...d.data() }));

  const lastDoc = snap.docs[snap.docs.length - 1];
  const nextCursor = items.length === pageSize && lastDoc
    ? encodeCursor(lastDoc.data().createdAt, lastDoc.id)
    : null;

  // Total count uses a single aggregation read (not a full scan).
  const countSnap = await col.count().get();
  const total = countSnap.data().count;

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
