import { describe, expect, it } from "vitest";
import { createDefaultProfile, type Profile } from "./profile.ts";
import {
  decideReconcile,
  hasTrainingProgress,
  sameProfile,
} from "./portalReconcile.ts";

function withAttempt(profile: Profile, puzzleId: string): Profile {
  return {
    ...profile,
    attempts: [
      ...profile.attempts,
      {
        id: "attempt-1",
        puzzleId,
        solved: true,
        reason: "solved",
        timeMs: 1000,
        hintsUsed: 0,
        movesPlayed: [],
        createdAt: "2026-05-01T00:00:00.000Z",
        mode: "mixed",
        themes: [],
        puzzleRating: 1200,
        ratingBefore: 1300,
        ratingAfter: 1310,
        ratingDelta: 10,
      },
    ],
  };
}

describe("portal reconciliation", () => {
  it("recognises training progress", () => {
    const empty = createDefaultProfile();
    expect(hasTrainingProgress(empty)).toBe(false);
    expect(hasTrainingProgress(withAttempt(empty, "p1"))).toBe(true);
  });

  it("uploads a fresh account's local document when the server is empty", () => {
    const local = withAttempt(createDefaultProfile(), "p1");
    expect(
      decideReconcile({ local, remote: null, localOwnerId: undefined, accountId: "account-1" }),
    ).toBe("upload-local");
    expect(
      decideReconcile({ local, remote: null, localOwnerId: "account-1", accountId: "account-1" }),
    ).toBe("upload-local");
  });

  it("does not silently push another account's device profile into a fresh account", () => {
    const local = withAttempt(createDefaultProfile(), "p1");
    expect(
      decideReconcile({ local, remote: null, localOwnerId: "other", accountId: "account-1" }),
    ).toBe("conflict");
  });

  it("adopts the account profile when the device has nothing to merge", () => {
    const remote = withAttempt(createDefaultProfile(), "remote-p1");
    expect(
      decideReconcile({
        local: createDefaultProfile(),
        remote,
        localOwnerId: "account-1",
        accountId: "account-1",
      }),
    ).toBe("use-remote");
  });

  it("accepts equal copies and asks when both sides differ", () => {
    const base = createDefaultProfile(new Date("2026-05-01T00:00:00.000Z"));
    const local = withAttempt(base, "p1");
    let remote = withAttempt(base, "p1");
    expect(sameProfile(local, remote)).toBe(true);
    expect(
      decideReconcile({ local, remote, localOwnerId: "account-1", accountId: "account-1" }),
    ).toBe("use-remote");
    remote = withAttempt(remote, "p2");
    expect(
      decideReconcile({ local, remote, localOwnerId: "account-1", accountId: "account-1" }),
    ).toBe("conflict");
  });
});
