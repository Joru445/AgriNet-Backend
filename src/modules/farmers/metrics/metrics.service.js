import { db } from "../../../config/firebase.js";
import { normalizeCategory } from "../../admin/metrics/metrics.service.js";

import {
  parseDateRange,
  buildTimeBuckets,
  resolveBucketKey,
} from "../../../utils/analytics.js";

const MAX_TIME_SERIES_DOCS = 1500;

const INQUIRY_STATUSES = [
  "pending",
  "accepted",
  "reserved",
  "ongoing",
  "completed",
  "cancelled",
];

function getDocTimestamp(value) {
  if (!value) return null;
  return value.toDate ? value.toDate() : new Date(value);
}

/*
 * ============================================================
 * FARMER — INQUIRY / TRANSACTION ACTIVITY (own, over time)
 * ============================================================
 *
 * Queries are scoped to the authenticated farmer's own documents
 * (farmerId field) using the existing farmerId+createdAt index. Status
 * bucketing happens in memory over the bounded window so no additional
 * composite index (farmerId+status+createdAt) is required.
 */
export async function farmerInquiryAnalytics(farmerId, query) {
  const { from, to, resolution } = parseDateRange(query);
  const buckets = buildTimeBuckets(from, to, resolution);

  const series = {};
  const byStatus = {};
  for (const bucket of buckets) {
    series[bucket.key] = 0;
    byStatus[bucket.key] = {};
    for (const status of INQUIRY_STATUSES) {
      byStatus[bucket.key][status] = 0;
    }
  }

  let truncated = false;

  const snapshot = await db
    .collection("inquiries")
    .where("farmerId", "==", farmerId)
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
    const status = doc.get("status");
    if (byStatus[key][status] != null) byStatus[key][status] += 1;
  });

  return {
    range: { from, to },
    resolution,
    truncated,
    docsFetched,
    points: buckets.map((bucket) => {
      const point = { key: bucket.key, label: bucket.label, total: series[bucket.key] };
      for (const status of INQUIRY_STATUSES) {
        point[status] = byStatus[bucket.key][status] ?? 0;
      }
      return point;
    }),
  };
}

/*
 * ============================================================
 * FARMER — PRODUCT BREAKDOWN (own, current snapshot donut)
 * ============================================================
 */
export async function farmerProductAnalytics(farmerId) {
  // Bounded read; counts are approximate past the cap.
  const snapshot = await db
    .collection("products")
    .where("farmerId", "==", farmerId)
    .limit(2000)
    .get();

  const truncated = snapshot.size >= 2000;
  const docsFetched = snapshot.size;

  const counts = {};
  let available = 0;
  let preorder = 0;

  snapshot.forEach((doc) => {
    const raw = doc.get("category");
    const cat = normalizeCategory(raw);
    counts[cat] = (counts[cat] || 0) + 1;

    const mode = doc.get("sellingMode");
    if (mode === "preorder") preorder += 1;
    else available += 1;
  });

  const categories = Object.entries(counts)
    .map(([category, count]) => ({ category, count }))
    .filter((item) => item.count > 0)
    .sort((a, b) => b.count - a.count);

  return {
    categories,
    sellingMode: { available, preorder },
    truncated,
    docsFetched,
  };
}
