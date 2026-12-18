import { useEffect, useRef } from "react";
import type { Profile } from "../lib/profile";
import { formatRating } from "../lib/format";
import { authClient } from "../../lib/auth-client";
import {
  activateSession,
  handleSignedOut,
  markPortalUnavailable,
  resolveConflict,
  useSyncState,
  type SyncConflict,
} from "../lib/portalSync";
import { Modal } from "./Modal";

function progressLine(profile: Profile): string {
  return `Rated ${formatRating(profile.rating.rating)} · ${profile.attempts.length} ${
    profile.attempts.length === 1 ? "attempt" : "attempts"
  } · ${profile.reviews.length} in review`;
}

function ConflictDialog({ conflict, email }: { conflict: SyncConflict; email?: string }) {
  const sync = useSyncState();
  const saving = sync.message === "Saving your choice…";
  const accountLabel = email ?? "your account";
  return (
    <Modal
      open
      title="Choose which progress to keep"
      onClose={() => undefined}
      dismissible={false}
    >
      <div className="sync-conflict">
        <p className="modal-lede">
          This account and this device have different training data. Pick one; the copies are not
          merged automatically.
        </p>
        <div className="sync-options">
          <section className="sync-option" aria-label="Account progress">
            <span className="eyebrow">Account</span>
            <strong>{accountLabel}</strong>
            <p>
              {conflict.remote
                ? progressLine(conflict.remote)
                : "No saved progress yet."}
            </p>
          </section>
          <section className="sync-option" aria-label="This device's progress">
            <span className="eyebrow">This device</span>
            <strong>Local training data</strong>
            <p>{progressLine(conflict.local)}</p>
          </section>
        </div>
        {sync.message && !saving && (
          <p className="callout warning" role="alert">
            {sync.message}
          </p>
        )}
        <div className="modal-actions sync-actions">
          <button
            type="button"
            className="button secondary"
            disabled={saving}
            onClick={() => void resolveConflict("local")}
          >
            {conflict.remote ? "Use this device's progress" : "Import this device's progress"}
          </button>
          <button
            type="button"
            className="button primary"
            disabled={saving}
            onClick={() => void resolveConflict("remote")}
          >
            {conflict.remote ? "Use account progress" : "Start fresh on this account"}
          </button>
        </div>
      </div>
    </Modal>
  );
}

/**
 * Keeps the portal session and the chess document in one place. Sign-in and
 * account management belong to the portal shell; this bridge only runs the
 * profile sync and the conflict prompt for the signed-in portal account.
 */
export function PortalBridge() {
  const { data, isPending, error } = authClient.useSession();
  const sync = useSyncState();
  const lastUserId = useRef<string | null>(null);
  const lastError = useRef<unknown>(null);
  const sessionUserId = data?.user?.id ?? null;
  const sessionEmail = data?.user?.email ?? undefined;

  useEffect(() => {
    if (isPending) return;
    if (sessionUserId) {
      if (lastUserId.current !== sessionUserId) {
        lastUserId.current = sessionUserId;
        lastError.current = null;
        if (sessionEmail) {
          void activateSession({ id: sessionUserId, email: sessionEmail });
        }
      }
      return;
    }
    if (lastUserId.current !== null) {
      lastUserId.current = null;
      handleSignedOut();
      return;
    }
    if (error) {
      if (lastError.current !== error) {
        lastError.current = error;
        markPortalUnavailable();
      }
      return;
    }
    if (lastError.current !== null) {
      lastError.current = null;
      handleSignedOut();
    }
  }, [error, isPending, sessionEmail, sessionUserId]);

  if (sync.phase !== "conflict" || !sync.conflict) return null;
  return <ConflictDialog conflict={sync.conflict} email={sync.email} />;
}
