/**
 * One club's "my invites" for one member (plan Phase 3b; §21 B14.6): pending
 * invites to and from them, and the last 10 resolved in either direction.
 * `InvitesProvider` uses it once per club the person belongs to.
 */
import { useEffect, useMemo, useState } from 'react';
import { collection, limit, onSnapshot, orderBy, query, where } from 'firebase/firestore';
import { type ClubPaths, type Invite } from '@obc/shared';
import { db } from '../firebase';

const RESOLVED_STATUSES = ['accepted', 'declined', 'expired', 'cancelled'] as const;
export const RESOLVED_LIMIT = 10;

export interface ClubInvites {
  incoming: Invite[];
  outgoing: Invite[];
  /** Last 10 resolved invites in either direction, newest first. */
  resolved: Invite[];
  loading: boolean;
  /** Set when a live subscription failed (e.g. a rules denial): never conflated with "no invites". */
  error: { code: string } | null;
}

export function useClubInvites(cp: ClubPaths, uid: string | null): ClubInvites {
  const [incoming, setIncoming] = useState<Invite[]>([]);
  const [outgoing, setOutgoing] = useState<Invite[]>([]);
  const [resolvedToMe, setResolvedToMe] = useState<Invite[]>([]);
  const [resolvedFromMe, setResolvedFromMe] = useState<Invite[]>([]);
  const [loaded, setLoaded] = useState({ incoming: false, outgoing: false, resolvedToMe: false, resolvedFromMe: false });
  const [error, setError] = useState<{ code: string } | null>(null);

  useEffect(() => {
    if (!uid) {
      setIncoming([]);
      setOutgoing([]);
      setResolvedToMe([]);
      setResolvedFromMe([]);
      setLoaded({ incoming: true, outgoing: true, resolvedToMe: true, resolvedFromMe: true });
      setError(null);
      return;
    }
    setError(null);

    const invites = collection(db, cp.invites());
    const onError = (name: string, key: keyof typeof loaded) => (err: { code: string }) => {
      console.error('subscription_failed', name, err.code);
      setError({ code: err.code });
      setLoaded((l) => ({ ...l, [key]: true }));
    };

    const unsubIncoming = onSnapshot(
      query(invites, where('toMemberId', '==', uid), where('status', '==', 'pending'), orderBy('createdAt', 'desc')),
      (snap) => {
        setIncoming(snap.docs.map((d) => d.data() as Invite));
        setLoaded((l) => ({ ...l, incoming: true }));
      },
      onError('invites_incoming', 'incoming'),
    );

    const unsubOutgoing = onSnapshot(
      query(invites, where('fromMemberId', '==', uid), where('status', '==', 'pending'), orderBy('createdAt', 'desc')),
      (snap) => {
        setOutgoing(snap.docs.map((d) => d.data() as Invite));
        setLoaded((l) => ({ ...l, outgoing: true }));
      },
      onError('invites_outgoing', 'outgoing'),
    );

    const unsubResolvedToMe = onSnapshot(
      query(
        invites,
        where('toMemberId', '==', uid),
        where('status', 'in', [...RESOLVED_STATUSES]),
        orderBy('createdAt', 'desc'),
        limit(RESOLVED_LIMIT),
      ),
      (snap) => {
        setResolvedToMe(snap.docs.map((d) => d.data() as Invite));
        setLoaded((l) => ({ ...l, resolvedToMe: true }));
      },
      onError('invites_resolved_to_me', 'resolvedToMe'),
    );

    const unsubResolvedFromMe = onSnapshot(
      query(
        invites,
        where('fromMemberId', '==', uid),
        where('status', 'in', [...RESOLVED_STATUSES]),
        orderBy('createdAt', 'desc'),
        limit(RESOLVED_LIMIT),
      ),
      (snap) => {
        setResolvedFromMe(snap.docs.map((d) => d.data() as Invite));
        setLoaded((l) => ({ ...l, resolvedFromMe: true }));
      },
      onError('invites_resolved_from_me', 'resolvedFromMe'),
    );

    return () => {
      unsubIncoming();
      unsubOutgoing();
      unsubResolvedToMe();
      unsubResolvedFromMe();
    };
  }, [uid, cp]);

  const resolved = useMemo(
    () =>
      [...resolvedToMe, ...resolvedFromMe]
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .slice(0, RESOLVED_LIMIT),
    [resolvedToMe, resolvedFromMe],
  );

  return useMemo(
    () => ({
      incoming,
      outgoing,
      resolved,
      loading: !loaded.incoming || !loaded.outgoing || !loaded.resolvedToMe || !loaded.resolvedFromMe,
      error,
    }),
    [incoming, outgoing, resolved, loaded, error],
  );
}
