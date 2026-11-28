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

/**
 * The clubs to merge into My card and Calendar: every club the person
 * belongs to except the ones they have hidden — but never none. If hiding
 * would leave nothing (they left the only club they kept), all are shown.
 *
 * What is stored (on the person's account, `users/{uid}.hiddenClubIds`) is
 * the HIDDEN set, not the shown one, so a club the person joins later
 * appears without their having to find a setting.
 */
export function resolveShownClubs(clubIds: readonly ClubId[], hidden: readonly ClubId[]): ClubId[] {
  const shown = clubIds.filter((id) => !hidden.includes(id));
  return shown.length > 0 ? shown : [...clubIds];
}

/**
 * The hidden set that leaves exactly `shown` on screen, or `null` when that
 * would be no club at all — at least one always stays shown. Ids that are
 * not the person's clubs are ignored either way.
 */
export function hiddenForShown(clubIds: readonly ClubId[], shown: readonly ClubId[]): ClubId[] | null {
  if (!clubIds.some((id) => shown.includes(id))) return null;
  return clubIds.filter((id) => !shown.includes(id));
}

/** "All" when every club is shown, otherwise the shown clubs' short names — for the "Clubs shown: …" line. */
export function describeShownClubs(
  clubs: ReadonlyArray<{ id: ClubId; shortName: string }>,
  shownClubIds: readonly ClubId[],
): string {
  const shown = clubs.filter((c) => shownClubIds.includes(c.id));
  return shown.length === clubs.length ? 'All' : shown.map((c) => c.shortName).join(', ');
}
