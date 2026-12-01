/**
 * Who may see the portal's management screens.
 *
 * One list, on the server, and the client never gets a copy: the admin route
 * answers `404` to everyone else and `/api/me` reports `isAdmin`, so hiding the
 * menu item and refusing the data cannot disagree. A client-side email list
 * would be decoration — the enforcement is here.
 *
 * `ADMIN_EMAILS` is comma-separated, compared case-insensitively, and defaults
 * to the portal's owner so a fresh deployment has an administrator without
 * anyone having to remember an environment variable. Empty entries are dropped,
 * which also means setting `ADMIN_EMAILS=` deliberately removes the default.
 */
const DEFAULT_ADMIN_EMAILS = "thanh.l.chung@gmail.com";

export const ADMIN_EMAILS: readonly string[] = (
  process.env.ADMIN_EMAILS ?? DEFAULT_ADMIN_EMAILS
)
  .split(",")
  .map((email) => email.trim().toLowerCase())
  .filter(Boolean);

export function isAdminEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  return ADMIN_EMAILS.includes(email.trim().toLowerCase());
}
