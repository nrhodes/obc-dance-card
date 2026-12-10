import { useEffect, useMemo, useState } from 'react';
import { collection, onSnapshot } from 'firebase/firestore';
import type { MemberInvitation } from '@obc/shared';
import { db } from '../firebase';
import { useClub } from '../club/useClub';
import { isStillOpen } from './status';

/** The open invitations, live. Admins may read the whole collection. */
export function useOpenMemberInvitations(enabled: boolean): { invitations: MemberInvitation[]; error: { code: string } | null } {
  const cp = useClub();
  const [state, setState] = useState<{ clubId: string; invitations: MemberInvitation[]; error: { code: string } | null }>({
    clubId: '',
    invitations: [],
    error: null,
  });

  useEffect(() => {
    if (!enabled) return;
    return onSnapshot(
      collection(db, cp.memberInvitations()),
      (snap) => setState({ clubId: cp.clubId, invitations: snap.docs.map((d) => d.data() as MemberInvitation), error: null }),
      (err) => {
        console.error('subscription_failed', 'admin_member_invitations', err.code);
        setState({ clubId: cp.clubId, invitations: [], error: { code: err.code } });
      },
    );
  }, [cp, enabled]);

  // Fixed for the life of the screen: an invitation running out mid-view is the nightly job's to close.
  const [now] = useState(() => Date.now());

  return useMemo(() => {
    if (!enabled || state.clubId !== cp.clubId) return { invitations: [], error: null };
    return {
      invitations: state.invitations
        .filter((i) => isStillOpen(i, now))
        // Those waiting on the admin first, oldest first.
        .sort((a, b) => Number(!!b.acceptedAt) - Number(!!a.acceptedAt) || a.createdAt.localeCompare(b.createdAt)),
      error: state.error,
    };
  }, [enabled, state, cp.clubId, now]);
}
