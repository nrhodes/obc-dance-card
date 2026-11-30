/**
 * What the Invites screen needs to describe an invite from a club other
 * than the current one (plan §21 B14.6): that club's member names, its
 * programme (for session dates and series names) and its teams.
 *
 * The screen mounts one of these per other club that actually has an invite
 * to show, so nothing extra is read for a one-club person, nor for a
 * two-club person whose invites are all in the current club.
 */
import { useEffect, useMemo, useState } from 'react';
import { collection, doc, onSnapshot, query, where } from 'firebase/firestore';
import { clubPaths, type ClubId, type ClubPaths, type Member, type MemberCohort, type Team } from '@obc/shared';
import { db } from '../firebase';
import { ClubContext } from '../club/ClubContext';
import { ProgrammeProvider } from '../programme/ProgrammeProvider';
import { useProgramme } from '../programme/useProgramme';
import type { InviteLookup } from './inviteLookup';

/**
 * The person's own member record in the club gives their cohort, which the
 * `members` and `teams` queries must state (plan §8.1); the lists follow.
 */
function useNamesAndTeams(cp: ClubPaths, uid: string): { members: Member[]; teams: Team[]; ready: boolean } {
  const [cohort, setCohort] = useState<MemberCohort | undefined>(undefined);
  const [members, setMembers] = useState<Member[] | null>(null);
  const [teams, setTeams] = useState<Team[] | null>(null);

  useEffect(
    () =>
      onSnapshot(
        doc(db, cp.member(uid)),
        (snap) => setCohort((snap.data() as Member | undefined)?.cohort),
        (err) => console.error('subscription_failed', 'invite_lookup_self', err.code),
      ),
    [cp, uid],
  );

  useEffect(() => {
    if (!cohort) return;
    const unsubMembers = onSnapshot(
      query(collection(db, cp.members()), where('active', '==', true), where('cohort', '==', cohort)),
      (snap) => setMembers(snap.docs.map((d) => d.data() as Member)),
      (err) => {
        console.error('subscription_failed', 'invite_lookup_members', err.code);
        setMembers([]);
      },
    );
    const unsubTeams = onSnapshot(
      query(collection(db, cp.teams()), where('status', 'in', ['forming', 'active']), where('cohort', '==', cohort)),
      (snap) => setTeams(snap.docs.map((d) => d.data() as Team)),
      (err) => {
        console.error('subscription_failed', 'invite_lookup_teams', err.code);
        setTeams([]);
      },
    );
    return () => {
      unsubMembers();
      unsubTeams();
    };
  }, [cp, cohort]);

  return useMemo(
    () => ({ members: members ?? [], teams: teams ?? [], ready: members != null && teams != null }),
    [members, teams],
  );
}

function Collector({
  cp,
  uid,
  onLookup,
}: {
  cp: ClubPaths;
  uid: string;
  onLookup: (clubId: ClubId, lookup: InviteLookup) => void;
}) {
  const { sessions, series, loading: programmeLoading } = useProgramme();
  const { members, teams, ready } = useNamesAndTeams(cp, uid);

  useEffect(() => {
    if (!ready || programmeLoading) return;
    const names = new Map(members.map((m) => [m.id, `${m.firstName} ${m.lastName}`]));
    const teamNames = new Map(teams.map((t) => [t.id, t.name]));
    onLookup(cp.clubId, {
      nameOf: (id) => names.get(id) ?? 'A member',
      sessions,
      series,
      teamName: (id) => teamNames.get(id),
    });
  }, [cp, members, teams, ready, sessions, series, programmeLoading, onLookup]);

  return null;
}

export function InviteClubLookup({
  clubId,
  uid,
  onLookup,
}: {
  clubId: ClubId;
  uid: string;
  onLookup: (clubId: ClubId, lookup: InviteLookup) => void;
}) {
  const cp = useMemo(() => clubPaths(clubId), [clubId]);
  return (
    <ClubContext.Provider value={cp}>
      <ProgrammeProvider>
        <Collector cp={cp} uid={uid} onLookup={onLookup} />
      </ProgrammeProvider>
    </ClubContext.Provider>
  );
}
