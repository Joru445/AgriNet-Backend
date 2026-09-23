import { db } from "../../../config/firebase.js";

import {
  parseDateRange,
  buildTimeBuckets,
  makeEmptySeries,
  resolveBucketKey,
} from "../../../utils/analytics.js";

const MAX_TIME_SERIES_DOCS = 1500;
const PRIORITY_CATEGORIES = [
  "vegetables",
  "fruits",
  "grains",
  "root-crops",
  "herbs",
  "livestocks",
  "poultry",
  "meats",
  "seafoods",
  "other",
];

function getDocTimestamp(value) {
  if (!value) return null;
  return value.toDate ? value.toDate() : new Date(value);
}

function normalizeCategory(category) {
  const value = (category || "").trim().toLowerCase();
  if (!value) return "other";
  if (PRIORITY_CATEGORIES.includes(value)) return value;
  return "other";
}

/**
 * Fetch documents within a createdAt range (windowed, bounded) and fold them
 * into per-bucket counts. Returns the per-bucket series plus a `truncated`
 * flag when the internal doc cap was reached.
 */
async function seriesByCreatedAt(collection, { from, to, buckets }) {
  const series = makeEmptySeries(buckets);
  let truncated = false;

  const snapshot = await db
    .collection(collection)
    .where("createdAt", ">=", from)
    .where("createdAt", "<=", to)
    .limit(MAX_TIME_SERIES_DOCS)
    .get();

  const docsFetched = snapshot.size;

  if (snapshot.size >= MAX_TIME_SERIES_DOCS) {
    truncated = true;
  }

  snapshot.forEach((doc) => {
    const ts = getDocTimestamp(doc.get("createdAt"));
    const key = resolveBucketKey(ts, buckets);
    if (key) series[key] += 1;
  });

  return { series, truncated, docsFetched };
}

function toSeriesArray(series, buckets) {
  return buckets.map((bucket) => ({
    key: bucket.key,
    label: bucket.label,
    value: series[bucket.key] ?? 0,
  }));
}

/*
 * ============================================================
 * ADMIN — USER GROWTH (registrations over time)
 * ============================================================
 */
export async function adminUserGrowth(query) {
  const { from, to, resolution } = parseDateRange(query);
  const buckets = buildTimeBuckets(from, to, resolution);

  const { series, truncated, docsFetched } = await seriesByCreatedAt(
    "users",
    { from, to, buckets },
  );

  return {
    range: { from, to },
    resolution,
    truncated,
    docsFetched,
    points: toSeriesArray(series, buckets),
  };
}

/*
 * ============================================================
 * ADMIN — PRODUCT LISTINGS (listings over time + selling mode)
 * ============================================================
 */
export async function adminProductAnalytics(query) {
  const { from, to, resolution } = parseDateRange(query);
  const buckets = buildTimeBuckets(from, to, resolution);

  const series = makeEmptySeries(buckets);
  const sellingModeSeries = {
    available: makeEmptySeries(buckets),
    preorder: makeEmptySeries(buckets),
  };
  let truncated = false;

  const snapshot = await db
    .collection("products")
    .where("createdAt", ">=", from)
    .where("createdAt", "<=", to)
    .limit(MAX_TIME_SERIES_DOCS)
    .get();

  const docsFetched = snapshot.size;
  if (snapshot.size >= MAX_TIME_SERIES_DOCS) truncated = true;

  snapshot.forEach((doc) => {
    const ts = getDocTimestamp(doc.get("createdAt"));
    const key = resolveBucketKey(ts, buckets);
    if (!key) return;

    series[key] += 1;
    const mode = doc.get("sellingMode") === "preorder" ? "preorder" : "available";
    sellingModeSeries[mode][key] += 1;
  });

  return {
    range: { from, to },
    resolution,
    truncated,
    docsFetched,
    points: buckets.map((bucket) => ({
      key: bucket.key,
      label: bucket.label,
      total: series[bucket.key] ?? 0,
      available: sellingModeSeries.available[bucket.key] ?? 0,
      preorder: sellingModeSeries.preorder[bucket.key] ?? 0,
    })),
  };
}

/*
 * ============================================================
 * ADMIN — TRANSACTION ACTIVITY (inquiries created over time)
 * ============================================================
 *
 * Inquiries are the platform's transaction records. No revenue/payment data
 * is modelled or persisted, so analytics cover onboarding/request volume only.
 */
export async function adminTransactionAnalytics(query) {
  const { from, to, resolution } = parseDateRange(query);
  const buckets = buildTimeBuckets(from, to, resolution);

  const { series, truncated, docsFetched } = await seriesByCreatedAt(
    "inquiries",
    { from, to, buckets },
  );

  return {
    range: { from, to },
    resolution,
    truncated,
    docsFetched,
    points: toSeriesArray(series, buckets),
  };
}

/*
 * ============================================================
 * ADMIN — CATEGORY DISTRIBUTION (current snapshot donut)
 * ============================================================
 *
 * Fetches all products and normalises category values in memory
 * using the shared normalizer.  This handles case-insensitive and
 * whitespace-padded category strings that Firestore equality queries
 * would miss.
 */
export async function adminCategoryDistribution() {
  // Bounded read; counts are approximate past the cap. Avoids unbounded
  // scans of the products collection on every dashboard load.
  const snapshot = await db.collection("products").limit(5000).get();

  const truncated = snapshot.size >= 5000;
  const docsFetched = snapshot.size;

  const counts = {};
  snapshot.forEach((doc) => {
    const raw = doc.get("category");
    const cat = normalizeCategory(raw);
    counts[cat] = (counts[cat] || 0) + 1;
  });

  const categories = Object.entries(counts)
    .map(([category, count]) => ({ category, count }))
    .filter((item) => item.count > 0)
    .sort((a, b) => b.count - a.count);

  return { categories, truncated, docsFetched };
}

export { normalizeCategory };
