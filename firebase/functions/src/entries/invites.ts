/**
 * `sendInvite`, `respondToInvite`, `cancelInvite` (plan §9.2, §9.3). Every
 * pairing write happens inside one transaction via `writePair`, which
 * re-validates `validatePairingGroup` before commit (plan §7).
 */
import { randomUUID } from 'node:crypto';
import { onCall, HttpsError, type CallableRequest } from 'firebase-functions/v2/https';
import type { Transaction } from 'firebase-admin/firestore';
import {
  CancelInviteInputSchema,
  RespondToInviteInputSchema,
  SendInviteInputSchema,
  sessionCutoff,
  type CancelInviteInput,
  type CancelInviteResult,
  type Entry,
  type Invite,
  type Member,
  type RespondToInviteInput,
  type RespondToInviteResult,
  type SendInviteInput,
  type SendInviteResult,
  type Series,
  type Team,
  type Visitor,
  type ClubPaths,
} from '@obc/shared';
import { db } from '../lib/admin.js';
import { audit } from '../lib/audit.js';
import { callableOptions } from '../lib/callable.js';
import { requireMember, resolveActingMember, type ActingMember } from '../lib/context.js';
import { clubOf } from '../lib/clubs.js';
import { assertRateLimit } from '../lib/rateLimit.js';
import { createNotification } from '../notifications/create.js';
import { assertForceAllowed, assertSessionOpen, isFree, loadSession, memberRef, readEntry, repeatPartnerWarning, writePair, type LoadedSession } from './lib.js';
import { parseInput } from '../lib/parseInput.js';
import { deletePromotedVisitorIfUnused, standsWithVisitor } from '../visitors/promotion.js';
import { longDate } from '../email/templates/memberInvitation.js';
import {
  assertTeamValid,
  loadTeam,
  loadTeamEntries,
  loadSeries as loadTeamSeries,
  mergeEntries,
  refreshTeamStatus,
  seriesSessions,
  unlockedSessions,
  writeTeamEntries,
} from '../teams/lib.js';

const MAX_LISTED_CONFLICTS = 10;
const INVITE_SEND_LIMIT = 30;
const INVITE_SEND_WINDOW_SEC = 24 * 3600;
const INVITE_MAX_AGE_MS = 7 * 24 * 3600 * 1000;

/* ---------------------------------- sendInvite ------------------------------- */

/**
 * Every pending invite in which any of `memberIds` is the sender or the
 * recipient — the set an acceptance has to expire. Two equality-only queries
 * (so no composite index is needed) instead of reading every pending invite
 * in the club inside the transaction (security review 2026-11-16, I4).
 */
async function pendingInvitesInvolving(cp: ClubPaths, tx: Transaction, memberIds: string[]): Promise<Invite[]> {
  const ids = [...new Set(memberIds)];
  const [bySender, byRecipient] = await Promise.all([
    tx.get(db.collection(cp.invites()).where('status', '==', 'pending').where('fromMemberId', 'in', ids)),
    tx.get(db.collection(cp.invites()).where('status', '==', 'pending').where('toMemberId', 'in', ids)),
  ]);
  const byId = new Map<string, Invite>();
  for (const d of [...bySender.docs, ...byRecipient.docs]) {
    const invite = d.data() as Invite;
    byId.set(invite.id, invite);
  }
  return [...byId.values()];
}

export async function sendInviteHandler(req: CallableRequest<SendInviteInput>): Promise<SendInviteResult> {
  const input = parseInput(SendInviteInputSchema, req.data);
  const cp = await clubOf(input);
  const caller = await requireMember(req, cp);
  assertForceAllowed(caller, input.force);
  const actor = await resolveActingMember(caller, input.onBehalfOfMemberId);
  const actorName = `${actor.member.firstName} ${actor.member.lastName}`;

  if (input.toMemberId === actor.memberId) {
    throw new HttpsError('invalid-argument', 'You cannot invite yourself.');
  }

  const toSnap = await db.doc(cp.member(input.toMemberId)).get();
  const toMember = toSnap.data() as Member | undefined;
  if (!toMember || !toMember.active) {
    throw new HttpsError('failed-precondition', 'That member is not available to invite.');
  }
  // Review-cohort partition (plan §8.1, decided 2026-09-05): a reviewer must
  // never invite (or be invited by) a real member — display-safe message,
  // never disclosing that cohorts exist.
  if (toMember.cohort !== actor.member.cohort) {
    throw new HttpsError('failed-precondition', 'That member is not available to invite.');
  }

  await assertRateLimit('invites:send', actor.memberId, INVITE_SEND_LIMIT, INVITE_SEND_WINDOW_SEC);

  const invite = await db.runTransaction(async (tx) => {
    let targetSessionIds: string[];
    let seriesId: string | null = null;

    if (input.scope === 'session') {
      targetSessionIds = [input.sessionId!];
    } else {
      const seriesSnap = await tx.get(db.doc(cp.seriesDoc(input.year, input.seriesId!)));
      const series = seriesSnap.data() as Series | undefined;
      if (!series) throw new HttpsError('not-found', 'Series not found.');
      seriesId = series.id;
      targetSessionIds = series.sessionIds;
    }

    const loaded: LoadedSession[] = [];
    for (const sid of targetSessionIds) {
      loaded.push(await loadSession(cp, tx, input.year, sid));
    }

    let target = loaded;
    if (input.scope === 'series') {
      // Series invites silently drop sessions that have already locked
      // (plan design notes); every other precondition below still applies
      // to whatever remains.
      target = loaded.filter((ls) => Date.now() < sessionCutoff(ls.session.date, ls.weekday.startTime).getTime());
      if (target.length === 0) {
        throw new HttpsError('failed-precondition', 'Every session in this series has already started.');
      }
    }

    for (const ls of target) {
      assertSessionOpen(ls.session, ls.weekday, ls.programme, { force: input.force });
    }

    // A series invite fills in around sessions the sender already holds with
    // this same person from before they joined (plan §21 B15.1): those are
    // visitor bookings the new member has been (or was) asked to confirm one
    // by one, so the series invite covers only the rest instead of being
    // refused. Any other commitment on one of the dates still refuses it.
    const bookedAsVisitor =
      input.scope === 'series'
        ? (await tx.get(db.collection(cp.visitors()).where('promotedToMemberId', '==', input.toMemberId))).docs
            .map((d) => d.data() as Visitor)
            .filter((v) => v.createdByMemberId === actor.memberId)
        : [];

    const conflictDates: string[] = [];
    const toInvite: LoadedSession[] = [];
    for (const ls of target) {
      const [fromEntry, toEntry] = [
        await readEntry(cp, tx, ls.session.id, actor.memberId),
        await readEntry(cp, tx, ls.session.id, input.toMemberId),
      ];
      if (isFree(fromEntry) && isFree(toEntry)) toInvite.push(ls);
      else if (isFree(toEntry) && bookedAsVisitor.some((v) => standsWithVisitor(fromEntry, v.id))) continue;
      else conflictDates.push(ls.session.date);
    }
    if (conflictDates.length > 0) {
      throw new HttpsError(
        'failed-precondition',
        `Already committed on: ${conflictDates.slice(0, MAX_LISTED_CONFLICTS).join(', ')}.`,
      );
    }
    if (toInvite.length === 0) {
      throw new HttpsError(
        'failed-precondition',
        `You are already booked with ${toMember.firstName} ${toMember.lastName} for every session in this series.`,
      );
    }
    target = toInvite;

    const targetSessionIdSet = new Set(target.map((ls) => ls.session.id));
    const pendingSnap = await tx.get(
      db
        .collection(cp.invites())
        .where('fromMemberId', '==', actor.memberId)
        .where('toMemberId', '==', input.toMemberId)
        .where('status', '==', 'pending'),
    );
    const hasDuplicate = pendingSnap.docs.some((d) => {
      const existing = d.data() as Invite;
      return existing.sessionIds.some((sid) => targetSessionIdSet.has(sid));
    });
    if (hasDuplicate) {
      throw new HttpsError('failed-precondition', 'You already have a pending invite to that member for one of these sessions.');
    }

    const inviteId = randomUUID();
    const now = new Date().toISOString();
    const first = target[0]!;
    const expiresAt = new Date(
      Math.min(Date.now() + INVITE_MAX_AGE_MS, sessionCutoff(first.session.date, first.weekday.startTime).getTime()),
    ).toISOString();

    const doc: Invite = {
      id: inviteId,
      scope: input.scope,
      year: input.year,
      sessionIds: target.map((ls) => ls.session.id),
      seriesId,
      teamId: null,
      fromMemberId: actor.memberId,
      toMemberId: input.toMemberId,
      status: 'pending',
      createdBy: caller.uid,
      onBehalfBy: actor.onBehalfBy,
      expiresAt,
      message: input.message,
      createdAt: now,
      updatedAt: now,
    };
    tx.set(db.doc(cp.invite(inviteId)), doc);
    return doc;
  });

  if (actor.onBehalfBy) {
    await audit(cp, {
      actorMemberId: actor.onBehalfBy,
      action: 'send_invite_on_behalf',
      targetMemberId: actor.memberId,
      entityRef: cp.invite(invite.id),
    });
    await createNotification(
      actor.memberId,
      'on_behalf_action',
      'An admin sent an invite for you',
      `An admin sent an invite to ${toMember.firstName} ${toMember.lastName} on your behalf.`,
      { inviteId: invite.id },
    );
  }

  await createNotification(
    invite.toMemberId,
    'invite_received',
    'You have a new partner invite',
    `${actorName} would like to play with you.`,
    { inviteId: invite.id, sessionId: invite.sessionIds[0]!, year: String(input.year) },
  );

  return { invite };
}

export const sendInvite = onCall(callableOptions, sendInviteHandler);

/* -------------------------------- respondToInvite ---------------------------- */

export async function respondToInviteHandler(
  req: CallableRequest<RespondToInviteInput>,
): Promise<RespondToInviteResult> {
  const input = parseInput(RespondToInviteInputSchema, req.data);
  const cp = await clubOf(input);
  const caller = await requireMember(req, cp);
  assertForceAllowed(caller, input.force);
  const actor = await resolveActingMember(caller, input.onBehalfOfMemberId);
  const actorName = `${actor.member.firstName} ${actor.member.lastName}`;
  const inviteRef = db.doc(cp.invite(input.inviteId));

  // Team invites (join or captaincy-transfer offers, plan §9.2/§12A.3) have a
  // materially different accept/decline shape — route to that flow entirely
  // separately and leave the pairs flow below untouched. A plain read (not a
  // transaction) is enough to decide which flow applies; if the invite turns
  // out not to exist, the normal flow's own `not-found` below still fires.
  const peekSnap = await inviteRef.get();
  const peek = peekSnap.data() as Invite | undefined;
  if (peek?.scope === 'team') {
    return respondToTeamInviteHandler(cp, input, actor, actorName, inviteRef);
  }

  if (!input.accept) {
    const invite = await db.runTransaction(async (tx) => {
      const snap = await tx.get(inviteRef);
      const inv = snap.data() as Invite | undefined;
      if (!inv) throw new HttpsError('not-found', 'Invite not found.');
      if (inv.toMemberId !== actor.memberId) {
        throw new HttpsError('permission-denied', 'This invite is not addressed to you.');
      }
      if (inv.status !== 'pending') {
        throw new HttpsError('failed-precondition', 'This invite is no longer pending.');
      }
      const now = new Date().toISOString();
      const updated: Invite = { ...inv, status: 'declined', respondedAt: now, updatedAt: now };
      tx.set(inviteRef, updated);
      return updated;
    });

    if (actor.onBehalfBy) {
      await audit(cp, {
        actorMemberId: actor.onBehalfBy,
        action: 'respond_to_invite_on_behalf',
        targetMemberId: actor.memberId,
        entityRef: inviteRef.path,
      });
      await createNotification(
        actor.memberId,
        'on_behalf_action',
        'An admin declined an invite for you',
        'An admin declined a partner invite on your behalf.',
        { inviteId: invite.id },
      );
    }
    await createNotification(
      invite.fromMemberId,
      'invite_declined',
      'Your invite was declined',
      invite.replacesVisitorId
        ? `${actorName} did not confirm ${invite.sessionIds.length === 1 ? 'a session' : 'the sessions'} you booked together. Your booking stays as it is—cancel it if you no longer want it.`
        : `${actorName} declined your invite.`,
      { inviteId: invite.id },
    );
    return { invite, entries: [] };
  }

  // A transaction that throws commits none of its writes (including any
  // `tx.set` called before the throw) — so marking an expired invite as
  // `expired` has to happen in its own transaction, separate from the one
  // that then reports the failure to the caller.
  const expiredJustNow = await db.runTransaction(async (tx) => {
    const snap = await tx.get(inviteRef);
    const inv = snap.data() as Invite | undefined;
    if (!inv) throw new HttpsError('not-found', 'Invite not found.');
    if (inv.toMemberId !== actor.memberId) {
      throw new HttpsError('permission-denied', 'This invite is not addressed to you.');
    }
    if (inv.status !== 'pending') {
      throw new HttpsError('failed-precondition', 'This invite is no longer pending.');
    }
    if (new Date(inv.expiresAt).getTime() < Date.now()) {
      tx.set(inviteRef, { ...inv, status: 'expired', updatedAt: new Date().toISOString() });
      return true;
    }
    return false;
  });
  if (expiredJustNow) {
    throw new HttpsError('failed-precondition', 'This invite has expired.');
  }

  const result = await db.runTransaction(async (tx) => {
    const snap = await tx.get(inviteRef);
    const inv = snap.data() as Invite | undefined;
    if (!inv) throw new HttpsError('not-found', 'Invite not found.');
    if (inv.toMemberId !== actor.memberId) {
      throw new HttpsError('permission-denied', 'This invite is not addressed to you.');
    }
    if (inv.status !== 'pending') {
      throw new HttpsError('failed-precondition', 'This invite is no longer pending.');
    }

    // ---- reads: sessions, members, free-check, repeat-partner, other pending invites ----
    // Confirming bookings made before the member joined (`replacesVisitorId`,
    // plan §21 B15.1): the sender is not free on these sessions, they hold
    // the visitor booking this replaces. And the list is "whatever still
    // stands": a session that has locked, a booking the sender has since
    // cancelled or changed, or a date the new member has since committed
    // elsewhere is left out (and stays exactly as it is) instead of
    // failing the rest.
    const replacing = inv.replacesVisitorId;

    let loaded: LoadedSession[] = [];
    for (const sid of inv.sessionIds) {
      loaded.push(await loadSession(cp, tx, inv.year, sid));
    }
    if (replacing) {
      loaded = loaded.filter((ls) => {
        try {
          assertSessionOpen(ls.session, ls.weekday, ls.programme, { force: input.force });
          return true;
        } catch {
          return false;
        }
      });
    } else {
      for (const ls of loaded) {
        assertSessionOpen(ls.session, ls.weekday, ls.programme, { force: input.force });
      }
    }

    const fromSnap = await tx.get(db.doc(cp.member(inv.fromMemberId)));
    const fromMember = fromSnap.data() as Member | undefined;
    if (!fromMember || !fromMember.active) {
      throw new HttpsError('failed-precondition', 'The sender is no longer an active member.');
    }
    // Review-cohort partition (plan §8.1, decided 2026-09-05): defence in
    // depth — `sendInvite` already enforced this at creation time, but a
    // cohort could in principle change between then and now.
    if (fromMember.cohort !== actor.member.cohort) {
      throw new HttpsError('failed-precondition', 'That member is not available.');
    }
    const toSnap = await tx.get(db.doc(cp.member(actor.memberId)));
    const toMember = toSnap.data() as Member;

    const conflictDates: string[] = [];
    const standing: LoadedSession[] = [];
    for (const ls of loaded) {
      const [fromEntry, toEntry] = [
        await readEntry(cp, tx, ls.session.id, inv.fromMemberId),
        await readEntry(cp, tx, ls.session.id, actor.memberId),
      ];
      if (replacing) {
        if (standsWithVisitor(fromEntry, replacing) && isFree(toEntry)) standing.push(ls);
      } else if (!isFree(fromEntry) || !isFree(toEntry)) {
        conflictDates.push(ls.session.date);
      }
    }
    if (conflictDates.length > 0) {
      throw new HttpsError(
        'failed-precondition',
        `Conflicting session(s): ${conflictDates.slice(0, MAX_LISTED_CONFLICTS).join(', ')}. The invite is still pending.`,
      );
    }
    if (replacing) {
      if (standing.length === 0) {
        throw new HttpsError('failed-precondition', 'This can no longer be confirmed: the session has closed or the booking has changed. You can decline it.');
      }
      loaded = standing;
    }

    const seriesForWarning = loaded.find((ls) => ls.series)?.series ?? null;
    const warning = await repeatPartnerWarning(cp, tx, seriesForWarning, fromMember, toMember);

    const sessionIdSet = new Set(loaded.map((ls) => ls.session.id));
    const toExpire = (await pendingInvitesInvolving(cp, tx, [inv.fromMemberId, actor.memberId])).filter(
      (other) => other.id !== inv.id && other.sessionIds.some((sid) => sessionIdSet.has(sid)),
    );

    // ---- writes ----
    const entries: Entry[] = [];
    for (const ls of loaded) {
      const { entryA, entryB } = await writePair(cp, tx, {
        session: ls.session,
        a: fromMember,
        b: toMember,
        createdBy: actor.memberId,
        onBehalfBy: actor.onBehalfBy,
      });
      entries.push(entryA, entryB);
    }

    const now = new Date().toISOString();
    // For a `replacesVisitorId` invite, the sessions actually confirmed.
    const acceptedInvite: Invite = {
      ...inv,
      sessionIds: loaded.map((ls) => ls.session.id),
      status: 'accepted',
      respondedAt: now,
      updatedAt: now,
    };
    tx.set(inviteRef, acceptedInvite);

    for (const other of toExpire) {
      tx.set(db.doc(cp.invite(other.id)), { ...other, status: 'expired', updatedAt: now });
    }

    return { invite: acceptedInvite, entries, warning, expired: toExpire };
  });

  if (actor.onBehalfBy) {
    await audit(cp, {
      actorMemberId: actor.onBehalfBy,
      action: 'respond_to_invite_on_behalf',
      targetMemberId: actor.memberId,
      entityRef: inviteRef.path,
    });
    await createNotification(
      actor.memberId,
      'on_behalf_action',
      'An admin accepted an invite for you',
      'An admin accepted a partner invite on your behalf.',
      { inviteId: result.invite.id },
    );
  }
  if (result.invite.replacesVisitorId) {
    const n = result.invite.sessionIds.length;
    const bookedDate = result.entries[0]?.date;
    await createNotification(
      result.invite.fromMemberId,
      'invite_accepted',
      n === 1 ? `${actorName} confirmed your booking` : `${actorName} confirmed your bookings`,
      `${actorName} confirmed ${n === 1 ? `${bookedDate ? longDate(bookedDate) : 'the session'}, which` : `${n} sessions`} you booked together. ${n === 1 ? 'It is' : 'They are'} now on both your cards.`,
      { inviteId: result.invite.id },
    );
    // Best effort: the pairings are made; a leftover record harms nothing.
    await deletePromotedVisitorIfUnused(cp, result.invite.replacesVisitorId).catch(() => undefined);
  } else {
    await createNotification(
      result.invite.fromMemberId,
      'invite_accepted',
      'Your invite was accepted',
      `${actorName} accepted your invite.`,
      { inviteId: result.invite.id },
    );
  }
  for (const other of result.expired) {
    await createNotification(
      other.fromMemberId,
      'invite_expired',
      'Your invite expired',
      'The member you invited has already been paired for that session.',
      { inviteId: other.id },
    );
  }

  return { invite: result.invite, entries: result.entries, repeatPartnerWarning: result.warning };
}

export const respondToInvite = onCall(callableOptions, respondToInviteHandler);

/* ----------------------------- respondToInvite (team) ------------------------- */

/**
 * The `scope: 'team'` branch of `respondToInvite` (plan §9.2, §12A.3): a
 * `kind: 'join'` invite (default when absent) adds the invitee to the
 * team's roster for every session still open on the invite; a
 * `kind: 'captaincy'` invite (from `transferCaptaincy`) hands the captain
 * role to the invitee with no roster/entry changes. Routed to from
 * `respondToInviteHandler` before any of the pairs-flow logic runs, so that
 * flow (above) is untouched.
 */
async function respondToTeamInviteHandler(
  cp: ClubPaths,
  input: RespondToInviteInput,
  actor: ActingMember,
  actorName: string,
  inviteRef: FirebaseFirestore.DocumentReference,
): Promise<RespondToInviteResult> {
  if (!input.accept) {
    const invite = await db.runTransaction(async (tx) => {
      const snap = await tx.get(inviteRef);
      const inv = snap.data() as Invite | undefined;
      if (!inv) throw new HttpsError('not-found', 'Invite not found.');
      if (inv.toMemberId !== actor.memberId) {
        throw new HttpsError('permission-denied', 'This invite is not addressed to you.');
      }
      if (inv.status !== 'pending') {
        throw new HttpsError('failed-precondition', 'This invite is no longer pending.');
      }
      const now = new Date().toISOString();
      const updated: Invite = { ...inv, status: 'declined', respondedAt: now, updatedAt: now };
      tx.set(inviteRef, updated);
      return updated;
    });

    if (actor.onBehalfBy) {
      await audit(cp, {
        actorMemberId: actor.onBehalfBy,
        action: 'respond_to_invite_on_behalf',
        targetMemberId: actor.memberId,
        entityRef: inviteRef.path,
      });
      await createNotification(
        actor.memberId,
        'on_behalf_action',
        'An admin declined a team invite for you',
        'An admin declined a team invite on your behalf.',
        { inviteId: invite.id },
      );
    }
    await createNotification(
      invite.fromMemberId,
      'team_member_declined',
      invite.kind === 'captaincy' ? 'Your captaincy offer was declined' : 'A team invite was declined',
      invite.kind === 'captaincy'
        ? `${actorName} declined the captaincy of your team.`
        : `${actorName} declined your team invite.`,
      { inviteId: invite.id, teamId: invite.teamId ?? '' },
    );
    return { invite, entries: [] };
  }

  // Same two-phase expiry pattern as the pairs flow above: marking an
  // already-expired invite `expired` must commit even though reporting the
  // failure to the caller then has to happen in a separate transaction.
  const expiredJustNow = await db.runTransaction(async (tx) => {
    const snap = await tx.get(inviteRef);
    const inv = snap.data() as Invite | undefined;
    if (!inv) throw new HttpsError('not-found', 'Invite not found.');
    if (inv.toMemberId !== actor.memberId) {
      throw new HttpsError('permission-denied', 'This invite is not addressed to you.');
    }
    if (inv.status !== 'pending') {
      throw new HttpsError('failed-precondition', 'This invite is no longer pending.');
    }
    if (new Date(inv.expiresAt).getTime() < Date.now()) {
      tx.set(inviteRef, { ...inv, status: 'expired', updatedAt: new Date().toISOString() });
      return true;
    }
    return false;
  });
  if (expiredJustNow) {
    throw new HttpsError('failed-precondition', 'This invite has expired.');
  }

  const result = await db.runTransaction(async (tx) => {
    const snap = await tx.get(inviteRef);
    const inv = snap.data() as Invite | undefined;
    if (!inv) throw new HttpsError('not-found', 'Invite not found.');
    if (inv.toMemberId !== actor.memberId) {
      throw new HttpsError('permission-denied', 'This invite is not addressed to you.');
    }
    if (inv.status !== 'pending') {
      throw new HttpsError('failed-precondition', 'This invite is no longer pending.');
    }

    const team = await loadTeam(cp, tx, inv.teamId!);
    if (team.status === 'disbanded') {
      throw new HttpsError('failed-precondition', 'This team has been disbanded.');
    }
    // Review-cohort partition (plan §8.1, decided 2026-09-05): defence in
    // depth — `inviteToTeam`/`transferCaptaincy` already enforced this when
    // the invite was created.
    if (team.cohort !== actor.member.cohort) {
      throw new HttpsError('failed-precondition', 'That team is not available.');
    }
    const { series, weekday, programme } = await loadTeamSeries(cp, tx, inv.year, inv.seriesId!);

    if (inv.kind === 'captaincy') {
      const isMember = team.members.some((m) => m.ref.kind === 'member' && m.ref.memberId === actor.memberId);
      if (!isMember) {
        throw new HttpsError('failed-precondition', 'You are no longer a member of this team.');
      }
      const baseline = await loadTeamEntries(cp, tx, team.id);

      const now = new Date().toISOString();
      const updatedTeam: Team = { ...team, captainMemberId: actor.memberId, updatedAt: now };
      updatedTeam.status = refreshTeamStatus(updatedTeam, series);
      tx.set(db.doc(cp.team(team.id)), updatedTeam);
      assertTeamValid(updatedTeam, series, baseline);

      const acceptedInvite: Invite = { ...inv, status: 'accepted', respondedAt: now, updatedAt: now };
      tx.set(inviteRef, acceptedInvite);

      return {
        invite: acceptedInvite,
        entries: [] as Entry[],
        team: updatedTeam as Team | undefined,
        expired: [] as Invite[],
        oldCaptainId: inv.fromMemberId as string | undefined,
      };
    }

    // ---- kind: 'join' (or absent — every pre-existing team invite) ----
    if (team.members.length >= series.teamMax) {
      throw new HttpsError('failed-precondition', 'This team is full.');
    }
    if (team.members.some((m) => m.ref.kind === 'member' && m.ref.memberId === actor.memberId)) {
      throw new HttpsError('failed-precondition', 'You are already on this team.');
    }

    const sessions = await seriesSessions(cp, tx, inv.year, series);
    const byId = new Map(sessions.map((s) => [s.id, s]));
    const invitedSessions = inv.sessionIds.map((sid) => byId.get(sid)).filter((s): s is NonNullable<typeof s> => !!s);
    // Sessions that have since locked are dropped, not treated as a failure
    // (plan design notes: "skip sessions that have since locked").
    const activeSessions = unlockedSessions(invitedSessions, weekday, programme, { force: input.force });
    if (activeSessions.length === 0) {
      throw new HttpsError('failed-precondition', 'Every session on this invite has already started.');
    }

    const existingEntries = new Map<string, Entry | null>();
    const conflicts: string[] = [];
    for (const session of activeSessions) {
      const entry = await readEntry(cp, tx, session.id, actor.memberId);
      if (!isFree(entry)) conflicts.push(session.date);
      existingEntries.set(session.id, entry);
    }
    if (conflicts.length > 0) {
      throw new HttpsError(
        'failed-precondition',
        `Conflicting session(s): ${conflicts.join(', ')}. The invite is still pending.`,
      );
    }

    const activeSessionIdSet = new Set(activeSessions.map((s) => s.id));
    const toExpire = (await pendingInvitesInvolving(cp, tx, [actor.memberId])).filter(
      (other) => other.id !== inv.id && other.sessionIds.some((sid) => activeSessionIdSet.has(sid)),
    );

    const baseline = await loadTeamEntries(cp, tx, team.id);
    const now = new Date().toISOString();
    const wasForming = team.status === 'forming';
    const updatedTeam: Team = {
      ...team,
      members: [...team.members, { ref: memberRef(actor.member), joinedAt: now }],
      updatedAt: now,
    };
    updatedTeam.status = refreshTeamStatus(updatedTeam, series);

    const entries = writeTeamEntries(cp,
      tx,
      updatedTeam,
      activeSessions,
      existingEntries,
      actor.memberId,
      actor.memberId,
      actor.onBehalfBy,
    );
    tx.set(db.doc(cp.team(team.id)), updatedTeam);

    const acceptedInvite: Invite = { ...inv, status: 'accepted', respondedAt: now, updatedAt: now };
    tx.set(inviteRef, acceptedInvite);
    for (const other of toExpire) {
      tx.set(db.doc(cp.invite(other.id)), { ...other, status: 'expired', updatedAt: now });
    }

    assertTeamValid(updatedTeam, series, mergeEntries(baseline, entries));

    return {
      invite: acceptedInvite,
      entries,
      team: (wasForming && updatedTeam.status === 'active' ? updatedTeam : undefined) as Team | undefined,
      expired: toExpire,
      oldCaptainId: undefined as string | undefined,
    };
  });

  if (actor.onBehalfBy) {
    await audit(cp, {
      actorMemberId: actor.onBehalfBy,
      action: 'respond_to_invite_on_behalf',
      targetMemberId: actor.memberId,
      entityRef: inviteRef.path,
    });
    await createNotification(
      actor.memberId,
      'on_behalf_action',
      'An admin accepted a team invite for you',
      'An admin accepted a team invite on your behalf.',
      { inviteId: result.invite.id },
    );
  }

  if (result.invite.kind === 'captaincy') {
    await createNotification(
      result.oldCaptainId!,
      'team_captaincy_transferred',
      'You handed over the captaincy',
      `${actorName} is now the captain of "${result.team?.name ?? 'your team'}".`,
      { teamId: result.invite.teamId ?? '' },
    );
  } else {
    await createNotification(
      result.invite.fromMemberId,
      'team_member_joined',
      'Someone joined your team',
      `${actorName} accepted your team invite.`,
      { inviteId: result.invite.id, teamId: result.invite.teamId ?? '' },
    );
  }
  for (const other of result.expired) {
    await createNotification(
      other.fromMemberId,
      'invite_expired',
      'Your invite expired',
      'The member you invited has already been committed for that session.',
      { inviteId: other.id },
    );
  }

  return { invite: result.invite, entries: result.entries, team: result.team };
}

/* --------------------------------- cancelInvite ------------------------------ */

export async function cancelInviteHandler(req: CallableRequest<CancelInviteInput>): Promise<CancelInviteResult> {
  const input = parseInput(CancelInviteInputSchema, req.data);
  const cp = await clubOf(input);
  const caller = await requireMember(req, cp);
  const actor = await resolveActingMember(caller, input.onBehalfOfMemberId);
  const actorName = `${actor.member.firstName} ${actor.member.lastName}`;
  const inviteRef = db.doc(cp.invite(input.inviteId));

  const invite = await db.runTransaction(async (tx) => {
    const snap = await tx.get(inviteRef);
    const inv = snap.data() as Invite | undefined;
    if (!inv) throw new HttpsError('not-found', 'Invite not found.');
    if (inv.fromMemberId !== actor.memberId) {
      throw new HttpsError('permission-denied', 'This invite was not sent by you.');
    }
    if (inv.status !== 'pending') {
      throw new HttpsError('failed-precondition', 'This invite is no longer pending.');
    }
    const now = new Date().toISOString();
    const updated: Invite = { ...inv, status: 'cancelled', updatedAt: now };
    tx.set(inviteRef, updated);
    return updated;
  });

  if (actor.onBehalfBy) {
    await audit(cp, {
      actorMemberId: actor.onBehalfBy,
      action: 'cancel_invite_on_behalf',
      targetMemberId: actor.memberId,
      entityRef: inviteRef.path,
    });
    await createNotification(
      actor.memberId,
      'on_behalf_action',
      'An admin cancelled an invite for you',
      'An admin cancelled a partner invite you had sent.',
      { inviteId: invite.id },
    );
  }
  await createNotification(
    invite.toMemberId,
    'invite_cancelled',
    'An invite was cancelled',
    `${actorName} cancelled their invite to you.`,
    { inviteId: invite.id },
  );

  return { invite };
}

export const cancelInvite = onCall(callableOptions, cancelInviteHandler);
