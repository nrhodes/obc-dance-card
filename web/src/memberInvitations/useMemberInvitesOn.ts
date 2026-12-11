/**
 * Whether the club being shown lets its members invite people (plan §21
 * B15.1). Read live from the club's own record, so an admin's change shows
 * without a reload. `false` until known and for a club that has not turned
 * it on.
 */
import { useEffect, useState } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { paths, type Club } from '@obc/shared';
import { db } from '../firebase';
import { useClub } from '../club/useClub';

export function useMemberInvitesOn(): boolean {
  const cp = useClub();
  const [state, setState] = useState<{ clubId: string; on: boolean } | null>(null);

  useEffect(() => {
    return onSnapshot(
      doc(db, paths.club(cp.clubId)),
      (snap) => setState({ clubId: cp.clubId, on: (snap.data() as Club | undefined)?.memberInvites === 'approval' }),
      (err) => {
        console.error('subscription_failed', 'club_member_invites', err.code);
        setState({ clubId: cp.clubId, on: false });
      },
    );
  }, [cp]);

  return state?.clubId === cp.clubId ? state.on : false;
}
