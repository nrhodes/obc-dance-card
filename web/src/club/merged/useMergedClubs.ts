/**
 * What My card and Calendar show (plan §21 B14.6): one `ClubCardData` per
 * club the person has chosen to show, in their club order. For a one-club
 * person — and while an admin is acting on behalf of a member — that is the
 * current club alone, exactly as before clubs existed.
 */
import { useContext, useMemo } from 'react';
import type { ClubId } from '@obc/shared';
import { AuthContext } from '../../auth/AuthContext';
import { useEffectiveMember } from '../../admin/useEffectiveMember';
import { useProgramme } from '../../programme/useProgramme';
import { useMyEntries } from '../../entries/useMyEntries';
import { useEntryTeams } from '../../teams/useEntryTeams';
import { useClub, useClubs } from '../useClub';
import type { ClubChoice } from '../ClubContext';
import { OtherClubsContext, type ClubCardData } from './OtherClubsContext';

export interface MergedClubs {
  /** The clubs being shown, with their data; never empty. */
  clubs: ClubCardData[];
  /** The current club's data, whether or not it is among those shown. */
  current: ClubCardData;
  /** True when more than one club is in view, i.e. items need a club badge. */
  multi: boolean;
  /** True when the person could show more than one club (so the filter is worth offering). */
  canFilter: boolean;
  loading: boolean;
  error: { code: string } | null;
  /** Name, short name and colour for a club id. */
  labelOf: (clubId: ClubId) => ClubChoice;
}

export function useMergedClubs(): MergedClubs {
  const cp = useClub();
  // Read directly rather than through `useAuth`, which insists on a provider:
  // only the team names on My card need the cohort, and the Calendar does not.
  const member = useContext(AuthContext)?.member;
  const actingAs = useEffectiveMember().onBehalfOfMemberId;
  const { clubs: myClubs, currentClubId, shownClubIds } = useClubs();
  const others = useContext(OtherClubsContext);

  const { years, weekdays, series, sessions, loading: programmeLoading, error: programmeError } = useProgramme();
  const { entries, loading: entriesLoading, error: entriesError } = useMyEntries();
  const teams = useEntryTeams(cp, entries, member?.cohort);

  const current = useMemo<ClubCardData>(
    () => ({
      clubId: cp.clubId,
      years,
      weekdays,
      series,
      sessions,
      entries,
      teams,
      loading: programmeLoading || entriesLoading,
      error: programmeError ?? entriesError,
    }),
    [cp, years, weekdays, series, sessions, entries, teams, programmeLoading, entriesLoading, programmeError, entriesError],
  );

  return useMemo(() => {
    const shown = actingAs ? [currentClubId] : shownClubIds;
    const clubs: ClubCardData[] = [];
    let waiting = false;
    for (const id of shown) {
      if (id === currentClubId) clubs.push(current);
      else if (others.has(id)) clubs.push(others.get(id)!);
      else waiting = true; // chosen, but its first data has not arrived yet
    }
    // A person with no club index yet (or none shown): the current club stands alone.
    if (clubs.length === 0 && !waiting) clubs.push(current);

    const labelOf = (clubId: ClubId): ClubChoice =>
      myClubs.find((c) => c.id === clubId) ?? { id: clubId, name: clubId, shortName: clubId };

    return {
      clubs,
      current,
      multi: clubs.length > 1 || (clubs.length === 1 && clubs[0]!.clubId !== currentClubId) || waiting,
      canFilter: myClubs.length > 1 && !actingAs,
      loading: waiting || clubs.some((c) => c.loading),
      error: clubs.map((c) => c.error).find((e): e is { code: string } => e != null) ?? null,
      labelOf,
    };
  }, [actingAs, currentClubId, shownClubIds, current, others, myClubs]);
}
