import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { clubPaths, type ClubId } from '@obc/shared';
import { useEffectiveMember } from '../admin/useEffectiveMember';
import { InvitesContext, type ClubInvite, type InvitesContextValue } from './InvitesContext';
import { RESOLVED_LIMIT, useClubInvites, type ClubInvites } from './useClubInvites';
import { useClub, useClubs } from '../club/useClub';

/** Reads one other club's invites and hands them up. Renders nothing. */
function OtherClubInvites({
  clubId,
  uid,
  onData,
}: {
  clubId: ClubId;
  uid: string;
  onData: (clubId: ClubId, data: ClubInvites) => void;
}) {
  const cp = useMemo(() => clubPaths(clubId), [clubId]);
  const data = useClubInvites(cp, uid);
  useEffect(() => onData(clubId, data), [clubId, data, onData]);
  return null;
}

export function InvitesProvider({ children }: { children: ReactNode }) {
  const cp = useClub();
  // Plan Phase 6b task deliverable 2: while an admin is acting on behalf of a
  // member, this screen's "my invites" reads that member's invites instead
  // of the admin's own.
  const { effectiveMemberId: uid, onBehalfOfMemberId } = useEffectiveMember();
  const { clubs } = useClubs();

  const current = useClubInvites(cp, uid);

  // Every other club the person belongs to, whether or not it is among the
  // "Clubs shown". None while acting on behalf: that is about one member of
  // one club, and an admin's rights stop at their own club.
  const otherIds = useMemo(
    () => (uid && !onBehalfOfMemberId ? clubs.map((c) => c.id).filter((id) => id !== cp.clubId) : []),
    [uid, onBehalfOfMemberId, clubs, cp],
  );
  const [others, setOthers] = useState<ReadonlyMap<ClubId, ClubInvites>>(new Map());
  const handleData = useCallback((clubId: ClubId, data: ClubInvites) => {
    setOthers((prev) => new Map(prev).set(clubId, data));
  }, []);

  const value = useMemo<InvitesContextValue>(() => {
    const perClub: Array<[ClubId, ClubInvites]> = [[cp.clubId, current]];
    let waiting = false;
    for (const id of otherIds) {
      const d = others.get(id);
      if (d) perClub.push([id, d]);
      else waiting = true;
    }
    const gather = (pick: (d: ClubInvites) => ClubInvites['incoming'], by: 'createdAt' | 'updatedAt'): ClubInvite[] =>
      perClub
        .flatMap(([clubId, d]) => pick(d).map((invite) => ({ clubId, invite })))
        .sort((a, b) => b.invite[by].localeCompare(a.invite[by]));
    return {
      incoming: current.incoming,
      outgoing: current.outgoing,
      resolved: current.resolved,
      all: {
        incoming: gather((d) => d.incoming, 'createdAt'),
        outgoing: gather((d) => d.outgoing, 'createdAt'),
        resolved: gather((d) => d.resolved, 'updatedAt').slice(0, RESOLVED_LIMIT),
      },
      loading: waiting || perClub.some(([, d]) => d.loading),
      error: perClub.map(([, d]) => d.error).find((e): e is { code: string } => e != null) ?? null,
    };
  }, [cp, current, otherIds, others]);

  return (
    <InvitesContext.Provider value={value}>
      {uid && otherIds.map((id) => <OtherClubInvites key={id} clubId={id} uid={uid} onData={handleData} />)}
      {children}
    </InvitesContext.Provider>
  );
}
