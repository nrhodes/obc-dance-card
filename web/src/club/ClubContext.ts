/**
 * The club the app is currently showing (plan §21 B14).
 *
 * Every club-owned Firestore read takes its paths from `useClub()` rather
 * than from a global, so that a screen re-subscribes when the club changes
 * and — from stage 4 — a merged screen can read several clubs side by side.
 *
 * The default context values are the one original club with nothing to
 * choose between, so components and tests work without a provider.
 */
import { createContext } from 'react';
import { DEFAULT_CLUB_ID, clubPaths, type ClubId, type ClubPaths } from '@obc/shared';

export const ClubContext = createContext<ClubPaths>(clubPaths(DEFAULT_CLUB_ID));

/** What the header needs to name the current club and offer the others. */
export interface ClubChoice {
  id: ClubId;
  /** The club's display name, or its id until the club record has loaded. */
  name: string;
  /** For a badge beside one of this club's items; the name (or id) until loaded. */
  shortName: string;
  /** The club's accent colour, `#rrggbb`, when it has one. */
  colour?: string;
}

export interface ClubsState {
  /** The clubs the signed-in person is an active member of. Empty when signed out. */
  clubs: ClubChoice[];
  currentClubId: ClubId;
  selectClub: (clubId: ClubId) => void;
  /**
   * The clubs whose sessions the person-centred screens (My card, Calendar)
   * merge — a subset of `clubs`, in the same order, never empty while the
   * person has a club. A club left out is still reachable through the
   * switcher; it is just not mixed into the merged views.
   */
  shownClubIds: ClubId[];
  /** Show exactly these clubs. Ignored if it would leave none shown. */
  setShownClubs: (shown: ClubId[]) => void;
}

export const ClubsContext = createContext<ClubsState>({
  clubs: [],
  currentClubId: DEFAULT_CLUB_ID,
  selectClub: () => {},
  shownClubIds: [],
  setShownClubs: () => {},
});
