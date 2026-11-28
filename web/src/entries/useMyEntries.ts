/**
 * Shared "my entries" subscription (plan §21 B2/B4), extracted from
 * `HomeScreen` so both "My Dance Card" and the new Calendar screen
 * (`CalendarScreen`) read the exact same live data — one Firestore listener
 * per signed-in session, not two. Behaviour is unchanged from the
 * pre-extraction `HomeScreen` effect: entries where `memberId == X` ordered
 * by `date` (the existing `entries(memberId, date)` index), re-subscribing
 * whenever the effective member changes (plan Phase 6b task deliverable 2:
 * while an admin is acting on behalf of a member, this reads that member's
 * entries instead of the admin's own).
 */
import { useEffect, useState } from 'react';
import { collection, onSnapshot, orderBy, query, where } from 'firebase/firestore';
import { type ClubPaths, type Entry } from '@obc/shared';
import { db } from '../firebase';
import { useEffectiveMember } from '../admin/useEffectiveMember';
import { useClub } from '../club/useClub';

export interface MyEntriesResult {
  entries: Entry[];
  /** True until the first snapshot (or error) for the current effective member has arrived. */
  loading: boolean;
  /** Set when the live subscription failed (e.g. a rules denial) — never conflated with "no entries yet". */
  error: { code: string } | null;
}

export function useMyEntries(): MyEntriesResult {
  const cp = useClub();
  const { effectiveMemberId } = useEffectiveMember();
  return useEntriesOf(cp, effectiveMemberId);
}

/**
 * One person's entries in one named club. `useMyEntries` is this for the
 * current club and the effective member; the merged views (plan §21 B14.6)
 * also call it once per other club the person has chosen to show.
 */
export function useEntriesOf(cp: ClubPaths, memberId: string | null): MyEntriesResult {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<{ code: string } | null>(null);

  useEffect(() => {
    if (!memberId) {
      setEntries([]);
      setLoaded(true);
      return;
    }
    setLoaded(false);
    const q = query(collection(db, cp.entries()), where('memberId', '==', memberId), orderBy('date', 'asc'));
    return onSnapshot(
      q,
      (snap) => {
        setEntries(snap.docs.map((d) => d.data() as Entry));
        setError(null);
        setLoaded(true);
      },
      (err) => {
        console.error('subscription_failed', 'my_entries', err.code);
        setEntries([]);
        setError({ code: err.code });
        setLoaded(true);
      },
    );
  }, [memberId, cp]);

  return { entries, loading: !loaded, error };
}
