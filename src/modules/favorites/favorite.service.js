import { db } from "../../config/firebase.js";

function favoritesCol(uid) {
  return db.collection("users").doc(uid).collection("favorites");
}

function favoriteId(type, targetId) {
  return `${type}_${targetId}`;
}

export async function listFavorites(uid, { page = 1, limit = 20 } = {}) {
  const snap = await favoritesCol(uid).orderBy("createdAt", "desc").get();
  const docs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));

  const total = docs.length;
  const start = (page - 1) * limit;
  const items = docs.slice(start, start + limit);

  return { items, total, page, limit };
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
