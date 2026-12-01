/**
 * Sorting for the management list: three columns, one comparator, no DOM.
 *
 * Kept out of the screen so it can be tested without a browser — the ordering is
 * the whole feature, and "the last column clicked is the one that matters" is
 * easy to get subtly wrong (a stable tie-break, a case-sensitive compare, a
 * descending default applied to text).
 */

export type UserSortKey = "email" | "lastUsed" | "used";
export type SortDirection = "asc" | "desc";

export interface UserSort {
  key: UserSortKey;
  direction: SortDirection;
}

/** One row of `GET /api/admin/users`. */
export interface AdminUser {
  email: string;
  name: string;
  useCount: number;
  firstUsedAt: string;
  lastUsedAt: string;
  isAdmin: boolean;
}

/**
 * Newest activity first: the question this screen answers is "who is still
 * around", so the default is a sort nobody has to ask for.
 */
export const DEFAULT_USER_SORT: UserSort = { key: "lastUsed", direction: "desc" };

/**
 * What a click on a column header does.
 *
 * Re-clicking the active column flips it. A newly chosen column starts in the
 * direction that puts the interesting end first: newest and most-used descending,
 * email ascending (A→Z is what a list of names means).
 */
export function nextSort(current: UserSort, key: UserSortKey): UserSort {
  if (current.key === key) {
    return { key, direction: current.direction === "asc" ? "desc" : "asc" };
  }
  return { key, direction: key === "email" ? "asc" : "desc" };
}

function compareEmail(a: AdminUser, b: AdminUser): number {
  // Case-insensitive and stable: two addresses differing only in case must not
  // look randomly ordered.
  return a.email.localeCompare(b.email, undefined, { sensitivity: "base" });
}

function compareIso(a: string, b: string): number {
  return Date.parse(a) - Date.parse(b);
}

/**
 * Sort a copy of `users`.
 *
 * Ties fall back to **email ascending, regardless of the column's direction**, so
 * the order is deterministic and readable: two people with the same visit count
 * are listed A→Z rather than in an arbitrary (or reversed) order, and neither
 * swaps places between renders.
 */
export function sortUsers(users: readonly AdminUser[], sort: UserSort): AdminUser[] {
  const factor = sort.direction === "asc" ? 1 : -1;
  return [...users].sort((a, b) => {
    let primary: number;
    if (sort.key === "email") primary = compareEmail(a, b);
    else if (sort.key === "used") primary = a.useCount - b.useCount;
    else primary = compareIso(a.lastUsedAt, b.lastUsedAt);

    if (primary !== 0) return primary * factor;
    // Deliberately not multiplied by `factor`: a tie reads A→Z whichever way the
    // column itself is sorted.
    return compareEmail(a, b) || compareIso(a.lastUsedAt, b.lastUsedAt);
  });
}
