/**
 * The teams a person's own entries belong to, for naming them on My card
 * (extracted from `HomeScreen` so the merged view can ask once per club,
 * plan §21 B14.6).
 */
import { useEffect, useMemo, useState } from 'react';
import { collection, documentId, onSnapshot, query, where } from 'firebase/firestore';
import type { ClubPaths, Entry, MemberCohort, Team } from '@obc/shared';
import { db } from '../firebase';

const MAX_TEAM_IDS = 10; // Firestore `in` query cap

export function useEntryTeams(cp: ClubPaths, entries: readonly Entry[], cohort: MemberCohort | undefined): Team[] {
  const teamIds = useMemo(
    () => Array.from(new Set(entries.map((e) => e.teamId).filter((id): id is string => !!id))).slice(0, MAX_TEAM_IDS),
    [entries],
  );
  const teamIdsKey = teamIds.join(',');
  const [teams, setTeams] = useState<Team[]>([]);

  useEffect(() => {
    // App-Store-review cohort partition (plan §8.1, decided 2026-09-05): these
    // are always the caller's own teams (from their own entries' `teamId`),
    // so their cohort always equals the caller's — but the `teams` rule still
    // requires `resource.data.cohort == callerCohort()` to be provable from
    // the query itself, so this filter is added defensively even though it
    // can never actually exclude a result.
    if (teamIds.length === 0 || !cohort) {
      setTeams([]);
      return;
    }
    const q = query(collection(db, cp.teams()), where(documentId(), 'in', teamIds), where('cohort', '==', cohort));
    return onSnapshot(
      q,
      (snap) => setTeams(snap.docs.map((d) => d.data() as Team)),
      () => setTeams([]),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [teamIdsKey, cohort, cp]);

  return teams;
}
