/**
 * One club's share of the merged, person-centred views (plan §21 B14.6):
 * its published programme and the person's own entries and teams there.
 */
import { createContext } from 'react';
import type { ClubId, Entry, Series, Session, Team, WeekdayProgramme } from '@obc/shared';

export interface ClubCardData {
  clubId: ClubId;
  /** Published years loaded for this club, newest first. */
  years: number[];
  weekdays: Array<WeekdayProgramme & { year: number }>;
  series: Array<Series & { year: number }>;
  sessions: Array<Session & { year: number }>;
  /** The person's own entries in this club, by date. */
  entries: Entry[];
  teams: Team[];
  loading: boolean;
  error: { code: string } | null;
}

/**
 * Data for the shown clubs OTHER than the current one, keyed by club id.
 * Empty for a one-club person, so nothing extra is read for them.
 */
export const OtherClubsContext = createContext<ReadonlyMap<ClubId, ClubCardData>>(new Map());
