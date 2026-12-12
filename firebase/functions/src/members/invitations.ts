/**
 * Members invite members (plan §21 B15.1): `inviteMember`,
 * `withdrawMemberInvitation`, `decideMemberInvitation`,
 * `respondToMemberInvitation`, `setMemberInvites`, and the helpers the
 * sign-in callables use to recognise an invited address.
 *
 * The rule the whole file serves: a person becomes a member of the club
 * when, and only when, THEY have accepted (which proves the address is
 * theirs) and AN ADMIN has approved (which proves they belong to the club),
 * in either order. Until both have happened they have no account. `joinIfReady`
 * is the one place a membership is created here, and it goes through
 * `provisionMember`, the same path "Add member" and the import use.
 *
 * What an inviter may learn is deliberately small: whether the address is
 * already a member of THIS club (the directory shows that anyway), and that
 * it has already been invited here. Never anything about another club, and
 * never what the invitee went on to tell the club (`MemberInvitationDetails`
 * is admins-only).
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { onCall, HttpsError, type CallableRequest } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import {
  DecideMemberInvitationInputSchema,
  InviteMemberInputSchema,
  RespondToMemberInvitationInputSchema,
  SetMemberInvitesInputSchema,
  WithdrawMemberInvitationInputSchema,
  paths,
  type Club,
  type ClubPaths,
  type CreateVisitorInput,
  type DecideMemberInvitationInput,
  type DecideMemberInvitationResult,
  type EmailSuppression,
  type InviteMemberInput,
  type InviteMemberResult,
  type Member,
  type MemberInvitation,
  type MemberInvitationDetails,
  type MemberInvitationOffer,
  type MemberInvitationTicket,
  type MemberPrivate,
  type RespondToMemberInvitationInput,
  type RespondToMemberInvitationResult,
  type SetMemberInvitesInput,
  type SetMemberInvitesResult,
  type SignUpWithVisitorInput,
  type Visitor,
  type WithdrawMemberInvitationInput,
  type WithdrawMemberInvitationResult,
} from '@obc/shared';
import { auth, db } from '../lib/admin.js';
import { audit } from '../lib/audit.js';
import { callableOptions } from '../lib/callable.js';
import { allClubs, clubName, clubOf, clubRecord, clubWebAddress, forgetClubCache } from '../lib/clubs.js';
import { requireAdmin, requireMember } from '../lib/context.js';
import { logger } from '../lib/logger.js';
import { parseInput } from '../lib/parseInput.js';
import { assertRateLimit } from '../lib/rateLimit.js';
import { EMAIL_SECRETS } from '../lib/secrets.js';
import { provisionMember } from '../admin/provisionMember.js';
import { getEmailProvider } from '../email/provider.js';
import { clubEmail } from '../email/clubSender.js';
import type { EmailContent } from '../email/templates/loginCode.js';
import {
  memberInvitationClosedEmail,
  memberInvitationEmail,
  memberJoinedEmail,
} from '../email/templates/memberInvitation.js';
import { createNotification } from '../notifications/create.js';
import { promoteVisitorsForNewMember, startConfirmClocks } from '../visitors/promotion.js';
import { signUpWithVisitorHandler } from '../visitors/signUp.js';
import { createVisitorHandler } from '../visitors/visitors.js';

/** New invitations one member may send in a day. */
export const INVITES_PER_DAY = 5;
/** Open invitations one member may have their name on at once. */
export const MAX_OPEN_PER_MEMBER = 20;
/** An unanswered invitation lapses after this; acceptance restarts it. */
export const EXPIRY_DAYS = 30;
const TICKET_TTL_MS = 15 * 60_000;
const DAY_MS = 24 * 3600 * 1000;

const NOT_OPEN_MESSAGE = 'This invitation is no longer open.';

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function expiryFrom(nowMs: number): string {
  return new Date(nowMs + EXPIRY_DAYS * DAY_MS).toISOString();
}

/** Open, and not past its expiry (the nightly job may not have closed it yet). */
export function isOpen(invitation: MemberInvitation, nowMs: number = Date.now()): boolean {
  return invitation.status === 'open' && new Date(invitation.expiresAt).getTime() > nowMs;
}

function fullName(person: { firstName: string; lastName: string }): string {
  return `${person.firstName} ${person.lastName}`.trim();
}

/* ------------------------------ suppression ------------------------------- */

/** "Don't email me again": no invitation emails to this address, from any club. */
export async function isSuppressed(emailLower: string): Promise<boolean> {
  return (await db.doc(paths.emailSuppression(sha256(emailLower))).get()).exists;
}

async function suppress(emailLower: string): Promise<void> {
  const id = sha256(emailLower);
  const doc: EmailSuppression = { id, createdAt: new Date().toISOString() };
  await db.doc(paths.emailSuppression(id)).set(doc);
}

/** A mail failure must never undo, or turn into an error for, what has already been saved. */
async function sendQuietly(club: Club, to: string, content: EmailContent, kind: string): Promise<void> {
  try {
    await getEmailProvider().send(clubEmail(club, to, content));
  } catch {
    logger.warn('member_invitation_email_failed', { kind });
  }
}

/* --------------------------- lookups by address --------------------------- */

export interface OpenInvitation {
  cp: ClubPaths;
  invitation: MemberInvitation;
}

/** Every open invitation to this address, in any active club. */
export async function openInvitationsFor(emailLower: string): Promise<OpenInvitation[]> {
  const out: OpenInvitation[] = [];
  for (const cp of await allClubs()) {
    const snap = await db
      .collection(cp.memberInvitations())
      .where('emailLower', '==', emailLower)
      .where('status', '==', 'open')
      .get();
    for (const doc of snap.docs) {
      const invitation = doc.data() as MemberInvitation;
      if (isOpen(invitation)) out.push({ cp, invitation });
    }
  }
  return out;
}

async function memberNames(cp: ClubPaths, memberIds: readonly string[]): Promise<string[]> {
  const names: string[] = [];
  for (const id of memberIds) {
    const member = (await db.doc(cp.member(id)).get()).data() as Member | undefined;
    if (member) names.push(fullName(member));
  }
  return names;
}

/** Those invitations as the invited person may see them: the club and who invited them. */
export async function offersFor(open: readonly OpenInvitation[]): Promise<MemberInvitationOffer[]> {
  const offers: MemberInvitationOffer[] = [];
  for (const { cp, invitation } of open) {
    const club = await clubRecord(cp);
    offers.push({
      clubId: cp.clubId,
      invitationId: invitation.id,
      clubName: club.name,
      webAddress: clubWebAddress(club),
      inviterNames: await memberNames(cp, invitation.inviterMemberIds),
      firstName: invitation.firstName,
      lastName: invitation.lastName,
      state: invitation.acceptedAt ? 'waitingForClub' : 'toAnswer',
    });
  }
  return offers;
}

/** A ticket for someone who has just proved (by code) that the address is theirs. Only its hash is stored. */
export async function issueInvitationTicket(emailLower: string): Promise<string> {
  const ticket = randomBytes(32).toString('hex');
  const now = Date.now();
  const doc: MemberInvitationTicket = {
    id: sha256(ticket),
    emailLower,
    expiresAt: new Date(now + TICKET_TTL_MS).toISOString(),
    createdAt: new Date(now).toISOString(),
  };
  await db.doc(paths.memberInvitationTicket(doc.id)).set(doc);
  return ticket;
}

async function emailForTicket(ticket: string): Promise<string | undefined> {
  const doc = (await db.doc(paths.memberInvitationTicket(sha256(ticket))).get()).data() as MemberInvitationTicket | undefined;
  if (!doc || new Date(doc.expiresAt).getTime() <= Date.now()) return undefined;
  return doc.emailLower;
}

/* ------------------------------ notifications ----------------------------- */

async function adminIds(cp: ClubPaths): Promise<string[]> {
  const snap = await db.collection(cp.members()).where('role', '==', 'admin').where('active', '==', true).get();
  return snap.docs.map((d) => d.id);
}

async function notifyAll(
  memberIds: readonly string[],
  type: Parameters<typeof createNotification>[1],
  title: string,
  body: string,
  data: Record<string, string>,
): Promise<void> {
  for (const id of memberIds) await createNotification(id, type, title, body, data);
}

/* -------------------------------- joining --------------------------------- */

/**
 * Makes the person a member if, and only if, the invitation is open and has
 * BOTH an acceptance and an approval. Claims the invitation first (so two
 * racing callers cannot both proceed), then provisions; if provisioning
 * fails the claim is released and the error surfaces.
 *
 * `emailNewMember` is false when the person's own acceptance completed it:
 * they are told on screen and signed straight in.
 */
async function joinIfReady(
  cp: ClubPaths,
  invitationId: string,
  opts: { emailNewMember: boolean },
): Promise<{ memberId: string; invitation: MemberInvitation } | null> {
  const ref = db.doc(cp.memberInvitation(invitationId));
  const detailsRef = db.doc(cp.memberInvitationDetails(invitationId));

  const claimed = await db.runTransaction(async (tx) => {
    const invitation = (await tx.get(ref)).data() as MemberInvitation | undefined;
    const details = (await tx.get(detailsRef)).data() as MemberInvitationDetails | undefined;
    if (!invitation || !isOpen(invitation) || !invitation.acceptedAt || !invitation.approvedAt) return null;
    if (!details?.accepted || !details.approved) return null;
    const now = new Date().toISOString();
    tx.update(ref, { status: 'joined', closedAt: now, updatedAt: now });
    return { invitation, accepted: details.accepted, approved: details.approved };
  });
  if (!claimed) return null;

  const { invitation, accepted, approved } = claimed;
  let memberId: string;
  try {
    const result = await provisionMember(cp, {
      firstName: accepted.firstName,
      lastName: accepted.lastName,
      emailLower: invitation.emailLower,
      phone: accepted.phone ?? '',
      grade: approved.grade ?? accepted.grade,
    });
    memberId = result.memberId!;
  } catch (err) {
    await ref.update({ status: 'open', closedAt: FieldValue.delete(), updatedAt: new Date().toISOString() });
    logger.error('member_invitation_join_failed', {});
    throw err;
  }

  const now = new Date().toISOString();
  if (accepted.nzbNumber) {
    await db.doc(cp.member(memberId)).set({ nzbNumber: accepted.nzbNumber, updatedAt: now }, { merge: true });
  }
  await ref.update({ memberId, updatedAt: now });

  // A session an inviter booked with them as a visitor stays a visitor
  // booking (the new member has accepted nothing yet, invariant I2); the
  // inviter is told to invite them (plan §12.5).
  await promoteVisitorsForNewMember(cp, memberId, invitation.emailLower, approved.by);

  await audit(cp, {
    actorMemberId: approved.by,
    action: 'member_joined_by_invitation',
    targetMemberId: memberId,
    entityRef: cp.memberInvitation(invitationId),
    detail: { inviters: invitation.inviterMemberIds.length },
  });

  const name = fullName(accepted);
  const club = await clubRecord(cp);
  await notifyAll(
    invitation.inviterMemberIds,
    'member_invitation_joined',
    `${name} has joined`,
    `${name} has joined ${club.name}—you can now invite them to play.`,
    { clubId: cp.clubId, invitationId, memberId },
  );

  const webAddress = clubWebAddress(club);
  if (opts.emailNewMember && webAddress) {
    await sendQuietly(club, invitation.emailLower, memberJoinedEmail({ clubName: club.name, webAddress }), 'joined');
  }

  return { memberId, invitation: { ...invitation, status: 'joined', closedAt: now, memberId } };
}

/**
 * Closes an open invitation without the person joining: an admin declined,
 * the last inviter withdrew, or it ran out. Every inviter in `tell` is
 * notified; the invitee is emailed only if they had accepted (someone who
 * ignored the invitation hears nothing more about it).
 */
export async function closeInvitation(
  cp: ClubPaths,
  invitationId: string,
  status: 'declinedByAdmin' | 'withdrawn' | 'expired',
  opts: { tell: 'inviters' | 'nobody' },
): Promise<MemberInvitation | null> {
  const ref = db.doc(cp.memberInvitation(invitationId));
  const closed = await db.runTransaction(async (tx) => {
    const invitation = (await tx.get(ref)).data() as MemberInvitation | undefined;
    if (!invitation || invitation.status !== 'open') return null;
    const now = new Date().toISOString();
    tx.update(ref, { status, closedAt: now, updatedAt: now });
    return { ...invitation, status, closedAt: now, updatedAt: now } satisfies MemberInvitation;
  });
  if (!closed) return null;

  const clubRec = await clubRecord(cp);
  const club = clubRec.name;
  if (opts.tell === 'inviters') {
    const name = fullName(closed);
    await notifyAll(
      closed.inviterMemberIds,
      'member_invitation_closed',
      `${name} was not confirmed`,
      status === 'expired'
        ? `Your invitation to ${name} to join ${club} has run out.`
        : `${club} did not confirm ${name} as a member.`,
      { clubId: cp.clubId, invitationId },
    );
  }
  if (closed.acceptedAt) {
    await sendQuietly(clubRec, closed.emailLower, memberInvitationClosedEmail({ clubName: club }), 'closed');
  }
  return closed;
}

/* ------------------------------- inviteMember ----------------------------- */

/** The club must have turned invitations on, and have an address to send people to. */
function assertTakesInvitations(club: Club): string {
  if (club.memberInvites !== 'approval') {
    throw new HttpsError('failed-precondition', `${club.name} does not take invitations from members. Ask a club administrator to add them.`);
  }
  const webAddress = clubWebAddress(club);
  if (!webAddress) {
    throw new HttpsError('failed-precondition', `${club.name} has no web address to send people to yet.`);
  }
  return webAddress;
}

/**
 * Whoever a member invites becomes one of that member's visitors, marked
 * `invitedToJoin`, so the member can book sessions with them straight away
 * (Neil, 2026-12-12): the partner search lists them alongside members. Those
 * bookings are ordinary visitor bookings, which the person is asked to
 * confirm once they have joined (`promoteVisitorsForNewMember`).
 *
 * Best effort: a refusal (the visitor limit) leaves the invitation standing
 * and returns nothing.
 */
async function invitedVisitorId(
  req: CallableRequest<InviteMemberInput>,
  cp: ClubPaths,
  input: InviteMemberInput,
  callerId: string,
): Promise<string | undefined> {
  const mine = await db.collection(cp.visitors()).where('createdByMemberId', '==', callerId).get();
  const existing = mine.docs.map((d) => d.data() as Visitor).find((v) => v.email === input.email);
  if (existing) {
    if (!existing.invitedToJoin) await db.doc(cp.visitor(existing.id)).update({ invitedToJoin: true });
    return existing.id;
  }
  try {
    const created = await createVisitorHandler({
      ...req,
      data: {
        clubId: cp.clubId,
        displayName: `${input.firstName} ${input.lastName}`.slice(0, 80),
        email: input.email,
        // The invitation email already says whatever needs saying.
        courtesyEmails: false,
      },
    } as CallableRequest<CreateVisitorInput>);
    await db.doc(cp.visitor(created.visitor.id)).update({ invitedToJoin: true });
    return created.visitor.id;
  } catch (err) {
    if (err instanceof HttpsError) return undefined;
    throw err;
  }
}

/**
 * "Book them as my partner for this session": booked by the very code "Add a
 * visitor" uses and under its rules. A refusal (session full or locked, the
 * member already booked, the visitor limit) is reported and does not stop
 * the invitation.
 */
async function bookAsVisitor(
  req: CallableRequest<InviteMemberInput>,
  cp: ClubPaths,
  input: InviteMemberInput,
  visitorId: string | undefined,
): Promise<{ booked: boolean; reason?: string; date?: string }> {
  const book = input.book!;
  if (!visitorId) return { booked: false, reason: 'You have reached the limit of visitors for this programme year.' };
  try {
    const signedUp = await signUpWithVisitorHandler({
      ...req,
      data: { clubId: cp.clubId, scope: 'session', year: book.year, sessionId: book.sessionId, visitorId },
    } as CallableRequest<SignUpWithVisitorInput>);
    return { booked: true, date: signedUp.entries[0]?.date };
  } catch (err) {
    if (err instanceof HttpsError) return { booked: false, reason: err.message };
    throw err;
  }
}

export async function inviteMemberHandler(req: CallableRequest<InviteMemberInput>): Promise<InviteMemberResult> {
  const input = parseInput(InviteMemberInputSchema, req.data);
  const cp = await clubOf(input);
  const caller = await requireMember(req, cp);
  if (caller.member.cohort !== 'club') {
    throw new HttpsError('permission-denied', 'Invitations are not available on this account.');
  }
  const club = await clubRecord(cp);
  const webAddress = assertTakesInvitations(club);
  const emailLower = input.email;

  // Someone the club already knows. Only THIS club's record is consulted for
  // the answer: whether the address belongs to a member elsewhere is never
  // revealed, and such a person is invited like anyone else.
  const known = await db.collection(paths.userPrivates()).where('emailLower', '==', emailLower).limit(1).get();
  const existingUid = known.docs[0]?.id;
  if (existingUid) {
    const here = (await db.doc(cp.member(existingUid)).get()).data() as Member | undefined;
    if (here?.active) return { outcome: 'alreadyMember' };
    if (here && !here.erasedAt) {
      // A deactivated member is not emailed: reactivating is the admins' call.
      await assertRateLimit('memberInvite:reactivation', `${cp.clubId}:${caller.uid}`, INVITES_PER_DAY, DAY_MS / 1000);
      await notifyAll(
        await adminIds(cp),
        'member_reactivation_requested',
        'A member asks for a reactivation',
        `${fullName(caller.member)} would like ${fullName(here)} to be reactivated as a member.`,
        { clubId: cp.clubId, memberId: existingUid },
      );
      return { outcome: 'reactivationRequested' };
    }
  }

  const mineSnap = await db.collection(cp.memberInvitations()).where('inviterMemberIds', 'array-contains', caller.uid).get();
  const myOpen = mineSnap.docs.map((d) => d.data() as MemberInvitation).filter((i) => isOpen(i));
  const already = myOpen.find((i) => i.emailLower === emailLower);
  if (already) {
    await invitedVisitorId(req, cp, input, caller.uid);
    return { outcome: 'addedToExisting', invitation: already };
  }
  if (myOpen.length >= MAX_OPEN_PER_MEMBER) {
    throw new HttpsError(
      'resource-exhausted',
      `You have ${MAX_OPEN_PER_MEMBER} invitations waiting. Withdraw one, or wait for some to be answered.`,
    );
  }

  const collection = db.collection(cp.memberInvitations());
  const result = await db.runTransaction(async (tx) => {
    const sameAddress = await tx.get(collection.where('emailLower', '==', emailLower).where('status', '==', 'open'));
    const open = sameAddress.docs.map((d) => d.data() as MemberInvitation).find((i) => isOpen(i));
    const now = new Date().toISOString();
    if (open) {
      // One invitation, several inviters: no second email to the invitee.
      const inviterMemberIds = [...open.inviterMemberIds, caller.uid];
      tx.update(collection.doc(open.id), { inviterMemberIds, updatedAt: now });
      return { outcome: 'addedToExisting' as const, invitation: { ...open, inviterMemberIds, updatedAt: now } };
    }
    const id = randomUUID();
    const invitation: MemberInvitation = {
      id,
      emailLower,
      firstName: input.firstName,
      lastName: input.lastName,
      inviterMemberIds: [caller.uid],
      status: 'open',
      expiresAt: expiryFrom(Date.now()),
      createdAt: now,
      updatedAt: now,
    };
    const details: MemberInvitationDetails = { id, existingUid, updatedAt: now };
    tx.set(collection.doc(id), invitation);
    tx.set(db.doc(cp.memberInvitationDetails(id)), details);
    return { outcome: 'sent' as const, invitation };
  });

  if (result.outcome === 'sent') {
    try {
      await assertRateLimit('memberInvite:daily', `${cp.clubId}:${caller.uid}`, INVITES_PER_DAY, DAY_MS / 1000);
    } catch (err) {
      // Over the daily limit: take the invitation back out; nothing was sent.
      await collection.doc(result.invitation.id).delete();
      await db.doc(cp.memberInvitationDetails(result.invitation.id)).delete();
      if (err instanceof HttpsError && err.code === 'resource-exhausted') {
        throw new HttpsError('resource-exhausted', `You can send ${INVITES_PER_DAY} invitations a day. Try again tomorrow.`);
      }
      throw err;
    }
  }

  let invitation = result.invitation;
  const visitorId = await invitedVisitorId(req, cp, input, caller.uid);
  const booking = input.book ? await bookAsVisitor(req, cp, input, visitorId) : undefined;

  if (result.outcome === 'sent') {
    if (booking?.booked) {
      await collection.doc(invitation.id).update({ bookedSessionId: input.book!.sessionId });
      invitation = { ...invitation, bookedSessionId: input.book!.sessionId };
    }
    await audit(cp, {
      actorMemberId: caller.uid,
      action: 'member_invited',
      entityRef: cp.memberInvitation(invitation.id),
    });
    // Checked last, and silently: the inviter gets the same answer either
    // way, so "Don't email me again" is not something they can detect.
    if (!(await isSuppressed(emailLower))) {
      await sendQuietly(
        club,
        emailLower,
        memberInvitationEmail({
          clubName: club.name,
          webAddress,
          inviterName: fullName(caller.member),
          bookedDate: booking?.booked ? booking.date : undefined,
        }),
        'invitation',
      );
    }
  }

  return {
    outcome: result.outcome,
    invitation,
    ...(booking ? { booking: { booked: booking.booked, ...(booking.reason ? { reason: booking.reason } : {}) } } : {}),
  };
}

export const inviteMember = onCall({ ...callableOptions, secrets: EMAIL_SECRETS }, inviteMemberHandler);

/* -------------------------- withdrawMemberInvitation ----------------------- */

/**
 * An inviter takes their own name off. The invitation carries on while
 * another inviter remains; when the last one withdraws it closes. (An admin
 * who wants an invitation gone declines it.)
 */
export async function withdrawMemberInvitationHandler(
  req: CallableRequest<WithdrawMemberInvitationInput>,
): Promise<WithdrawMemberInvitationResult> {
  const input = parseInput(WithdrawMemberInvitationInputSchema, req.data);
  const cp = await clubOf(input);
  const caller = await requireMember(req, cp);
  const ref = db.doc(cp.memberInvitation(input.invitationId));

  const last = await db.runTransaction(async (tx) => {
    const invitation = (await tx.get(ref)).data() as MemberInvitation | undefined;
    if (!invitation || !invitation.inviterMemberIds.includes(caller.uid)) {
      throw new HttpsError('not-found', 'Invitation not found.');
    }
    if (invitation.status !== 'open') throw new HttpsError('failed-precondition', NOT_OPEN_MESSAGE);
    const remaining = invitation.inviterMemberIds.filter((id) => id !== caller.uid);
    if (remaining.length === 0) return true;
    tx.update(ref, { inviterMemberIds: remaining, updatedAt: new Date().toISOString() });
    return false;
  });

  // The withdrawing inviter does not need telling; an invitee who had
  // accepted does, so they are not left waiting.
  if (last) await closeInvitation(cp, input.invitationId, 'withdrawn', { tell: 'nobody' });
  return { ok: true };
}

export const withdrawMemberInvitation = onCall(
  { ...callableOptions, secrets: EMAIL_SECRETS },
  withdrawMemberInvitationHandler,
);

/* --------------------------- decideMemberInvitation ------------------------ */

/**
 * An admin's yes or no. Approving one that has not been accepted yet means
 * "yes, this is a member": it completes the moment the person accepts.
 */
export async function decideMemberInvitationHandler(
  req: CallableRequest<DecideMemberInvitationInput>,
): Promise<DecideMemberInvitationResult> {
  const input = parseInput(DecideMemberInvitationInputSchema, req.data);
  const cp = await clubOf(input);
  const caller = await requireAdmin(req, cp);
  const ref = db.doc(cp.memberInvitation(input.invitationId));
  const detailsRef = db.doc(cp.memberInvitationDetails(input.invitationId));

  if (!input.approve) {
    const existing = (await ref.get()).data() as MemberInvitation | undefined;
    if (!existing) throw new HttpsError('not-found', 'Invitation not found.');
    const closed = await closeInvitation(cp, input.invitationId, 'declinedByAdmin', { tell: 'inviters' });
    if (!closed) throw new HttpsError('failed-precondition', NOT_OPEN_MESSAGE);
    await audit(cp, {
      actorMemberId: caller.uid,
      action: 'member_invitation_declined',
      entityRef: cp.memberInvitation(input.invitationId),
    });
    return { invitation: closed, joined: false };
  }

  const approved = await db.runTransaction(async (tx) => {
    const invitation = (await tx.get(ref)).data() as MemberInvitation | undefined;
    if (!invitation) throw new HttpsError('not-found', 'Invitation not found.');
    if (!isOpen(invitation)) throw new HttpsError('failed-precondition', NOT_OPEN_MESSAGE);
    if (invitation.approvedAt) throw new HttpsError('failed-precondition', 'This invitation has already been approved.');
    const now = new Date().toISOString();
    tx.update(ref, { approvedAt: now, updatedAt: now });
    tx.set(
      detailsRef,
      { id: invitation.id, approved: { by: caller.uid, ...(input.grade ? { grade: input.grade } : {}) }, updatedAt: now },
      { merge: true },
    );
    return { ...invitation, approvedAt: now, updatedAt: now } satisfies MemberInvitation;
  });

  await audit(cp, {
    actorMemberId: caller.uid,
    action: 'member_invitation_approved',
    entityRef: cp.memberInvitation(input.invitationId),
    detail: { accepted: !!approved.acceptedAt },
  });

  const joined = await joinIfReady(cp, input.invitationId, { emailNewMember: true });
  return { invitation: joined?.invitation ?? approved, joined: !!joined };
}

export const decideMemberInvitation = onCall(
  { ...callableOptions, secrets: EMAIL_SECRETS },
  decideMemberInvitationHandler,
);

/* -------------------------- respondToMemberInvitation ---------------------- */

/**
 * The invitee's own answer. Who they are comes from the ticket
 * `verifyLoginCode` gave them (not signed in: they have no account yet) or
 * from their account (already a member of another club); either way the
 * address must be the one the invitation was sent to.
 */
export async function respondToMemberInvitationHandler(
  req: CallableRequest<RespondToMemberInvitationInput>,
): Promise<RespondToMemberInvitationResult> {
  const input = parseInput(RespondToMemberInvitationInputSchema, req.data);
  const cp = await clubOf(input);

  let emailLower: string | undefined;
  if (input.ticket) {
    emailLower = await emailForTicket(input.ticket);
    if (!emailLower) {
      throw new HttpsError('permission-denied', 'That took a little too long. Enter your email address again for a new code.');
    }
  } else if (req.auth?.uid) {
    emailLower = ((await db.doc(paths.userPrivate(req.auth.uid)).get()).data() as MemberPrivate | undefined)?.emailLower;
  }
  if (!emailLower) throw new HttpsError('unauthenticated', 'Sign in to continue.');
  await assertRateLimit('memberInvite:respond', emailLower, 20, 60 * 60);

  const ref = db.doc(cp.memberInvitation(input.invitationId));
  const detailsRef = db.doc(cp.memberInvitationDetails(input.invitationId));

  await db.runTransaction(async (tx) => {
    const invitation = (await tx.get(ref)).data() as MemberInvitation | undefined;
    // The same answer for "not yours" and "not there": no probing other people's invitations.
    if (!invitation || invitation.emailLower !== emailLower) throw new HttpsError('not-found', 'Invitation not found.');
    if (!isOpen(invitation)) throw new HttpsError('failed-precondition', NOT_OPEN_MESSAGE);
    if (invitation.acceptedAt) throw new HttpsError('failed-precondition', 'You have already answered this invitation.');
    const nowMs = Date.now();
    const now = new Date(nowMs).toISOString();
    if (!input.accept) {
      tx.update(ref, { status: 'declinedByInvitee', closedAt: now, updatedAt: now });
      return;
    }
    // Acceptance restarts the clock: the club now has 30 days to decide.
    tx.update(ref, { acceptedAt: now, expiresAt: expiryFrom(nowMs), updatedAt: now });
    tx.set(
      detailsRef,
      {
        id: invitation.id,
        accepted: {
          firstName: input.firstName!,
          lastName: input.lastName!,
          grade: input.grade!,
          ...(input.phone ? { phone: input.phone } : {}),
          ...(input.nzbNumber ? { nzbNumber: input.nzbNumber } : {}),
        },
        updatedAt: now,
      },
      { merge: true },
    );
  });

  if (input.stopEmails) await suppress(emailLower);
  if (!input.accept) return { outcome: 'declined' };

  const joined = await joinIfReady(cp, input.invitationId, { emailNewMember: false });
  if (joined) {
    // They are here now, so their week to confirm earlier bookings starts.
    await startConfirmClocks(joined.memberId);
    // Someone with no session is signed straight in; someone already signed
    // in simply gains the club.
    return req.auth?.uid
      ? { outcome: 'joined' }
      : { outcome: 'joined', token: await auth.createCustomToken(joined.memberId) };
  }

  const name = `${input.firstName} ${input.lastName}`;
  await notifyAll(
    await adminIds(cp),
    'member_invitation_waiting',
    `${name} is waiting to join`,
    `${name} has accepted an invitation to join ${await clubName(cp)} and is waiting for an administrator to confirm them.`,
    { clubId: cp.clubId, invitationId: input.invitationId },
  );
  return { outcome: 'waiting' };
}

export const respondToMemberInvitation = onCall(
  { ...callableOptions, secrets: EMAIL_SECRETS },
  respondToMemberInvitationHandler,
);

/* ------------------------------ setMemberInvites --------------------------- */

/** One of the club's own admins turns members' invitations on or off. */
export async function setMemberInvitesHandler(req: CallableRequest<SetMemberInvitesInput>): Promise<SetMemberInvitesResult> {
  const input = parseInput(SetMemberInvitesInputSchema, req.data);
  const cp = await clubOf(input);
  const caller = await requireAdmin(req, cp);
  const club = await clubRecord(cp);

  if (input.mode === 'approval' && !clubWebAddress(club)) {
    throw new HttpsError('failed-precondition', `${club.name} needs a web address before members can invite people.`);
  }
  const before = club.memberInvites ?? 'off';
  if (before === input.mode) return { club };

  const now = new Date().toISOString();
  await db.doc(paths.club(cp.clubId)).update({ memberInvites: input.mode, updatedAt: now });
  forgetClubCache();
  await audit(cp, {
    actorMemberId: caller.uid,
    action: 'member_invites_setting_changed',
    before: { memberInvites: before },
    after: { memberInvites: input.mode },
  });
  return { club: { ...club, memberInvites: input.mode, updatedAt: now } };
}

export const setMemberInvites = onCall(callableOptions, setMemberInvitesHandler);

/* ------------------------------- nightly job ------------------------------ */

/** A closed invitation keeps its name and address this long, so an admin can see what happened. */
export const SCRUB_AFTER_DAYS = 30;
/** While an accepted invitation waits for an admin, they are reminded after this many days. */
const ADMIN_REMINDER_DAYS = [7, 21] as const;

export interface MemberInvitationsNightlyResult {
  expired: number;
  reminded: number;
  scrubbed: number;
}

/**
 * One club's nightly pass over its invitations (plan §21 B15.1):
 *  - an open invitation past `expiresAt` closes as `expired`: the inviters
 *    are told, and the person is emailed only if they had accepted;
 *  - an accepted invitation still waiting for an admin earns the admins a
 *    reminder at 7 days and again at 21, each once;
 *  - an invitation closed 30 days ago is scrubbed to the hash of its
 *    address, its inviters and how it ended.
 *
 * The invited person is never reminded of anything: one unsolicited email
 * per person per club is the rule.
 */
export async function runMemberInvitationsNightlyForClub(
  cp: ClubPaths,
  nowMs: number = Date.now(),
): Promise<MemberInvitationsNightlyResult> {
  const result: MemberInvitationsNightlyResult = { expired: 0, reminded: 0, scrubbed: 0 };
  const collection = db.collection(cp.memberInvitations());

  const open = await collection.where('status', '==', 'open').get();
  let admins: string[] | undefined;
  for (const doc of open.docs) {
    const invitation = doc.data() as MemberInvitation;
    if (new Date(invitation.expiresAt).getTime() <= nowMs) {
      if (await closeInvitation(cp, invitation.id, 'expired', { tell: 'inviters' })) result.expired += 1;
      continue;
    }
    if (!invitation.acceptedAt || invitation.approvedAt) continue;
    const waitedDays = (nowMs - new Date(invitation.acceptedAt).getTime()) / DAY_MS;
    const due = ADMIN_REMINDER_DAYS.filter((days) => waitedDays >= days).length;
    if (due <= (invitation.adminRemindersSent ?? 0)) continue;
    // Marked first: a reminder that fails to send is not worth sending twice.
    await doc.ref.update({ adminRemindersSent: due, updatedAt: new Date(nowMs).toISOString() });
    admins ??= await adminIds(cp);
    const name = fullName(invitation);
    await notifyAll(
      admins,
      'member_invitation_waiting',
      `${name} is still waiting to join`,
      `${name} accepted an invitation to join ${await clubName(cp)} ${Math.floor(waitedDays)} days ago and is waiting for an administrator to confirm them.`,
      { clubId: cp.clubId, invitationId: invitation.id },
    );
    result.reminded += 1;
  }

  const cutoff = new Date(nowMs - SCRUB_AFTER_DAYS * DAY_MS).toISOString();
  const closed = await collection.where('closedAt', '<=', cutoff).get();
  for (const doc of closed.docs) {
    const invitation = doc.data() as MemberInvitation;
    if (invitation.scrubbedAt || invitation.status === 'open') continue;
    const now = new Date(nowMs).toISOString();
    const batch = db.batch();
    batch.update(doc.ref, {
      emailLower: '',
      firstName: '',
      lastName: '',
      emailHash: sha256(invitation.emailLower),
      scrubbedAt: now,
      updatedAt: now,
    });
    batch.delete(db.doc(cp.memberInvitationDetails(invitation.id)));
    await batch.commit();
    result.scrubbed += 1;
  }
  return result;
}

/** Every club's pass, then the tickets that have run out (they are person-level, not a club's). */
export async function runMemberInvitationsNightly(nowMs: number = Date.now()): Promise<MemberInvitationsNightlyResult> {
  const total: MemberInvitationsNightlyResult = { expired: 0, reminded: 0, scrubbed: 0 };
  for (const cp of await allClubs()) {
    const one = await runMemberInvitationsNightlyForClub(cp, nowMs);
    total.expired += one.expired;
    total.reminded += one.reminded;
    total.scrubbed += one.scrubbed;
  }
  const stale = await db
    .collection(paths.memberInvitationTickets())
    .where('expiresAt', '<=', new Date(nowMs).toISOString())
    .get();
  await Promise.all(stale.docs.map((d) => d.ref.delete()));
  logger.info('member_invitations_nightly', { ...total, ticketsDeleted: stale.size });
  return total;
}

/** 03:45 Pacific/Auckland daily, after `purgeExpired` (03:30). */
export const memberInvitationsNightly = onSchedule(
  { schedule: '45 3 * * *', timeZone: 'Pacific/Auckland', region: 'australia-southeast1', secrets: EMAIL_SECRETS },
  async () => {
    await runMemberInvitationsNightly();
  },
);
