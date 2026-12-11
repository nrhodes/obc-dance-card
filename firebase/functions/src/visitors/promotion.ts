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
import { todayNZ, type Entry, type Invite, type Member, type Visitor, type ClubPaths } from '@obc/shared';
import { db } from '../lib/admin.js';
import { audit } from '../lib/audit.js';
import { clubName } from '../lib/clubs.js';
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

/**
 * Asks the new member to confirm the sessions `sponsor` had booked with them
 * as a visitor (Neil, 2026-12-12): one pending invite per programme year,
 * carrying `replacesVisitorId`. Nothing about the bookings changes here, so
 * they stay confirmed visitor bookings until the new member answers; the
 * pairing itself is made by `respondToInvite`, which is the new member's own
 * acceptance (invariant I2). Returns how many sessions were put to them.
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
  const byYear = new Map<number, Entry[]>();
  for (const e of bookings) {
    const year = Number(e.date.slice(0, 4));
    byYear.set(year, [...(byYear.get(year) ?? []), e]);
  }

  const sponsorName = `${sponsor.firstName} ${sponsor.lastName}`;
  for (const [year, entries] of byYear) {
    const now = new Date().toISOString();
    const last = entries[entries.length - 1]!.date;
    const invite: Invite = {
      id: randomUUID(),
      scope: 'session',
      year,
      sessionIds: entries.map((e) => e.sessionId),
      seriesId: null,
      teamId: null,
      fromMemberId: sponsor.id,
      toMemberId: newMember.id,
      status: 'pending',
      createdBy: sponsor.id,
      // Open until the last of the sessions: about midday NZ on its date. A
      // session that has locked by the time they answer is simply left out.
      expiresAt: new Date(`${last}T00:00:00.000Z`).toISOString(),
      replacesVisitorId: visitor.id,
      createdAt: now,
      updatedAt: now,
    };
    await db.doc(cp.invite(invite.id)).set(invite);
    const n = entries.length;
    await createNotification(
      newMember.id,
      'invite_received',
      `${sponsorName} booked ${n === 1 ? 'a session' : `${n} sessions`} with you`,
      `${sponsorName} booked ${n === 1 ? 'a session' : `${n} sessions`} with you before you joined. Confirm ${n === 1 ? 'it' : 'them'} to put ${n === 1 ? 'it' : 'them'} on your card.`,
      { inviteId: invite.id, sessionId: invite.sessionIds[0]!, year: String(year), clubId: cp.clubId },
    );
  }
  return bookings.length;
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
