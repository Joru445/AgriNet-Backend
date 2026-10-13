// ============================================================
// Group Permissions
// ============================================================
//
// Centralized permission definitions for the group system.
// Permissions follow a resource.action pattern.
//
// To add new permissions:
// 1. Add the permission string to GROUP_PERMISSIONS
// 2. Add it to the appropriate DEFAULT_PERMISSIONS set
// 3. The rest of the system will pick it up automatically
// ============================================================

export const GROUP_PERMISSIONS = {
  APPLICATIONS_VIEW: "applications.view",
  APPLICATIONS_APPROVE: "applications.approve",
  APPLICATIONS_REJECT: "applications.reject",
  MEMBERS_VIEW: "members.view",
  MEMBERS_ADD: "members.add",
  MEMBERS_REMOVE: "members.remove",
  GROUP_EDIT: "group.edit",
};

/**
 * Flat array of all valid permission strings.
 * Derived from GROUP_PERMISSIONS so it stays in sync automatically.
 */
const VALID_PERMISSIONS = Object.values(GROUP_PERMISSIONS);

/**
 * Default permissions granted to a newly assigned group manager.
 * Managers can be granted additional permissions or have defaults revoked.
 */
export const DEFAULT_MANAGER_PERMISSIONS = [
  GROUP_PERMISSIONS.APPLICATIONS_VIEW,
  GROUP_PERMISSIONS.APPLICATIONS_APPROVE,
  GROUP_PERMISSIONS.APPLICATIONS_REJECT,
  GROUP_PERMISSIONS.MEMBERS_VIEW,
  GROUP_PERMISSIONS.MEMBERS_ADD,
  GROUP_PERMISSIONS.MEMBERS_REMOVE,
];

/**
 * Check whether a permission string is valid.
 * @param {string} permission
 * @returns {boolean}
 */
export function isValidGroupPermission(permission) {
  return VALID_PERMISSIONS.includes(permission);
}

/**
 * Validate that an array of permissions are all valid.
 * Deduplicates and returns the validated array.
 * @param {string[]} permissions
 * @returns {string[]} validated, deduplicated permissions
 * @throws {Error} if any permission is invalid
 */
export function validateGroupPermissions(permissions) {
  if (!Array.isArray(permissions)) {
    throw new Error("Permissions must be an array");
  }
  const unique = [...new Set(permissions)];
  for (const p of unique) {
    if (!isValidGroupPermission(p)) {
      throw new Error(`Invalid permission: "${p}"`);
    }
  }
  return unique;
}
