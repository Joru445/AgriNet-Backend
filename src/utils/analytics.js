const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;

export const RESOLUTION_DAILY = "daily";
export const RESOLUTION_WEEKLY = "weekly";
export const RESOLUTION_MONTHLY = "monthly";

const MAX_RANGE_DAYS = 400;
const MAX_FUTURE_DAYS = 7;

function createError(message, statusCode = 400) {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.expose = true;
  return error;
}

function toStartOfDay(date) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
}

function toStartOfWeek(date) {
  const d = toStartOfDay(date);
  const day = (d.getDay() + 6) % 7; // Monday-based
  d.setDate(d.getDate() - day);
  return d;
}

function toStartOfMonth(date) {
  const d = toStartOfDay(date);
  d.setDate(1);
  return d;
}

function startPlus(start, resolution) {
  if (resolution === RESOLUTION_DAILY) {
    return new Date(start.getTime() + DAY_MS);
  }
  if (resolution === RESOLUTION_WEEKLY) {
    return new Date(start.getTime() + WEEK_MS);
  }
  const next = new Date(start);
  next.setMonth(next.getMonth() + 1);
  return next;
}

function bucketKey(date, resolution) {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");

  if (resolution === RESOLUTION_DAILY) return `${y}-${m}-${d}`;
  if (resolution === RESOLUTION_WEEKLY) {
    const iso = date.toISOString();
    const parts = iso.slice(0, 10).split("-");
    const week = weekNumber(date);
    return `${parts[0]}-W${String(week).padStart(2, "0")}`;
  }
  return `${y}-${m}`;
}

function bucketLabel(key, resolution) {
  if (resolution === RESOLUTION_MONTHLY) {
    const [, m] = key.split("-");
    return new Date(2000, Number(m) - 1, 1)
      .toLocaleDateString("en-US", { month: "short" });
  }
  return key;
}

function weekNumber(date) {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
}

/**
 * Identify the local (server) timezone representative ts.
 * We generate buckets using a fixed anchor so the same calendar day
 * maps to one bucket regardless of the resolution chosen.
 */
function anchorOf(date, resolution) {
  if (resolution === RESOLUTION_DAILY) return toStartOfDay(date);
  if (resolution === RESOLUTION_WEEKLY) return toStartOfWeek(date);
  return toStartOfMonth(date);
}

/**
 * Parse and validate a `from`/`to` query range.
 *
 * Constraints:
 *  - Both values required, must be valid ISO timestamps.
 *  - `from` must be <= `to`.
 *  - Range must not exceed MAX_RANGE_DAYS.
 *  - `to` must not be far in the future (allow small clock skew).
 */
export function parseDateRange(query = {}) {
  const rawFrom = query.from;
  const rawTo = query.to;

  if (!rawFrom || !rawTo) {
    throw createError("Both `from` and `to` query parameters are required.");
  }

  const from = new Date(rawFrom);
  const to = new Date(rawTo);

  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
    throw createError("Invalid date range. Use valid ISO date values.");
  }

  if (!rawFrom.match(/^\d{4}-\d{2}-\d{2}/) || !rawTo.match(/^\d{4}-\d{2}-\d{2}/)) {
    throw createError("Invalid date range. Use YYYY-MM-DD or ISO 8601 values.");
  }

  if (from.getTime() > to.getTime()) {
    throw createError("`from` must be on or before `to`.");
  }

  const spanDays = (to.getTime() - from.getTime()) / DAY_MS;
  if (spanDays > MAX_RANGE_DAYS) {
    throw createError(`Date range must not exceed ${MAX_RANGE_DAYS} days.`);
  }

  const futureLimit = Date.now() + MAX_FUTURE_DAYS * DAY_MS;
  if (to.getTime() > futureLimit) {
    throw createError("`to` cannot be significantly in the future.");
  }

  let resolution = RESOLUTION_DAILY;
  if (spanDays > 45) resolution = RESOLUTION_WEEKLY;
  if (spanDays > 200) resolution = RESOLUTION_MONTHLY;

  return { from, to, resolution };
}

/**
 * Generate an ordered list of time buckets covering [from, to].
 * Each bucket has a `key` (sortable) and a `label` for display.
 */
export function buildTimeBuckets(from, to, resolution) {
  const buckets = [];
  const endInclusive = toStartOfDay(to);

  let cursor = anchorOf(from, resolution);

  let guard = 0;
  while (cursor.getTime() <= endInclusive.getTime() && guard < 600) {
    const key = bucketKey(cursor, resolution);
    buckets.push({
      key,
      label: bucketLabel(key, resolution),
      start: cursor.getTime(),
    });
    cursor = startPlus(cursor, resolution);
    guard += 1;
  }

  return buckets;
}

/**
 * Map a timestamp (Date, Firebase Timestamp, number, or ms-number) to
 * the bucket key side of a range. Uses the bucket's start anchor so a
 * value is attributed to the bucket whose start <= value < next start.
 */
export function resolveBucketKey(timestamp, buckets) {
  if (!timestamp) return null;
  const d = timestamp.toDate ? timestamp.toDate() : new Date(timestamp);
  if (Number.isNaN(d.getTime())) return null;

  for (let i = buckets.length - 1; i >= 0; i -= 1) {
    if (d.getTime() >= buckets[i].start) {
      return buckets[i].key;
    }
  }
  return null;
}

/**
 * Build a zero-filled lookup: { [bucketKey]: 0 } for every bucket.
 */
export function makeEmptySeries(buckets) {
  const series = {};
  for (const bucket of buckets) {
    series[bucket.key] = 0;
  }
  return series;
}
