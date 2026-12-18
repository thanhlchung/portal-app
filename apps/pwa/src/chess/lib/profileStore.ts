import { useSyncExternalStore } from "react";
import { createDefaultProfile, parseProfile, type Profile } from "./profile.ts";

const STORAGE_KEY = "chess-tactics:v1";

let current: Profile | undefined;
const listeners = new Set<() => void>();

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function read(): Profile {
  const store = storage();
  if (!store) return createDefaultProfile();
  try {
    const raw = store.getItem(STORAGE_KEY);
    if (!raw) return createDefaultProfile();
    return parseProfile(raw) ?? createDefaultProfile();
  } catch {
    return createDefaultProfile();
  }
}

export function getProfile(): Profile {
  if (!current) current = read();
  return current;
}

function persist(profile: Profile): void {
  const store = storage();
  if (!store) return;
  try {
    store.setItem(STORAGE_KEY, JSON.stringify(profile));
  } catch (error) {
    // A full or unavailable localStorage must not break the in-memory session.
    console.warn("Could not save chess progress locally", error);
  }
}

function emit(): void {
  for (const listener of listeners) listener();
}

export function subscribeProfile(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setProfile(updater: Profile | ((previous: Profile) => Profile)): Profile {
  const previous = getProfile();
  const next = typeof updater === "function" ? updater(previous) : updater;
  current = next;
  persist(next);
  emit();
  return next;
}

export function resetProfileStorage(): Profile {
  current = createDefaultProfile();
  persist(current);
  emit();
  return current;
}

/** Export is the profile itself: every fact lives in this one document. */
export function exportProfileJson(): string {
  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      app: "chess-tactics",
      formatVersion: 1,
      profile: getProfile(),
    },
    null,
    2,
  );
}

export function useProfile(): Profile {
  return useSyncExternalStore(subscribeProfile, getProfile, getProfile);
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key !== STORAGE_KEY) return;
    current = read();
    emit();
  });
}

export { STORAGE_KEY };
