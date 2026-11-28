/**
 * Reads, for each club the person has chosen to show other than the current
 * one, what My card and Calendar need (plan §21 B14.6): that club's
 * published programme and the person's own entries and teams in it.
 *
 * Each such club gets its own small subtree with `ClubContext` pointed at
 * it, so the ordinary single-club code (`ProgrammeProvider`, `useEntriesOf`)
 * does the reading unchanged. The current club is not read again here — the
 * app-level providers already hold it.
 *
 * Nothing is mounted for a one-club person, nor while an admin is acting on
 * behalf of a member: that is about one member of one club, and the merged
 * views then show the current club alone.
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { clubPaths, type ClubId, type Member, type MemberCohort } from '@obc/shared';
import { db } from '../../firebase';
import { useAuth } from '../../auth/useAuth';
import { useEffectiveMember } from '../../admin/useEffectiveMember';
import { ProgrammeProvider } from '../../programme/ProgrammeProvider';
import { useProgramme } from '../../programme/useProgramme';
import { useEntriesOf } from '../../entries/useMyEntries';
import { useEntryTeams } from '../../teams/useEntryTeams';
import { ClubContext } from '../ClubContext';
import { useClub, useClubs } from '../useClub';
import { OtherClubsContext, type ClubCardData } from './OtherClubsContext';

/** The person's own cohort in a club — the `teams` query has to state it (see `useEntryTeams`). */
function useOwnCohort(uid: string): MemberCohort | undefined {
  const cp = useClub();
  const [cohort, setCohort] = useState<MemberCohort | undefined>(undefined);
  useEffect(
    () =>
      onSnapshot(
        doc(db, cp.member(uid)),
        (snap) => setCohort((snap.data() as Member | undefined)?.cohort),
        () => setCohort(undefined),
      ),
    [cp, uid],
  );
  return cohort;
}

/** Inside one other club's subtree: gathers its data and hands it up. Renders nothing. */
function Collector({ uid, onData }: { uid: string; onData: (data: ClubCardData) => void }) {
  const cp = useClub();
  const { years, weekdays, series, sessions, loading: programmeLoading, error: programmeError } = useProgramme();
  const { entries, loading: entriesLoading, error: entriesError } = useEntriesOf(cp, uid);
  const teams = useEntryTeams(cp, entries, useOwnCohort(uid));

  useEffect(() => {
    onData({
      clubId: cp.clubId,
      years,
      weekdays,
      series,
      sessions,
      entries,
      teams,
      loading: programmeLoading || entriesLoading,
      error: programmeError ?? entriesError,
    });
  }, [cp, years, weekdays, series, sessions, entries, teams, programmeLoading, entriesLoading, programmeError, entriesError, onData]);

  return null;
}

function OtherClubSource({ clubId, uid, onData }: { clubId: ClubId; uid: string; onData: (data: ClubCardData) => void }) {
  const cp = useMemo(() => clubPaths(clubId), [clubId]);
  return (
    <ClubContext.Provider value={cp}>
      <ProgrammeProvider>
        <Collector uid={uid} onData={onData} />
      </ProgrammeProvider>
    </ClubContext.Provider>
  );
}

export function OtherClubsProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const actingAs = useEffectiveMember().onBehalfOfMemberId;
  const { currentClubId, shownClubIds } = useClubs();
  const uid = user?.uid ?? null;

  const otherIds = useMemo(
    () => (uid && !actingAs ? shownClubIds.filter((id) => id !== currentClubId) : []),
    [uid, actingAs, shownClubIds, currentClubId],
  );

  const [data, setData] = useState<ReadonlyMap<ClubId, ClubCardData>>(new Map());
  const handleData = useCallback((next: ClubCardData) => {
    setData((prev) => new Map(prev).set(next.clubId, next));
  }, []);

  // Only clubs still being read are offered: one just hidden drops out at
  // once rather than lingering with its last data.
  const value = useMemo(() => {
    const out = new Map<ClubId, ClubCardData>();
    for (const id of otherIds) {
      const d = data.get(id);
      if (d) out.set(id, d);
    }
    return out;
  }, [otherIds, data]);

  return (
    <OtherClubsContext.Provider value={value}>
      {uid && otherIds.map((id) => <OtherClubSource key={id} clubId={id} uid={uid} onData={handleData} />)}
      {children}
    </OtherClubsContext.Provider>
  );
}
