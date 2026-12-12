/**
 * Visitor promotion on member import (plan §12.5, §20 open item 1).
 *
 * Plan §12.5 as written asks for a full rewrite: on import, replace a
 * visitor's `partner` ref on every future entry with a member ref for the
 * newly-imported member, without creating a mirror entry on the new
 * member's card. That shape is deliberately rejected here: a `confirmed`
 * `kind: 'member'` `partner` with no mirrored entry on the other side is
 * exactly the shape `validatePairingGroup` (I2) exists to reject — the new
 * member never accepted anything, so fabricating half of a pairing for them
 * would either violate I2 or require carving out a special case in the one
 * validator every other pairing mutation trusts. §12.5 itself offers this as
 * an explicit fallback ("simpler alternative ... is acceptable if this
 * proves fiddly"), so this file takes it: the visitor pairing is left
 * exactly as it was (still a valid I3 shape), the sponsor is notified to
 * re-invite the new member, and the visitor doc is deleted only once it has
 * no future non-cancelled entries left to denormalise a name for —
 * otherwise it is kept (with `promotedToMemberId` set) purely so existing
 * entries keep rendering a name.
 */
import { randomUUID } from 'node:crypto';
import { FieldValue } from 'firebase-admin/firestore';
import {
  paths,
  todayNZ,
  type ClubPaths,
  type Entry,
  type Invite,
  type Member,
  type MemberPrivate,
  type Visitor,
} from '@obc/shared';
import { db } from '../lib/admin.js';
import { audit } from '../lib/audit.js';
import { activeMembershipsOf, clubName } from '../lib/clubs.js';
import { createNotification } from '../notifications/create.js';

function refIsVisitor(ref: Entry['partner'], visitorId: string): boolean {
  return !!ref && ref.kind === 'visitor' && ref.visitorId === visitorId;
}

/**
 * A plain booking with this visitor as the partner: the only shape that can
 * become a member pairing. Substitutions and team sessions are left alone.
 */
export function standsWithVisitor(entry: Entry | null | undefined, visitorId: string): entry is Entry {
  return (
    !!entry &&
    entry.status === 'confirmed' &&
    refIsVisitor(entry.partner, visitorId) &&
    !entry.substitute &&
    !entry.partnerSubstitute &&
    !entry.isSubstituteFor &&
    !entry.teamId
  );
}

/** How long a new member has to answer, once they have signed in (Neil, 2026-12-12). */
const CONFIRM_WINDOW_MS = 7 * 24 * 3600 * 1000;

/** No invite outlives its session: about midday NZ on the session's date. */
function sessionDayEnd(date: string): number {
  return new Date(`${date}T00:00:00.000Z`).getTime();
}

/**
 * Asks the new member to confirm the sessions `sponsor` had booked with them
 * as a visitor (Neil, 2026-12-12): one pending invite PER SESSION, each
 * carrying `replacesVisitorId`, so they can confirm some and decline others.
 * Nothing about the bookings changes here, so they stay confirmed visitor
 * bookings until the new member answers; the pairing itself is made by
 * `respondToInvite`, which is the new member's own acceptance (invariant I2).
 *
 * The 7 days to answer run from the new member's first sign-in, not from the
 * day they were added: someone imported in March who first opens the app in
 * May still gets their week (`startConfirmClocks`). Someone who has signed in
 * before (a member of another club) is counted as here already.
 *
 * Returns how many sessions were put to them.
 */
async function askToConfirmBookings(
  cp: ClubPaths,
  visitor: Visitor,
  newMember: Member,
  futureEntries: Entry[],
): Promise<number> {
  const sponsor = (await db.doc(cp.member(visitor.createdByMemberId)).get()).data() as Member | undefined;
  // The same partition `sendInvite` keeps: a reviewer and a real member never pair.
  if (!sponsor || !sponsor.active || sponsor.cohort !== newMember.cohort) return 0;

  const bookings = futureEntries
    .filter((e) => e.memberId === sponsor.id && standsWithVisitor(e, visitor.id))
    .sort((a, b) => a.date.localeCompare(b.date));
  if (bookings.length === 0) return 0;

  const person = (await db.doc(paths.userPrivate(newMember.id)).get()).data() as MemberPrivate | undefined;
  const hasSignedIn = !!person?.lastLoginAt;
  const nowMs = Date.now();
  const now = new Date(nowMs).toISOString();
  const invites = bookings.map((e): Invite => ({
    id: randomUUID(),
    scope: 'session',
    year: Number(e.date.slice(0, 4)),
    sessionIds: [e.sessionId],
    seriesId: null,
    teamId: null,
    fromMemberId: sponsor.id,
    toMemberId: newMember.id,
    status: 'pending',
    createdBy: sponsor.id,
    expiresAt: new Date(
      hasSignedIn ? Math.min(nowMs + CONFIRM_WINDOW_MS, sessionDayEnd(e.date)) : sessionDayEnd(e.date),
    ).toISOString(),
    ...(hasSignedIn ? {} : { expiryStartsAtSignIn: true }),
    replacesVisitorId: visitor.id,
    createdAt: now,
    updatedAt: now,
  }));
  const batch = db.batch();
  for (const invite of invites) batch.set(db.doc(cp.invite(invite.id)), invite);
  await batch.commit();

  const sponsorName = `${sponsor.firstName} ${sponsor.lastName}`;
  const n = invites.length;
  const first = invites[0]!;
  await createNotification(
    newMember.id,
    'invite_received',
    `${sponsorName} booked ${n === 1 ? 'a session' : `${n} sessions`} with you`,
    `${sponsorName} booked ${n === 1 ? 'a session' : `${n} sessions`} with you before you joined. Confirm ${n === 1 ? 'it' : 'the ones you want'} to put ${n === 1 ? 'it' : 'them'} on your card.`,
    { inviteId: first.id, sessionId: first.sessionIds[0]!, year: String(first.year), clubId: cp.clubId },
  );
  return n;
}

/**
 * Starts the 7 days on every "confirm what was booked before you joined"
 * invite still waiting for this person's first sign-in, in each of their
 * clubs. Called when they sign in. Never throws: at worst an invite stays
 * open until its session, which is where it started.
 */
export async function startConfirmClocks(uid: string): Promise<void> {
  try {
    const nowMs = Date.now();
    const now = new Date(nowMs).toISOString();
    for (const { cp } of await activeMembershipsOf(uid)) {
      const snap = await db.collection(cp.invites()).where('toMemberId', '==', uid).where('status', '==', 'pending').get();
      for (const doc of snap.docs) {
        const invite = doc.data() as Invite;
        if (!invite.expiryStartsAtSignIn) continue;
        await doc.ref.update({
          expiresAt: new Date(Math.min(nowMs + CONFIRM_WINDOW_MS, new Date(invite.expiresAt).getTime())).toISOString(),
          expiryStartsAtSignIn: FieldValue.delete(),
          updatedAt: now,
        });
      }
    }
  } catch {
    // Signing in matters more than this.
  }
}

/**
 * A visitor record kept only so bookings could show a name is deleted once
 * no future booking mentions it. Used after a new member confirms theirs.
 */
export async function deletePromotedVisitorIfUnused(cp: ClubPaths, visitorId: string): Promise<void> {
  const visitor = (await db.doc(cp.visitor(visitorId)).get()).data() as Visitor | undefined;
  if (!visitor?.promotedToMemberId) return;
  const future = await db.collection(cp.entries()).where('date', '>=', todayNZ()).get();
  const stillUsed = future.docs
    .map((d) => d.data() as Entry)
    .some(
      (e) =>
        e.status !== 'cancelled' &&
        (refIsVisitor(e.partner, visitorId) || refIsVisitor(e.substitute, visitorId) || refIsVisitor(e.partnerSubstitute, visitorId)),
    );
  if (!stillUsed) await db.doc(cp.visitor(visitorId)).delete();
}

/**
 * Called by `importMembers` right after a *new* member row is provisioned.
 * `actorMemberId` is the importing admin, for audit attribution — the new
 * member did nothing here; they were simply imported.
 */
export async function promoteVisitorsForNewMember(
  cp: ClubPaths,
  newMemberId: string,
  emailLower: string,
  actorMemberId: string,
): Promise<void> {
  const visitorsSnap = await db.collection(cp.visitors()).where('email', '==', emailLower).get();
  if (visitorsSnap.empty) return;

  const today = todayNZ();
  const futureEntriesSnap = await db.collection(cp.entries()).where('date', '>=', today).get();
  const futureEntries = futureEntriesSnap.docs.map((d) => d.data() as Entry);

  const joinedClubName = await clubName(cp);
  const newMember = (await db.doc(cp.member(newMemberId)).get()).data() as Member | undefined;
  for (const visitorDoc of visitorsSnap.docs) {
    const visitor = visitorDoc.data() as Visitor;
    const asked = newMember ? await askToConfirmBookings(cp, visitor, newMember, futureEntries) : 0;
    const hasFutureEntry = futureEntries.some(
      (e) =>
        e.status !== 'cancelled' &&
        (refIsVisitor(e.partner, visitor.id) || refIsVisitor(e.substitute, visitor.id) || refIsVisitor(e.partnerSubstitute, visitor.id)),
    );

    await createNotification(
      visitor.createdByMemberId,
      'visitor_promoted',
      `${visitor.displayName} is now a member`,
      asked > 0
        ? `${visitor.displayName} has joined ${joinedClubName} as a member, and has been asked to confirm the ${asked === 1 ? 'session' : `${asked} sessions`} you booked together. Until they do, ${asked === 1 ? 'it stays' : 'they stay'} as you booked ${asked === 1 ? 'it' : 'them'}.`
        : `${visitor.displayName} has joined ${joinedClubName} as a member—invite them so it appears on their card.`,
      { visitorId: visitor.id, memberId: newMemberId },
    );

    if (hasFutureEntry) {
      await db.doc(cp.visitor(visitor.id)).set({ promotedToMemberId: newMemberId }, { merge: true });
    } else {
      await db.doc(cp.visitor(visitor.id)).delete();
    }

    await audit(cp, {
      actorMemberId,
      action: 'visitor_promoted',
      targetMemberId: visitor.createdByMemberId,
      entityRef: cp.visitor(visitor.id),
      detail: { promotedMemberId: newMemberId, visitorKept: hasFutureEntry },
    });
  }
}
