/**
 * The invitations to join the club that carry the signed-in member's name
 * (plan §21 B15.1). The rules let a member read exactly these, so the query
 * must ask for exactly these.
 */
import { useEffect, useState } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import type { MemberInvitation } from '@obc/shared';
import { db } from '../firebase';
import { useClub } from '../club/useClub';

export interface MyMemberInvitations {
  invitations: MemberInvitation[];
  error: { code: string } | null;
}

export function useMyMemberInvitations(uid: string | null | undefined, enabled: boolean): MyMemberInvitations {
  const cp = useClub();
  const [state, setState] = useState<MyMemberInvitations & { key: string }>({ key: '', invitations: [], error: null });
  const key = uid && enabled ? `${cp.clubId}/${uid}` : '';

  useEffect(() => {
    if (!uid || !enabled) return;
    const key = `${cp.clubId}/${uid}`;
    return onSnapshot(
      query(collection(db, cp.memberInvitations()), where('inviterMemberIds', 'array-contains', uid)),
      (snap) => setState({ key, invitations: snap.docs.map((d) => d.data() as MemberInvitation), error: null }),
      (err) => {
        console.error('subscription_failed', 'my_member_invitations', err.code);
        setState({ key, invitations: [], error: { code: err.code } });
      },
    );
  }, [cp, uid, enabled]);

  return state.key === key && key ? { invitations: state.invitations, error: state.error } : { invitations: [], error: null };
}
