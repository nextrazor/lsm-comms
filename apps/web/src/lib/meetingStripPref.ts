const PARTICIPANTS_STRIP_HIDDEN_KEY = "lsm_meeting_participants_strip_hidden";

/** Load persisted visibility preference for the meeting side participants strip. */
export function loadParticipantsStripHidden(): boolean {
  try {
    return localStorage.getItem(PARTICIPANTS_STRIP_HIDDEN_KEY) === "1";
  } catch {
    return false;
  }
}

/** Persist visibility preference for the meeting side participants strip. */
export function saveParticipantsStripHidden(hidden: boolean): void {
  try {
    if (hidden) localStorage.setItem(PARTICIPANTS_STRIP_HIDDEN_KEY, "1");
    else localStorage.removeItem(PARTICIPANTS_STRIP_HIDDEN_KEY);
  } catch {
    /* localStorage unavailable */
  }
}
