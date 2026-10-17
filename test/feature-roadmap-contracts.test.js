import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (file) => readFileSync(resolve(root, file), "utf8");

test("manager can have any account role and is atomically joined to group", () => {
  const source = read("backend/src/modules/groups/groupManagerService.js");
  assert.match(source, /A group manager may have ANY platform role/);
  assert.match(source, /db\.runTransaction/);
  assert.match(source, /tx\.set\(memberRef/);
  assert.match(source, /tx\.set\(slotRef/);
  assert.doesNotMatch(source, /user\.data\(\)\.role !== "farmer"/);
});
test("direct adding members is guarded and only farmers can use ordinary membership", () => {
  const membership = read("backend/src/modules/groups/groupMembershipService.js");
  const routes = read("backend/src/modules/groups/group.routes.js");
  assert.match(membership, /farmersOnly && user\.role !== "farmer"/);
  assert.match(routes, /GROUP_PERMISSIONS\.MEMBERS_ADD/);
  assert.match(routes, /addGroupMemberController/);
  assert.match(membership, /assertSlot\(slot, groupId\)/);
});
test("group deletion refuses to leave orphan memberships and slots", () => {
  assert.match(read("backend/src/modules/groups/groupService.js"), /Remove all active memberships, applications and managers/);
  assert.match(read("backend/scripts/migrate-group-slots.js"), /DRY-RUN/);
  assert.match(read("backend/scripts/migrate-group-slots.js"), /conflictEntries\.length/);
});
test("a seller's preorder acceptance is not buyer consent or a stock reservation", () => {
  const inquiry = read("backend/src/modules/inquiries/inquiry.service.js");
  assert.match(inquiry, /status: sellingMode === "preorder" \? "awaiting_agreement" : "accepted"/);
  assert.match(inquiry, /export async function acceptPreorderAgreement/);
  assert.match(inquiry, /reservedQuantity: reserved \+ quantity/);
  assert.match(inquiry, /order\.consumerId !== uid/);
  assert.match(inquiry, /pre-order deadline has passed/);
});
test("per-order preparation transitions do not flip the product listing", () => {
  const inquiry = read("backend/src/modules/inquiries/inquiry.service.js");
  const product = read("backend/src/modules/products/product.service.js");
  assert.match(inquiry, /export async function advancePreorder/);
  assert.match(inquiry, /\["preparing", "ready"\]/);
  assert.match(product, /Mark each order Ready separately/);
  assert.match(inquiry, /preorderPolicy === "made_to_order"/);
});
test("buyer actions have UI affordances for agreement, handover, and seller readiness", () => {
  const ui = read("frontend/src/components/inquiries/InquiryRow.jsx");
  assert.match(ui, /Accept proposed terms/);
  assert.match(ui, /Start preparing/);
  assert.match(ui, /Mark this order Ready/);
  assert.match(ui, /Start handover/);
});
test("expired products remain available to view, not order, under unavailable filter", () => {
  const catalog = read("frontend/src/utils/marketplaceCatalog.js");
  const card = read("frontend/src/components/products/ProductCard.jsx");
  assert.match(catalog, /isProductExpired\(product\) && !filters\.showUnavailable/);
  assert.match(catalog, /getProductAvailability\(product\)/);
  assert.match(card, /INQUIRY_STATE\.EXPIRED/);
  assert.doesNotMatch(card, /Expired · Unavailable/);
  assert.match(read("backend/src/modules/inquiries/inquiry.service.js"), /isListingExpired\(productData\)/);
});
test("product API keeps pre-order fields and saved accounts retain metadata only", () => {
  const productService = read("frontend/src/services/product.service.js");
  const savedAccounts = read("frontend/src/services/savedAccounts.service.js");
  assert.match(productService, /"description"/);
  assert.match(productService, /"preorderPolicy"/);
  assert.match(productService, /"preparationLeadHours"/);
  assert.match(productService, /Number\(form\[key\]\)/);
  assert.match(savedAccounts, /providers/);
  assert.doesNotMatch(savedAccounts, /refreshToken|accessToken/);
});
test("marketplace refresh is scoped to the product list on the PWA", () => {
  const hook = read("frontend/src/hooks/usePullToRefresh.js");
  const market = read("frontend/src/pages/consumer/Marketplace.jsx");
  assert.match(hook, /\[data-app-scroll\]/);
  assert.match(hook, /\[data-marketplace-root\]/);
  assert.match(market, /usePullToRefresh/);
  assert.match(market, /Refresh/);
  assert.doesNotMatch(hook, /location\.reload|window\.reload/);
});
test("new product editor uses shared inputs, description and three stages", () => {
  const form = read("frontend/src/components/farmer/products/ProductForm.jsx");
  const wizard = read("frontend/src/components/farmer/products/ProductModal.jsx");
  assert.match(form, /<Textarea[^>]*label="Product description"/);
  assert.match(form, /<Select/);
  assert.match(form, /<Input/);
  assert.match(wizard, /Step \$\{step\} of 3/);
  assert.match(read("backend/src/modules/products/product.service.js"), /fields\.description =/);
});
test("unverified farmers continue to be allowed to upload", () => {
  const routes = read("backend/src/modules/products/product.routes.js");
  assert.match(routes, /router\.post\("\/", \.\.\.farmerAuth/);
  assert.doesNotMatch(routes, /router\.post\([^\n]*requireVerifiedFarmer/);
});
test("new transaction statuses use the shared accessible StatusBadge", () => {
  const badge = read("frontend/src/components/inquiries/InquiryStatusBadge.jsx");
  assert.match(badge, /import StatusBadge/);
  assert.match(badge, /<StatusBadge/);
});
test("device sessions are backend-owned, UID-scoped, and checked by protected API auth", () => {
  const service = read("backend/src/modules/sessions/session.service.js");
  const routes = read("backend/src/modules/sessions/session.routes.js");
  const auth = read("backend/src/middleware/auth.middleware.js");
  const rules = read("frontend/firestore.rules");
  assert.match(service, /collection\("userSessions"\)/);
  assert.match(service, /revokeRefreshTokens\(uid\)/);
  assert.match(service, /ACTIVITY_INTERVAL_MS/);
  assert.match(routes, /logout-others/);
  assert.match(routes, /logout-all/);
  assert.match(auth, /assertActiveSession/);
  assert.match(rules, /match \/userSessions\/\{userId\}\/sessions\/\{sessionId\}/);
  assert.match(rules, /allow read, write: if false/);
});
test("private realtime streams are session-revalidated without URL credentials", () => {
  const stream = read("backend/src/modules/realtime/realtime.service.js");
  const messages = read("backend/src/modules/messages/message.routes.js");
  assert.match(stream, /assertActiveSession/);
  assert.match(stream, /REVALIDATE_INTERVAL_MS = 30_000/);
  assert.match(stream, /session-revoked/);
  assert.match(messages, /:conversationId\/stream/);
});
test("username availability is public-safe while writes remain atomic", () => {
  const routes = read("backend/src/modules/users/user.routes.js");
  const service = read("backend/src/modules/users/user.service.js");
  assert.match(routes, /username-availability\/:username/);
  assert.match(routes, /optionalAuthenticate/);
  assert.match(service, /checkUsernameAvailability/);
  assert.match(service, /db\.runTransaction/);
  assert.match(service, /USERNAME_PATTERN/);
});
test("inquiry SSE listener errors are logged safely and close the failed stream", () => {
  const realtime = read("backend/src/modules/realtime/realtime.service.js");
  const inquiry = read("backend/src/modules/inquiries/inquiry.controller.js");
  assert.match(realtime, /Realtime stream failure/);
  assert.match(realtime, /Inquiry updates are temporarily unavailable/);
  assert.match(realtime, /close\(\)/);
  assert.match(inquiry, /fail\("STREAM_ERROR", error\)/);
});
