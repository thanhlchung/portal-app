/**
 * The three sorts on the management list.
 *
 * The ordering *is* the feature — "sortable columns" with a wrong comparator is
 * worse than no sorting — and none of it needs a browser: one pure function, one
 * state transition.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_USER_SORT,
  nextSort,
  sortUsers,
  type AdminUser,
  type UserSort,
} from "./user-sort";

function user(email: string, useCount: number, lastUsedAt: string): AdminUser {
  return {
    email,
    name: email.split("@")[0] ?? "",
    useCount,
    firstUsedAt: "2026-01-01T00:00:00.000Z",
    lastUsedAt,
    isAdmin: false,
  };
}

const rows: AdminUser[] = [
  user("carol@example.com", 5, "2026-01-03T10:00:00.000Z"),
  user("alice@example.com", 12, "2026-01-01T10:00:00.000Z"),
  user("Bob@example.com", 5, "2026-01-05T10:00:00.000Z"),
];

describe("default sort", () => {
  it("is last used, newest first", () => {
    assert.deepEqual(DEFAULT_USER_SORT, { key: "lastUsed", direction: "desc" });
    assert.deepEqual(
      sortUsers(rows, DEFAULT_USER_SORT).map((row) => row.email),
      ["Bob@example.com", "carol@example.com", "alice@example.com"],
    );
  });
});

describe("clicking a header", () => {
  it("starts a new column in the direction that puts the interesting end first", () => {
    // Text ascends (A to Z); counts and dates descend (most, newest).
    assert.deepEqual(nextSort(DEFAULT_USER_SORT, "email"), { key: "email", direction: "asc" });
    assert.deepEqual(nextSort(DEFAULT_USER_SORT, "used"), { key: "used", direction: "desc" });
    assert.deepEqual(nextSort({ key: "email", direction: "asc" }, "lastUsed"), {
      key: "lastUsed",
      direction: "desc",
    });
  });

  it("flips the direction when the same column is clicked again", () => {
    const once = nextSort(DEFAULT_USER_SORT, "used");
    const twice = nextSort(once, "used");
    assert.deepEqual(once, { key: "used", direction: "desc" });
    assert.deepEqual(twice, { key: "used", direction: "asc" });
  });
});

describe("sorting", () => {
  const sorted = (sort: UserSort): string[] =>
    sortUsers(rows, sort).map((row) => row.email);

  it("sorts email case-insensitively", () => {
    assert.deepEqual(sorted({ key: "email", direction: "asc" }), [
      "alice@example.com",
      "Bob@example.com",
      "carol@example.com",
    ]);
    assert.deepEqual(sorted({ key: "email", direction: "desc" }), [
      "carol@example.com",
      "Bob@example.com",
      "alice@example.com",
    ]);
  });

  it("sorts by count, breaking ties on email so the order is stable", () => {
    // 5, 5, 12 — and the two fives are ordered by email, not by input order.
    assert.deepEqual(sorted({ key: "used", direction: "asc" }), [
      "Bob@example.com",
      "carol@example.com",
      "alice@example.com",
    ]);
    assert.deepEqual(sorted({ key: "used", direction: "desc" }), [
      "alice@example.com",
      "Bob@example.com",
      "carol@example.com",
    ]);
  });

  it("sorts by last used in both directions", () => {
    assert.deepEqual(sorted({ key: "lastUsed", direction: "asc" }), [
      "alice@example.com",
      "carol@example.com",
      "Bob@example.com",
    ]);
  });

  it("does not mutate the list it was given", () => {
    const original = rows.map((row) => row.email);
    sortUsers(rows, { key: "email", direction: "asc" });
    assert.deepEqual(
      rows.map((row) => row.email),
      original,
    );
  });

  it("is idempotent: sorting twice gives the same order", () => {
    const sort: UserSort = { key: "used", direction: "desc" };
    assert.deepEqual(sorted(sort), sorted(sort));
  });
});
