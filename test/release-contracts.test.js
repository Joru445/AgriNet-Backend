import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve, dirname } from "node:path";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const source = (file) => readFileSync(resolve(root, file), "utf8");
test("unverified farmers may sell through the API", () => {
  const routes = source("backend/src/modules/products/product.routes.js");
  assert.match(routes, /router\.post\("\/", \.\.\.farmerAuth/);
  assert.doesNotMatch(routes, /router\.post\([^\n]*requireVerifiedFarmer/);
});
test("registration preserves unverified farmer profiles", () => {
  const users = source("backend/src/modules/users/user.service.js");
  assert.match(users, /export async function createUser/);
  assert.match(users, /if \(userData\.role === "farmer"\)/);
  assert.match(users, /verified: false, verificationStatus: "not_applied"/);
});
test("public username profiles use an atomic reservation and public-safe endpoint", () => {
  const users = source("backend/src/modules/users/user.service.js");
  const routes = source("backend/src/modules/users/user.routes.js");
  assert.match(users, /const USERNAME_INDEX = "usernames"/);
  assert.match(users, /await db\.runTransaction/);
  assert.match(users, /getPublicProfileByUsername/);
  assert.match(routes, /"\/by-username\/:username"/);
  assert.match(routes, /"\/public\/:uid"/);
});
test("public profile resolution preserves the authoritative platform role", () => {
  const users = source("backend/src/modules/users/user.service.js");
  const routes = source("backend/src/modules/users/user.routes.js");
  assert.match(users, /users\/\{uid\}\.role is authoritative/);
  assert.match(users, /data\.role === "farmer" && farmerData\.verified === true/);
  assert.match(users, /return getPublicProfile\(uid\);/);
  const genericUidRoute = routes.search(/router\.get\(\s*"\/:uid"/);
  assert.ok(
    routes.indexOf('router.get("/by-username/:username"') < genericUidRoute,
    "the username resolver must be registered before the generic UID route",
  );
});
test("marketplace defaults to the public catalog and applies availability before pagination", () => {
  const service = source("backend/src/modules/products/product.service.js");
  const controller = source("backend/src/modules/products/product.controller.js");
  assert.match(controller, /parseMarketplaceFilters\(req\.query\)/);
  assert.match(service, /if \(filters\.available !== undefined\)/);
  assert.match(service, /ref = ref\.where\("available", "==", filters\.available\)/);
  assert.match(service, /q\.limit\(effectiveLimit \+ 1\)\.get\(\)/);
  assert.match(service, /const hasMore = allDocs\.length > effectiveLimit/);
});
test("device-session bootstrap is authenticated but exempt from session assertion", () => {
  const auth = source("backend/src/middleware/auth.middleware.js");
  const sessions = source("backend/src/modules/sessions/session.service.js");
  assert.match(auth, /req\.method === "POST" && path === "\/api\/v1\/me\/sessions"\) return false/);
  assert.match(auth, /assertActiveSession\(\s*decodedToken\.uid,\s*req\.headers\["x-agrinet-session"\]/);
  assert.match(sessions, /db\.collection\("userSessions"\)\.doc\(uid\)\.collection\("sessions"\)/);
  assert.match(sessions, /const ref = sessionRef\(uid, sessionId\)/);
  assert.match(sessions, /SESSION_NOT_FOUND/);
  assert.match(sessions, /SESSION_REVOKED/);
  assert.match(sessions, /SESSION_BINDING_MISMATCH/);
});
test("sensitive product writes use backend only", () => {
  const rules = source("frontend/firestore.rules");
  assert.match(rules, /match \/products\/\{productId\}[\s\S]*?allow create, update, delete: if false;/);
  const service = source("frontend/src/services/product.service.js");
  assert.match(service, /JSON\.stringify\(productPayload\(productData\)\)/);
});
test("private profiles and group membership records are backend-only", () => {
  const rules = source("frontend/firestore.rules");
  assert.match(rules, /match \/users\/\{userId\}[\s\S]*?allow read: if false;/);
  assert.match(rules, /match \/group-memberships\/\{membershipId\}[\s\S]*?allow get, list: if false;/);
});
test("messages and standard inquiries have atomic idempotence/reservations", () => {
  assert.match(source("backend/src/modules/messages/message.service.js"), /clientMessageId[\s\S]*?runTransaction/);
  assert.match(source("backend/src/modules/inquiries/inquiry.service.js"), /reservedStock: committed \+ quantity/);
});

test("inquiries expose six server-side status groups with bounded cursors", () => {
  const service = source("backend/src/modules/inquiries/inquiry.service.js");
  const controller = source("backend/src/modules/inquiries/inquiry.controller.js");
  assert.match(service, /INQUIRY_GROUPS/);
  assert.match(service, /where\("status", "in", INQUIRY_GROUPS\[group\]\)/);
  assert.match(service, /Math\.min\(Math\.max\(Math\.floor\(pageSize/);
  assert.match(controller, /const group = req\.query\.group/);
});

test("favorites filter and hydrate only the requested cursor page", () => {
  const service = source("backend/src/modules/favorites/favorite.service.js");
  const controller = source("backend/src/modules/favorites/favorite.controller.js");
  assert.match(service, /where\("type", "==", type\)/);
  assert.match(service, /db\.getAll/);
  assert.match(service, /countQuery/);
  assert.match(controller, /const \{ limit = 20, cursor, type \}/);
  assert.match(service, /includeTotal = true/);
  assert.match(service, /if \(includeTotal\)/);
  assert.match(controller, /includeTotal !== "false"/);
});

test("inquiry group counts are authenticated aggregation queries", () => {
  const service = source("backend/src/modules/inquiries/inquiry.service.js");
  const controller = source("backend/src/modules/inquiries/inquiry.controller.js");
  const routes = source("backend/src/modules/inquiries/inquiry.routes.js");
  assert.match(service, /getInquiryGroupCounts/);
  assert.match(service, /\.count\(\)\.get\(\)/);
  assert.match(controller, /getInquiryGroupCountsController/);
  assert.match(routes, /router\.get\("\/group-counts", \.\.\.auth/);
});
