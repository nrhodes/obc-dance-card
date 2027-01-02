/**
 * My Dance Card (`/`, plan Phase 3b task, deliverable 1). Reads the same
 * live entries the Calendar screen does (`useMergedClubs`, which for a
 * one-club person is `useMyEntries` + `useProgramme` as before), then splits
 * them into "upcoming" (grouped by weekday → series, plan §5.4) and a
 * collapsed "Past" (last 10) client-side. A person in several clubs sees
 * the clubs they have chosen to show merged into one card (plan §21 B14.6).
 */
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { todayNZ, type Entry } from '@obc/shared';
import { useAuth } from '../auth/useAuth';
import { useEffectiveMember } from '../admin/useEffectiveMember';
import { formatDateNZ } from '../lib/format';
import { useInvites } from '../invites/useInvites';
import { findClashes, mergeCardGroups, mergePastRows, withOutgoingInvites, type ClubSlice, type MergedCardRow } from '../lib/merged';
import { SubscriptionError } from '../components/SubscriptionError';
import { ClubBadge } from '../components/ClubBadge';
import { ClubFilter } from '../components/ClubFilter';
import { useClub, useClubs } from '../club/useClub';
import { useEntryTeams } from '../teams/useEntryTeams';
import { useMergedClubs } from '../club/merged/useMergedClubs';
import { sessionPath } from '../club/sessionPath';

const PAST_LIMIT = 10;

function entryYear(entry: Entry): number {
  return Number(entry.date.slice(0, 4));
}

export function HomeScreen() {
  const { member } = useAuth();
  // Plan Phase 6b task deliverable 2: while an admin is acting on behalf of
  // a member, "My dance card" shows that member's card instead of the
  // admin's own.
  const { actingAsName } = useEffectiveMember();
  // Plan §21 B14.6: the card merges every club the person has chosen to
  // show. For a one-club person that is their club, and nothing below adds
  // anything to what they saw before clubs existed.
  const { clubs: mergedClubs, current, multi, canFilter, loading, error: entriesError, labelOf } = useMergedClubs();
  const { currentClubId } = useClubs();
  // Team names for the current club's entries; the other clubs bring their own.
  const currentTeams = useEntryTeams(useClub(), current.entries, member?.cohort);
  // A booking made with someone before they joined reads "waiting for them
  // to confirm" until they answer (plan §21 B15.1). These are the signed-in
  // person's own requests, so an admin acting for someone else sees none.
  const { all: allInvites } = useInvites();
  const clubs = useMemo(
    () =>
      withOutgoingInvites(
        mergedClubs.map((c) => (c.clubId === currentClubId ? { ...c, teams: currentTeams } : c)),
        allInvites.outgoing,
      ),
    [mergedClubs, currentClubId, currentTeams, allInvites.outgoing],
  );

  const [pastOpen, setPastOpen] = useState(false);

  const today = todayNZ();
  const { groups, pastRows } = useMemo(() => {
    const upcoming: ClubSlice[] = clubs.map((c) => ({ ...c, entries: c.entries.filter((e) => e.date >= today) }));
    const past: ClubSlice[] = clubs.map((c) => ({ ...c, entries: c.entries.filter((e) => e.date < today) }));
    return {
      groups: mergeCardGroups(upcoming, findClashes(upcoming)),
      pastRows: mergePastRows(past).slice(0, PAST_LIMIT),
    };
  }, [clubs, today]);
  const hasUpcoming = groups.some((g) => g.groups.length > 0);
  const hasClash = groups.some((wd) => wd.groups.some((g) => g.rows.some((r) => r.clash)));
  const linkTo = (row: MergedCardRow) => sessionPath(row.clubId, currentClubId, entryYear(row.entry), row.entry.sessionId);

  return (
    <div className="stack">
      <div className="card">
        <h1>Hello{member ? `, ${member.firstName}` : ''}</h1>
        {actingAsName && <p className="muted">Showing {actingAsName}&apos;s dance card.</p>}
        {canFilter && <ClubFilter />}
      </div>

      <div className="card">
        <h2>My dance card</h2>
        {entriesError && <SubscriptionError resource="your dance card" />}
        {loading && <p>Loading…</p>}
        {!loading && hasClash && (
          <p className="alert alert-error" role="status">
            You are booked at two clubs at the same time. The sessions are marked “Clash” below.
          </p>
        )}
        {!loading && !hasUpcoming && (
          <p className="muted">Nothing on your card yet—open the Programme to sign up.</p>
        )}
        {!loading &&
          groups.map((wd) => (
            <div key={wd.weekday} className="stack">
              <h3>{wd.label}</h3>
              {wd.groups.map((g) => (
                <div key={g.key}>
                  <p className="muted">
                    {g.title}
                    {multi && <ClubBadge club={labelOf(g.clubId)} />}
                  </p>
                  <ul className="roster-list">
                    {g.rows.map((row) => (
                      <CardRowLink key={row.entry.id} row={row} to={linkTo(row)} />
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          ))}
      </div>

      <div className="card">
        <button
          type="button"
          className="button button-link"
          aria-expanded={pastOpen}
          onClick={() => setPastOpen((o) => !o)}
        >
          {pastOpen ? 'Hide past' : 'Show past'}
        </button>
        {pastOpen && (
          <>
            {pastRows.length === 0 && <p className="muted">No past sessions yet.</p>}
            {pastRows.length > 0 && (
              <ul className="roster-list">
                {pastRows.map((row) => (
                  <li key={`${row.clubId}/${row.entry.id}`}>
                    <Link to={linkTo(row)}>
                      {formatDateNZ(row.date)}&mdash;{row.title}&mdash;{row.statusText}
                    </Link>
                    {multi && <ClubBadge club={labelOf(row.clubId)} />}
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>

      <div className="card">
        <p>
          <Link to="/programme">See the full programme</Link>
        </p>
      </div>
    </div>
  );
}

function CardRowLink({ row, to }: { row: MergedCardRow; to: string }) {
  return (
    <li>
      <Link to={to}>
        {formatDateNZ(row.date)}&mdash;{row.statusText}
      </Link>
      {row.isTeam && <span className="badge">Team</span>}
      {row.clash && <span className="clash-pill">Clash</span>}
    </li>
  );
}
