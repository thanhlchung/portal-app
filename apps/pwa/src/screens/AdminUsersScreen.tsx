import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { api, ApiError, unwrap } from "../lib/api";
import { linkProps } from "../lib/router";
import {
  DEFAULT_USER_SORT,
  nextSort,
  sortUsers,
  type AdminUser,
  type UserSort,
  type UserSortKey,
} from "../lib/user-sort";

type UsersPayload = { users: AdminUser[] };

/**
 * `/admin/users` — the portal's management screen, for the owner.
 *
 * It answers one question: **who has used this portal, how often, and when last.**
 * Three sortable columns, nothing else — no delete button, no impersonation, no
 * editing. The list is read-only by design until there is a reason for it not to
 * be.
 *
 * Access is enforced by the API (404 to anyone else) and this screen simply
 * reports what it gets: a 404 renders "not available" rather than pretending to
 * be a permissions screen. That keeps one rule in one place — `src/admin.ts` on
 * the server — instead of a second copy here that can drift.
 */
export default function AdminUsersScreen() {
  const [sort, setSort] = useState<UserSort>(DEFAULT_USER_SORT);

  const usersQuery = useQuery({
    queryKey: ["admin-users"],
    queryFn: async () => unwrap<UsersPayload>(await api.admin.users.$get()),
    retry: false,
  });

  const users = usersQuery.data?.users ?? [];
  const sorted = sortUsers(users, sort);
  const refused = usersQuery.error instanceof ApiError && usersQuery.error.status === 404;

  return (
    <main className="screen">
      <div className="screen-head screen-head--row">
        <div className="screen-head-text">
          <h1 className="screen-title">Users</h1>
          <span className="screen-meta">
            {usersQuery.isPending
              ? "Loading…"
              : refused
                ? "Not available"
                : `${users.length} ${users.length === 1 ? "account has" : "accounts have"} used the portal`}
          </span>
        </div>
        {/*
         * Always present, in every state — including the empty and the error ones:
         * "who is on this list right now" is the question the screen answers, and
         * usage is recorded by other people's requests, so a stale list is the
         * normal case rather than a failure.
         */}
        <button
          className="button button--compact"
          type="button"
          onClick={() => void usersQuery.refetch()}
          disabled={usersQuery.isFetching}
        >
          {usersQuery.isFetching ? "Refreshing…" : "Refresh"}
        </button>
      </div>

      {refused ? (
        <div className="empty">
          <p className="empty-title">This screen isn’t available</p>
          <p className="empty-sub">It exists, but not for this account.</p>
          <a className="button button--compact" {...linkProps("/")}>
            Back to notes
          </a>
        </div>
      ) : usersQuery.isError ? (
        <div className="empty">
          <p className="empty-title">Couldn’t load the list</p>
          <p className="empty-sub">Something went wrong on the way to the server.</p>
          <button
            className="button button--compact"
            type="button"
            onClick={() => void usersQuery.refetch()}
          >
            Try again
          </button>
        </div>
      ) : usersQuery.isPending ? (
        <div className="skeleton-stack" aria-hidden="true">
          <div className="skeleton skeleton-row" />
          <div className="skeleton skeleton-row" />
          <div className="skeleton skeleton-row" />
        </div>
      ) : users.length === 0 ? (
        <div className="empty">
          <p className="empty-title">Nobody yet</p>
          <p className="empty-sub">Usage is recorded the first time someone uses the portal.</p>
        </div>
      ) : (
        <>
          <table className="users-table">
            <thead>
              <tr>
                <SortHeader label="Email" sortKey="email" sort={sort} onSort={setSort} />
                <SortHeader label="Last used" sortKey="lastUsed" sort={sort} onSort={setSort} />
                <SortHeader
                  label="Used"
                  sortKey="used"
                  sort={sort}
                  onSort={setSort}
                  align="right"
                />
              </tr>
            </thead>
            <tbody>
              {sorted.map((user) => (
                <tr key={user.email}>
                  <td className="users-email">
                    <span className="users-address">{user.email}</span>
                    {user.name && user.name !== user.email ? (
                      <span className="users-name">
                        {user.name}
                        {user.isAdmin ? <span className="users-badge">admin</span> : null}
                      </span>
                    ) : user.isAdmin ? (
                      <span className="users-name">
                        <span className="users-badge">admin</span>
                      </span>
                    ) : null}
                  </td>
                  <td
                    className="users-when"
                    // The exact moment, for when "3 days ago" is not precise enough.
                    title={new Date(user.lastUsedAt).toLocaleString()}
                  >
                    {relativeTime(user.lastUsedAt)}
                  </td>
                  <td className="users-count">{user.useCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="board-note">
            A “use” is one visit: activity is counted again after 30 quiet minutes. Times are
            shown in this device’s timezone.
          </p>
        </>
      )}
    </main>
  );
}

function SortHeader({
  label,
  sortKey,
  sort,
  onSort,
  align,
}: {
  label: string;
  sortKey: UserSortKey;
  sort: UserSort;
  onSort: (next: UserSort) => void;
  align?: "right";
}) {
  const active = sort.key === sortKey;
  return (
    <th
      scope="col"
      className={align === "right" ? "users-th users-th--right" : "users-th"}
      // `aria-sort` is only set on the column that is actually sorted, which is
      // what a screen reader announces.
      aria-sort={active ? (sort.direction === "asc" ? "ascending" : "descending") : "none"}
    >
      <button
        type="button"
        className={`users-sort${active ? " is-active" : ""}`}
        onClick={() => onSort(nextSort(sort, sortKey))}
      >
        {label}
        <span className="users-arrow" aria-hidden="true">
          {active ? (sort.direction === "asc" ? "↑" : "↓") : "↕"}
        </span>
      </button>
    </th>
  );
}

const relative = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });

/**
 * "4 minutes ago" / "yesterday" / "3 weeks ago".
 *
 * Same shape as the notes list uses, so two screens do not describe time
 * differently.
 */
function relativeTime(iso: string): string {
  const then = Date.parse(iso);
  if (!Number.isFinite(then)) return "—";
  const seconds = Math.round((then - Date.now()) / 1000);
  const table: [Intl.RelativeTimeFormatUnit, number][] = [
    ["second", 60],
    ["minute", 60],
    ["hour", 24],
    ["day", 7],
    ["week", 4.34],
    ["month", 12],
  ];
  let amount = seconds;
  for (const [unit, size] of table) {
    if (Math.abs(amount) < size) return relative.format(Math.round(amount), unit);
    amount /= size;
  }
  return relative.format(Math.round(amount), "year");
}
