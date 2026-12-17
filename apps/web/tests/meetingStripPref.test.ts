import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import {
  loadParticipantsStripHidden,
  saveParticipantsStripHidden,
} from "../src/lib/meetingStripPref.js";

const origLocalStorage = (globalThis as Record<string, unknown>).localStorage;

afterEach(() => {
  if (origLocalStorage === undefined) delete (globalThis as Record<string, unknown>).localStorage;
  else (globalThis as Record<string, unknown>).localStorage = origLocalStorage;
});

test("meetingStripPref persists side strip visibility and safely handles unavailable storage", () => {
  const store = new Map<string, string>();
  (globalThis as Record<string, unknown>).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  };

  assert.equal(loadParticipantsStripHidden(), false);
  saveParticipantsStripHidden(true);
  assert.equal(loadParticipantsStripHidden(), true);
  saveParticipantsStripHidden(false);
  assert.equal(loadParticipantsStripHidden(), false);

  // Graceful fallback when localStorage throws
  (globalThis as Record<string, unknown>).localStorage = {
    getItem: () => {
      throw new Error("denied");
    },
    setItem: () => {
      throw new Error("denied");
    },
    removeItem: () => {
      throw new Error("denied");
    },
  };
  assert.equal(loadParticipantsStripHidden(), false);
  saveParticipantsStripHidden(true);
  assert.equal(loadParticipantsStripHidden(), false);
});
