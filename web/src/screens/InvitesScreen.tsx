/**
 * Invites inbox (`/invites`, plan Phase 3b task, deliverable 2). Incoming
 * pending invites (Accept/Decline), outgoing pending invites (Withdraw), and
 * the last 10 resolved invites, read-only. Every mutation goes through
 * `respondToInvite` / `cancelInvite` (plan §3: no client Firestore writes).
 *
 * For someone in several clubs the lists cover all of them (plan §21
 * B14.6), whatever "Clubs shown" says; each row then carries its club's
 * badge and is described from that club's own names, programme and teams,
 * and each action is sent to that club. A one-club person sees no change.
 */
import { useCallback, useMemo, useState } from 'react';
import type { ClubId, Invite, Session } from '@obc/shared';
import { useInvites } from '../invites/useInvites';
import type { ClubInvite } from '../invites/InvitesContext';
import { InviteClubLookup } from '../invites/InviteClubLookup';
import { PENDING_LOOKUP, type InviteLookup } from '../invites/inviteLookup';
import { useEffectiveMember } from '../admin/useEffectiveMember';
import { useClub, useClubs } from '../club/useClub';
import { ClubBadge } from '../components/ClubBadge';
import { useMembersDirectory } from '../members/useMembersDirectory';
import { useProgramme } from '../programme/useProgramme';
import { useTeams } from '../teams/useTeams';
import { cancelInvite, respondToInvite } from '../api';
import { mapActionError } from '../lib/actionErrors';
import type { AppError } from '../firebase';
import { formatDateNZ, formatDateTimeNZ } from '../lib/format';
import { SubscriptionError } from '../components/SubscriptionError';

function scopeLabel(invite: Invite): string {
  if (invite.scope === 'team') {
    const n = invite.sessionIds.length;
    return n > 0 ? `whole series: ${n} session${n === 1 ? '' : 's'}` : 'captaincy offer';
  }
  if (invite.scope === 'series') {
    const n = invite.sessionIds.length;
    return `whole series: ${n} session${n === 1 ? '' : 's'}`;
  }
  const n = invite.sessionIds.length;
  return n > 1 ? `${n} sessions` : 'single session';
}

function datesLabel(invite: Invite, sessions: Session[]): string {
  const dates = invite.sessionIds
    .map((sid) => sessions.find((s) => s.id === sid)?.date)
    .filter((d): d is string => !!d)
    .sort();
  return dates.map(formatDateNZ).join(', ');
}

/**
 * The programme year an invite's sessions belong to, derived from the first
 * session's own date (mirrors `lib/card.ts`'s `entryYear` — never from a
 * `seriesId` lookup). `seriesId` is `${weekday}-${slug(name)}` and can
 * collide across published years (plan §21 B3 id-collision warning), so any
 * `series.find` against the merged multi-year `series` array must be
 * year-qualified with this.
 */
function inviteYear(invite: Invite, sessions: Session[]): number | null {
  const firstSessionId = invite.sessionIds[0];
  const date = firstSessionId ? sessions.find((s) => s.id === firstSessionId)?.date : undefined;
  return date ? Number(date.slice(0, 4)) : null;
}

/** "Team invite from <captain> — <team name> (<series>)" / "<name> wants you to be captain of <team>" (plan §12A.3). */
function inviteHeadline(invite: Invite, look: InviteLookup): string {
  const { nameOf, sessions } = look;
  if (invite.scope === 'team') {
    const team = (invite.teamId ? look.teamName(invite.teamId) : undefined) ?? 'a team';
    if (invite.kind === 'captaincy') {
      return `${nameOf(invite.fromMemberId)} wants you to be captain of ${team}`;
    }
    const year = inviteYear(invite, sessions);
    const sName = invite.seriesId
      ? (look.series.find((s) => s.id === invite.seriesId && (year == null || s.year === year))
          ?.name ?? null)
      : null;
    return `Team invite from ${nameOf(invite.fromMemberId)}—${team}${sName ? ` (${sName})` : ''}`;
  }
  // Sessions booked with them before they joined, now theirs to confirm (plan §21 B15.1).
  if (invite.replacesVisitorId) return `${nameOf(invite.fromMemberId)} booked to play with you before you joined`;
  return `${nameOf(invite.fromMemberId)} invited you`;
}

export function InvitesScreen() {
  const { all, loading, error: subError } = useInvites();
  const { incoming, outgoing, resolved } = all;
  const { nameOf } = useMembersDirectory();
  const { sessions, series } = useProgramme();
  const { teamById } = useTeams();
  const currentClubId = useClub().clubId;
  const { clubs: myClubs } = useClubs();
  const { effectiveMemberId: uid } = useEffectiveMember();

  // The current club is described from what the app already holds; any
  // other club with an invite here gets its own lookup, read on demand.
  const currentLookup = useMemo<InviteLookup>(
    () => ({ nameOf, sessions, series, teamName: (teamId) => teamById(teamId)?.name }),
    [nameOf, sessions, series, teamById],
  );
  const otherClubIds = useMemo(
    () =>
      [...new Set([...incoming, ...outgoing, ...resolved].map((i) => i.clubId))].filter(
        (id) => id !== currentClubId,
      ),
    [incoming, outgoing, resolved, currentClubId],
  );
  const [lookups, setLookups] = useState<ReadonlyMap<ClubId, InviteLookup>>(new Map());
  const handleLookup = useCallback((clubId: ClubId, lookup: InviteLookup) => {
    setLookups((prev) => new Map(prev).set(clubId, lookup));
  }, []);
  const lookupFor = (clubId: ClubId): InviteLookup =>
    clubId === currentClubId ? currentLookup : (lookups.get(clubId) ?? PENDING_LOOKUP);

  // Someone in several clubs sees which club each invite is from.
  const badgeFor = (clubId: ClubId) => {
    if (myClubs.length < 2) return null;
    const club = myClubs.find((c) => c.id === clubId);
    return club ? <ClubBadge club={club} /> : null;
  };
  const keyOf = (item: ClubInvite) => `${item.clubId}/${item.invite.id}`;
  /** `clubId` is sent only for another club's invite; the current club is the callable's default. */
  const inClub = (item: ClubInvite) =>
    item.clubId === currentClubId ? {} : { clubId: item.clubId };

  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorById, setErrorById] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<string | null>(null);

  function setError(id: string, message: string | null) {
    setErrorById((prev) => {
      const next = { ...prev };
      if (message == null) delete next[id];
      else next[id] = message;
      return next;
    });
  }

  async function handleAccept(item: ClubInvite) {
    const { invite } = item;
    const key = keyOf(item);
    setBusyId(key);
    setError(key, null);
    setNotice(null);
    try {
      const result = await respondToInvite({ inviteId: invite.id, accept: true, ...inClub(item) });
      if (result.repeatPartnerWarning) {
        setNotice(
          `You've already played with ${lookupFor(item.clubId).nameOf(invite.fromMemberId)} in this individual series.`,
        );
      }
    } catch (err) {
      setError(key, mapActionError(err as AppError));
    } finally {
      setBusyId(null);
    }
  }

  /** Bookings made before they joined: each can be answered alone, or all confirmed at once. */
  const toConfirm = incoming.filter((item) => item.invite.replacesVisitorId);
  async function handleConfirmAll() {
    setBusyId('all');
    setNotice(null);
    for (const item of toConfirm) {
      const key = keyOf(item);
      setError(key, null);
      try {
        await respondToInvite({ inviteId: item.invite.id, accept: true, ...inClub(item) });
      } catch (err) {
        setError(key, mapActionError(err as AppError));
      }
    }
    setBusyId(null);
  }

  async function handleDecline(item: ClubInvite) {
    const { invite } = item;
    const key = keyOf(item);
    setBusyId(key);
    setError(key, null);
    setNotice(null);
    try {
      await respondToInvite({ inviteId: invite.id, accept: false, ...inClub(item) });
    } catch (err) {
      setError(key, mapActionError(err as AppError));
    } finally {
      setBusyId(null);
    }
  }

  async function handleWithdraw(item: ClubInvite) {
    const { invite } = item;
    const key = keyOf(item);
    setBusyId(key);
    setError(key, null);
    setNotice(null);
    try {
      await cancelInvite({ inviteId: invite.id, ...inClub(item) });
    } catch (err) {
      setError(key, mapActionError(err as AppError));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="stack">
      {uid &&
        otherClubIds.map((id) => (
          <InviteClubLookup key={id} clubId={id} uid={uid} onLookup={handleLookup} />
        ))}
      <div className="card">
        <h1>Invites</h1>
      </div>

      {notice && (
        <div className="card alert-success" role="status">
          {notice}
        </div>
      )}

      {subError && <SubscriptionError resource="invites" />}

      <div className="card">
        <h2>Incoming</h2>
        {loading && <p>Loading…</p>}
        {!loading && incoming.length === 0 && <p className="muted">No invites waiting for you.</p>}
        {!loading && toConfirm.length > 1 && (
          <div className="actions-row">
            <button
              type="button"
              className="button button-primary"
              disabled={busyId != null}
              onClick={() => void handleConfirmAll()}
            >
              {busyId === 'all' ? 'Confirming…' : `Confirm all ${toConfirm.length} booked before you joined`}
            </button>
          </div>
        )}
        {!loading &&
          incoming.map((item) => {
            const { invite } = item;
            const key = keyOf(item);
            const look = lookupFor(item.clubId);
            return (
              <div key={key} className="card">
                <p>
                  <strong>{inviteHeadline(invite, look)}</strong>
                  {invite.scope !== 'team' && <>&mdash;{scopeLabel(invite)}</>}{' '}
                  {badgeFor(item.clubId)}
                </p>
                {invite.sessionIds.length > 0 && (
                  <p className="muted">{datesLabel(invite, look.sessions)}</p>
                )}
                {invite.message && <p>&ldquo;{invite.message}&rdquo;</p>}
                <p className="muted">Expires {formatDateTimeNZ(invite.expiresAt)}</p>
                {errorById[key] && (
                  <div className="alert alert-error" role="alert">
                    {errorById[key]}
                  </div>
                )}
                <div className="actions-row">
                  <button
                    type="button"
                    className="button button-primary"
                    disabled={busyId === key || busyId === 'all'}
                    onClick={() => void handleAccept(item)}
                  >
                    {invite.replacesVisitorId ? 'Confirm' : 'Accept'}
                  </button>
                  <button
                    type="button"
                    className="button button-secondary"
                    disabled={busyId === key || busyId === 'all'}
                    onClick={() => void handleDecline(item)}
                  >
                    Decline
                  </button>
                </div>
              </div>
            );
          })}
      </div>

      <div className="card">
        <h2>Sent</h2>
        {!loading && outgoing.length === 0 && (
          <p className="muted">You have no pending invites out.</p>
        )}
        {!loading &&
          outgoing.map((item) => {
            const { invite } = item;
            const key = keyOf(item);
            const look = lookupFor(item.clubId);
            return (
              <div key={key} className="card">
                <p>
                  Invited <strong>{look.nameOf(invite.toMemberId)}</strong>&mdash;
                  {scopeLabel(invite)} {badgeFor(item.clubId)}
                </p>
                <p className="muted">{datesLabel(invite, look.sessions)}</p>
                {errorById[key] && (
                  <div className="alert alert-error" role="alert">
                    {errorById[key]}
                  </div>
                )}
                <div className="actions-row">
                  <button
                    type="button"
                    className="button button-secondary"
                    disabled={busyId === key || busyId === 'all'}
                    onClick={() => void handleWithdraw(item)}
                  >
                    Withdraw
                  </button>
                </div>
              </div>
            );
          })}
      </div>

      <div className="card">
        <h2>Recently resolved</h2>
        {!loading && resolved.length === 0 && <p className="muted">Nothing yet.</p>}
        {!loading && resolved.length > 0 && (
          <ul className="roster-list">
            {resolved.map((item) => {
              const { invite } = item;
              const look = lookupFor(item.clubId);
              return (
                <li key={keyOf(item)}>
                  {look.nameOf(invite.fromMemberId)} &amp; {look.nameOf(invite.toMemberId)}&mdash;
                  {scopeLabel(invite)}&mdash;
                  <strong>{invite.status}</strong> {badgeFor(item.clubId)}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
