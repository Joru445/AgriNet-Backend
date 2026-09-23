// ============================================================
// Group Helpers
// ============================================================
//
// Shared helpers for the group system.
// Avoids duplicating document-ID generation throughout the codebase.
// ============================================================

/**
 * Generate a deterministic membership document ID.
 * Format: {groupId}_{userId}
 *
 * @param {string} groupId
 * @param {string} userId
 * @returns {string}
 */
export function getGroupMembershipId(groupId, userId) {
  if (!groupId || !userId) {
    throw new Error("groupId and userId are required");
  }
  return `${groupId}_${userId}`;
}

/**
 * Generate a deterministic manager document ID.
 * Format: {groupId}_{userId}
 *
 * @param {string} groupId
 * @param {string} userId
 * @returns {string}
 */
export function getGroupManagerId(groupId, userId) {
  if (!groupId || !userId) {
    throw new Error("groupId and userId are required");
  }
  return `${groupId}_${userId}`;
}

/**
 * Create an error with a statusCode property.
 * Follows the convention used across AgriNet services.
 *
 * @param {string} message
 * @param {number} statusCode
 * @returns {Error}
 */
export function createGroupError(message, statusCode) {
  const error = new Error(message);
  error.statusCode = statusCode;
  if (statusCode < 500) error.expose = true;
  return error;
}
