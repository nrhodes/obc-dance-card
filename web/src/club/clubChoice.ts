/**
 * Which of a person's clubs to show, and remembering their last choice on
 * this device. Pure helpers, separate from `ClubProvider` so they can be
 * tested without Firebase.
 */
import { DEFAULT_CLUB_ID, type ClubId } from '@obc/shared';

const KEY_PREFIX = 'obc.currentClub.';

/**
 * The club to show: the person's remembered choice when they still belong to
 * it; otherwise the default club when they belong to that; otherwise their
 * first club. With no clubs at all (signed out, or not a member anywhere)
 * the default club stands in — nothing is readable in that state anyway.
 */
export function chooseClub(clubIds: readonly ClubId[], preferred: ClubId | null): ClubId {
  if (preferred && clubIds.includes(preferred)) return preferred;
  if (clubIds.includes(DEFAULT_CLUB_ID)) return DEFAULT_CLUB_ID;
  return clubIds[0] ?? DEFAULT_CLUB_ID;
}

export function readStoredClub(uid: string): ClubId | null {
  try {
    return window.localStorage.getItem(KEY_PREFIX + uid);
  } catch {
    return null; // storage blocked: the choice simply is not remembered
  }
}

export function storeClub(uid: string, clubId: ClubId): void {
  try {
    window.localStorage.setItem(KEY_PREFIX + uid, clubId);
  } catch {
    // storage blocked: the choice lasts for this page load only
  }
}

/* ----------------------- which clubs the merged views show ---------------------- */

const HIDDEN_KEY_PREFIX = 'obc.hiddenClubs.';

/**
 * The clubs to merge into My card and Calendar: every club the person
 * belongs to except the ones they have hidden — but never none. If hiding
 * would leave nothing (they left the only club they kept), all are shown.
 *
 * What is stored is the HIDDEN set, not the shown one, so a club the person
 * joins later appears without their having to find a setting.
 */
export function resolveShownClubs(clubIds: readonly ClubId[], hidden: readonly ClubId[]): ClubId[] {
  const shown = clubIds.filter((id) => !hidden.includes(id));
  return shown.length > 0 ? shown : [...clubIds];
}

/** The hidden set after showing or hiding one club; refuses to hide the last one shown. */
export function withClubShown(
  clubIds: readonly ClubId[],
  hidden: readonly ClubId[],
  clubId: ClubId,
  shown: boolean,
): ClubId[] {
  const current = resolveShownClubs(clubIds, hidden);
  if (shown) return hidden.filter((id) => id !== clubId);
  if (current.length === 1 && current[0] === clubId) return [...hidden];
  // Rebuilt from what is on screen, so a stale stored id (a club since left) is dropped.
  return clubIds.filter((id) => id === clubId || !current.includes(id));
}

export function readHiddenClubs(uid: string): ClubId[] {
  try {
    const raw = window.localStorage.getItem(HIDDEN_KEY_PREFIX + uid);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((v): v is ClubId => typeof v === 'string') : [];
  } catch {
    return []; // storage blocked or corrupt: show everything
  }
}

export function storeHiddenClubs(uid: string, hidden: readonly ClubId[]): void {
  try {
    window.localStorage.setItem(HIDDEN_KEY_PREFIX + uid, JSON.stringify(hidden));
  } catch {
    // storage blocked: the choice lasts for this page load only
  }
}
