process.env.LOGIN_CODE_PEPPER = 'test-pepper';
process.env.NODE_ENV = 'test';
process.env.WEB_APP_BASE_URL = 'https://site.example';

import { randomUUID } from 'node:crypto';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_NOTIFICATION_PREFS,
  clubPaths,
  paths,
  type DecideMemberInvitationInput,
  type Entry,
  type Invite,
  type InviteMemberInput,
  type Member,
  type MemberInvitation,
  type MemberInvitationDetails,
  type RequestLoginCodeInput,
  type RespondToInviteInput,
  type RespondToMemberInvitationInput,
  type SetMemberInvitesInput,
  type SignUpWithVisitorInput,
  type UserDoc,
  type VerifyLoginCodeInput,
  type VerifyLoginCodeResult,
  type Visitor,
  type WithdrawMemberInvitationInput,
} from '@obc/shared';
import { auth, db } from '../lib/admin.js';
import { EMULATOR_OUTBOX } from '../email/provider.js';
import { requestLoginCodeHandler, verifyLoginCodeHandler } from '../auth/emailCode.js';
import { respondToInviteHandler } from '../entries/invites.js';
import { signUpWithVisitorHandler } from '../visitors/signUp.js';
import { cp, fakeCallableRequest, makeMember, makeProgramme, notificationsFor, sessionInFuture } from '../testing/fixtures.js';
import {
  INVITES_PER_DAY,
  runMemberInvitationsNightly,
  runMemberInvitationsNightlyForClub,
  decideMemberInvitationHandler,
  inviteMemberHandler,
  respondToMemberInvitationHandler,
  setMemberInvitesHandler,
  withdrawMemberInvitationHandler,
} from './invitations.js';

const run = randomUUID().slice(0, 8);
let n = 0;
/** A fresh address each time, so tests never see each other's invitations. */
const address = (tag: string) => `inv-${tag}-${run}-${++n}@example.org`;

async function wipe(collection: string): Promise<void> {
  const snap = await db.collection(collection).get();
  await Promise.all(snap.docs.map((d) => d.ref.delete()));
}

interface OutboxEmail {
  to: string;
  from?: string;
  subject: string;
  text: string;
}
async function emailsTo(to: string): Promise<OutboxEmail[]> {
  const snap = await db.collection(EMULATOR_OUTBOX).where('to', '==', to).get();
  return snap.docs.map((d) => d.data() as OutboxEmail);
}

const invite = (uid: string, email: string, extra: Partial<InviteMemberInput> = {}) =>
  inviteMemberHandler(
    fakeCallableRequest<InviteMemberInput>({ firstName: 'Pat', lastName: 'Partner', email, ...extra }, { uid }),
  );

const decide = (uid: string, invitationId: string, approve: boolean, extra: Partial<DecideMemberInvitationInput> = {}) =>
  decideMemberInvitationHandler(
    fakeCallableRequest<DecideMemberInvitationInput>({ invitationId, approve, ...extra }, { uid }),
  );

const accept = (invitationId: string, ticket: string, extra: Partial<RespondToMemberInvitationInput> = {}) =>
  respondToMemberInvitationHandler(
    fakeCallableRequest<RespondToMemberInvitationInput>({
      invitationId,
      ticket,
      accept: true,
      firstName: 'Patricia',
      lastName: 'Partner',
      grade: 'Junior',
      phone: '021 555 0199',
      ...extra,
    }),
  );

/** The invitee's side of sign-in: ask for a code, read it from the local outbox, type it in. */
async function signInByCode(email: string): Promise<VerifyLoginCodeResult> {
  await wipe('rateLimits');
  await requestLoginCodeHandler(fakeCallableRequest<RequestLoginCodeInput>({ email }, { club: false }));
  const codes = (await emailsTo(email)).map((e) => /sign-in code is: (\d{6})/.exec(e.text)?.[1]).filter(Boolean);
  expect(codes.length).toBeGreaterThan(0);
  // Each request overwrites the stored code, so only the newest works; try them all.
  let last: unknown;
  for (const code of codes.reverse()) {
    try {
      return await verifyLoginCodeHandler(fakeCallableRequest<VerifyLoginCodeInput>({ email, code: code! }, { club: false }));
    } catch (err) {
      last = err;
    }
  }
  throw last;
}

async function invitation(id: string): Promise<MemberInvitation> {
  return (await db.doc(cp.memberInvitation(id)).get()).data() as MemberInvitation;
}

let admin: string;

beforeAll(async () => {
  admin = await makeMember(address('admin'), { role: 'admin', firstName: 'Ada', lastName: 'Admin' });
  await setMemberInvitesHandler(fakeCallableRequest<SetMemberInvitesInput>({ mode: 'approval' }, { uid: admin }));
});

beforeEach(async () => {
  await wipe('rateLimits');
});

describe('setMemberInvites', () => {
  it('is off until an admin of the club turns it on, and only an admin may', async () => {
    const other = clubPaths(`inv-off-${run}`);
    const now = new Date().toISOString();
    await db.doc(paths.club(other.clubId)).set({
      id: other.clubId, name: 'Elsewhere Bridge Club', shortName: 'Elsewhere', timezone: 'Pacific/Auckland', status: 'active', createdAt: now, updatedAt: now,
    });
    const user = await auth.createUser({ email: address('elsewhere') });
    await db.doc(other.member(user.uid)).set({
      id: user.uid, firstName: 'Eve', lastName: 'Elsewhere', phone: '', grade: 'Open', role: 'member', cohort: 'club', active: true, createdAt: now, updatedAt: now,
    });
    await expect(
      inviteMemberHandler(
        fakeCallableRequest<InviteMemberInput>(
          { clubId: other.clubId, firstName: 'A', lastName: 'B', email: address('x') },
          { uid: user.uid },
        ),
      ),
    ).rejects.toMatchObject({ code: 'failed-precondition' });

    const member = await makeMember(address('plain'));
    await expect(
      setMemberInvitesHandler(fakeCallableRequest<SetMemberInvitesInput>({ mode: 'off' }, { uid: member })),
    ).rejects.toMatchObject({ code: 'permission-denied' });
  });

  it('cannot be turned on for a club with no address to send people to', async () => {
    const saved = process.env.WEB_APP_BASE_URL;
    delete process.env.WEB_APP_BASE_URL;
    try {
      await db.doc(paths.club(cp.clubId)).update({ memberInvites: 'off' });
      await expect(
        setMemberInvitesHandler(fakeCallableRequest<SetMemberInvitesInput>({ mode: 'approval' }, { uid: admin })),
      ).rejects.toMatchObject({ code: 'failed-precondition' });
    } finally {
      process.env.WEB_APP_BASE_URL = saved;
      await db.doc(paths.club(cp.clubId)).update({ memberInvites: 'approval' });
    }
  });
});

describe('inviteMember', () => {
  it('writes the invitation, emails the person once with no link, and creates no account', async () => {
    const inviter = await makeMember(address('inviter'), { firstName: 'Ian', lastName: 'Inviter' });
    const email = address('new');
    const result = await invite(inviter, email);

    expect(result.outcome).toBe('sent');
    const stored = await invitation(result.invitation!.id);
    expect(stored).toMatchObject({ emailLower: email, firstName: 'Pat', lastName: 'Partner', inviterMemberIds: [inviter], status: 'open' });
    expect(new Date(stored.expiresAt).getTime()).toBeGreaterThan(Date.now() + 29 * 86_400_000);

    const sent = await emailsTo(email);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.subject).toContain('Ian Inviter has invited you to join');
    expect(sent[0]!.text).toContain(`site.example/c/${cp.clubId}`);
    expect(sent[0]!.text).not.toMatch(/https?:\/\//);
    expect(sent[0]!.text).toContain("Don't email me again");
    // The club has not been marked official, so the mail is plainly the programme's (plan B14.7).
    expect(sent[0]!.text).toContain('Not an official club mailing.');
    expect(sent[0]!.from).toContain('Bridge Programme (');

    await expect(auth.getUserByEmail(email)).rejects.toBeTruthy();
  });

  it('adds a second inviter to the same invitation without a second email', async () => {
    const first = await makeMember(address('first'));
    const second = await makeMember(address('second'));
    const email = address('twice');
    const a = await invite(first, email);
    const b = await invite(second, email);

    expect(b.outcome).toBe('addedToExisting');
    expect(b.invitation!.id).toBe(a.invitation!.id);
    expect((await invitation(a.invitation!.id)).inviterMemberIds).toEqual([first, second]);
    expect(await emailsTo(email)).toHaveLength(1);
    // Asking again changes nothing.
    expect((await invite(second, email)).outcome).toBe('addedToExisting');
    expect((await invitation(a.invitation!.id)).inviterMemberIds).toEqual([first, second]);
  });

  it('says so when the person is already a member here, and asks the admins when they are deactivated', async () => {
    const inviter = await makeMember(address('inviter'));
    const memberEmail = address('member');
    await makeMember(memberEmail);
    expect(await invite(inviter, memberEmail)).toEqual({ outcome: 'alreadyMember' });

    const goneEmail = address('gone');
    const gone = await makeMember(goneEmail, { active: false, firstName: 'Gus', lastName: 'Gone' });
    expect(await invite(inviter, goneEmail)).toEqual({ outcome: 'reactivationRequested' });
    expect(await emailsTo(goneEmail)).toHaveLength(0);
    const asked = await notificationsFor(admin, 'member_reactivation_requested');
    expect(asked.some((x) => x.data.memberId === gone && x.body.includes('Gus Gone'))).toBe(true);
  });

  it('invites a member of ANOTHER club like anyone else, revealing nothing', async () => {
    const other = clubPaths(`inv-other-${run}`);
    const now = new Date().toISOString();
    await db.doc(paths.club(other.clubId)).set({
      id: other.clubId, name: 'Other Bridge Club', shortName: 'Other', timezone: 'Pacific/Auckland', status: 'active', createdAt: now, updatedAt: now,
    });
    const email = address('elsewhere');
    const user = await auth.createUser({ email, emailVerified: true });
    await db.doc(other.member(user.uid)).set({
      id: user.uid, firstName: 'Olive', lastName: 'Other', phone: '', email, grade: 'Open', role: 'member', cohort: 'club', active: true, createdAt: now, updatedAt: now,
    });
    await db.doc(paths.userPrivate(user.uid)).set({
      id: user.uid, emailLower: email, notificationPrefs: DEFAULT_NOTIFICATION_PREFS, devices: [], hasPassword: false, createdAt: now, updatedAt: now,
    });
    await db.doc(paths.user(user.uid)).set({ id: user.uid, clubIds: [other.clubId], updatedAt: now });

    const inviter = await makeMember(address('inviter'));
    const result = await invite(inviter, email);
    expect(result.outcome).toBe('sent');

    // They are signed in as usual AND shown the invitation.
    const signedIn = await signInByCode(email);
    expect(signedIn.token).toBeTruthy();
    expect(signedIn.invitations).toHaveLength(1);

    await decide(admin, result.invitation!.id, true);
    const answer = await accept(result.invitation!.id, signedIn.ticket!);
    expect(answer.outcome).toBe('joined');
    const userDoc = (await db.doc(paths.user(user.uid)).get()).data() as UserDoc;
    expect([...userDoc.clubIds].sort()).toEqual([cp.clubId, other.clubId].sort());
    expect(((await db.doc(cp.member(user.uid)).get()).data() as Member).active).toBe(true);
  }, 20_000);

  it(`allows ${INVITES_PER_DAY} new invitations a day and leaves nothing behind for the one refused`, async () => {
    const inviter = await makeMember(address('busy'));
    for (let i = 0; i < INVITES_PER_DAY; i++) expect((await invite(inviter, address('many'))).outcome).toBe('sent');
    const refused = address('toomany');
    await expect(invite(inviter, refused)).rejects.toMatchObject({ code: 'resource-exhausted' });
    const left = await db.collection(cp.memberInvitations()).where('emailLower', '==', refused).get();
    expect(left.empty).toBe(true);
    expect(await emailsTo(refused)).toHaveLength(0);
  });

  it('is not available to the App Store review cohort', async () => {
    const reviewer = await makeMember(address('review'), { cohort: 'review' });
    await expect(invite(reviewer, address('x'))).rejects.toMatchObject({ code: 'permission-denied' });
  });

  it('can book the person as a visitor for a session, and still invites when the booking is refused', async () => {
    const inviter = await makeMember(address('booker'), { firstName: 'Bo', lastName: 'Booker' });
    const prog = await makeProgramme({ dates: [sessionInFuture('monday')] });
    const sessionId = prog.sessionIds[0]!;
    const email = address('booked');

    const result = await invite(inviter, email, { book: { year: prog.year, sessionId } });
    expect(result.outcome).toBe('sent');
    expect(result.booking).toEqual({ booked: true });
    expect((await invitation(result.invitation!.id)).bookedSessionId).toBe(sessionId);

    const entries = await db.collection(cp.entries()).where('memberId', '==', inviter).get();
    const entry = entries.docs[0]!.data() as Entry;
    expect(entry.status).toBe('confirmed');
    expect(entry.partner).toMatchObject({ kind: 'visitor', displayName: 'Pat Partner' });
    const sent = await emailsTo(email);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).toMatch(/Bo Booker has put you down as their partner on Monday \d+ \w+\./);

    // Already booked for that session: the second person is invited, not booked.
    const second = await invite(inviter, address('booked2'), { book: { year: prog.year, sessionId } });
    expect(second.outcome).toBe('sent');
    expect(second.booking?.booked).toBe(false);
    expect(second.booking?.reason).toBeTruthy();

    // On joining, the booking stays a confirmed visitor booking, and the new
    // member is asked to confirm it (Neil, 2026-12-12).
    const signedIn = await signInByCode(email);
    await accept(result.invitation!.id, signedIn.ticket!);
    await decide(admin, result.invitation!.id, true);
    const told = await notificationsFor(inviter, 'visitor_promoted');
    expect(told).toHaveLength(1);
    expect(told[0]!.body).toContain('has been asked to confirm the session you booked together');
    const after = (await db.doc(cp.entry(entry.id)).get()).data() as Entry;
    expect(after.status).toBe('confirmed');
    expect(after.partner).toMatchObject({ kind: 'visitor' });

    const joined = (await auth.getUserByEmail(email)).uid;
    const asked = (await db.collection(cp.invites()).where('toMemberId', '==', joined).get()).docs.map((d) => d.data() as Invite);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ fromMemberId: inviter, status: 'pending', sessionIds: [sessionId], scope: 'session' });
    // Their week to answer has not started: they have not signed in as a member yet.
    expect(asked[0]!.expiryStartsAtSignIn).toBe(true);
    await signInByCode(email);
    const started = (await db.doc(cp.invite(asked[0]!.id)).get()).data() as Invite;
    expect(started.expiryStartsAtSignIn).toBeUndefined();
    const sevenDays = Date.now() + 7 * 24 * 3600 * 1000;
    expect(new Date(started.expiresAt).getTime()).toBeLessThanOrEqual(sevenDays);
    expect(new Date(started.expiresAt).getTime()).toBeLessThanOrEqual(new Date(asked[0]!.expiresAt).getTime());
    const visitorId = asked[0]!.replacesVisitorId!;
    expect(visitorId).toBeTruthy();
    expect((await notificationsFor(joined, 'invite_received'))[0]!.body).toContain('booked a session with you before you joined');

    // Their own acceptance makes it an ordinary member pairing, on both cards.
    const confirmed = await respondToInviteHandler(
      fakeCallableRequest<RespondToInviteInput>({ inviteId: asked[0]!.id, accept: true }, { uid: joined }),
    );
    expect(confirmed.entries).toHaveLength(2);
    const [mine, theirs] = await Promise.all(
      [inviter, joined].map(async (m) => (await db.doc(cp.entry(`${sessionId}_${m}`)).get()).data() as Entry),
    );
    expect(mine!.partner).toMatchObject({ kind: 'member', memberId: joined });
    expect(theirs!.partner).toMatchObject({ kind: 'member', memberId: inviter });
    expect(mine!.pairingId).toBe(theirs!.pairingId);
    expect(mine!.status).toBe('confirmed');
    // The visitor record existed only to give that booking a name.
    expect((await db.doc(cp.visitor(visitorId)).get()).exists).toBe(false);
    expect((await notificationsFor(inviter, 'invite_accepted'))[0]!.title).toContain('confirmed your booking');
  }, 30_000);

  it('makes whoever a member invites bookable by them, and puts each booked session to the new member separately', async () => {
    const inviter = await makeMember(address('booker3'), { firstName: 'Bo', lastName: 'Booker' });
    const prog = await makeProgramme({ dates: [sessionInFuture('wednesday'), sessionInFuture('thursday')] });
    const email = address('bookable');

    // Invited with no session (the Members page): they become the inviter's visitor.
    const sent = await invite(inviter, email);
    const visitors = (await db.collection(cp.visitors()).where('createdByMemberId', '==', inviter).get()).docs.map(
      (d) => d.data() as Visitor,
    );
    expect(visitors).toHaveLength(1);
    expect(visitors[0]).toMatchObject({ displayName: 'Pat Partner', invitedToJoin: true });

    for (const sessionId of prog.sessionIds) {
      await signUpWithVisitorHandler(
        fakeCallableRequest<SignUpWithVisitorInput>(
          { scope: 'session', year: prog.year, sessionId, visitorId: visitors[0]!.id },
          { uid: inviter },
        ),
      );
    }

    const signedIn = await signInByCode(email);
    await accept(sent.invitation!.id, signedIn.ticket!);
    await decide(admin, sent.invitation!.id, true);
    const joined = (await auth.getUserByEmail(email)).uid;
    const asked = (await db.collection(cp.invites()).where('toMemberId', '==', joined).get()).docs.map((d) => d.data() as Invite);
    expect(asked.map((i) => i.sessionIds).sort()).toEqual(prog.sessionIds.map((id) => [id]).sort());
    expect(await notificationsFor(joined, 'invite_received')).toHaveLength(1);

    // One confirmed, one declined: each stands on its own.
    const [yes, no] = asked;
    const respond = (inviteId: string, ok: boolean) =>
      respondToInviteHandler(fakeCallableRequest<RespondToInviteInput>({ inviteId, accept: ok }, { uid: joined }));
    await respond(yes!.id, true);
    await respond(no!.id, false);
    const mine = async (sessionId: string) => (await db.doc(cp.entry(`${sessionId}_${inviter}`)).get()).data() as Entry;
    expect((await mine(yes!.sessionIds[0]!)).partner).toMatchObject({ kind: 'member', memberId: joined });
    expect((await mine(no!.sessionIds[0]!)).partner).toMatchObject({ kind: 'visitor' });
    // The declined booking still needs the visitor's name.
    expect((await db.doc(cp.visitor(visitors[0]!.id)).get()).exists).toBe(true);
  }, 40_000);

  it('leaves a booking alone when the new member does not confirm it, or it is no longer there', async () => {
    const inviter = await makeMember(address('booker2'), { firstName: 'Bo', lastName: 'Booker' });
    const prog = await makeProgramme({ dates: [sessionInFuture('tuesday')] });
    const sessionId = prog.sessionIds[0]!;

    const join = async (email: string) => {
      const sent = await invite(inviter, email, { book: { year: prog.year, sessionId } });
      const signedIn = await signInByCode(email);
      await accept(sent.invitation!.id, signedIn.ticket!);
      await decide(admin, sent.invitation!.id, true);
      const uid = (await auth.getUserByEmail(email)).uid;
      const asked = (await db.collection(cp.invites()).where('toMemberId', '==', uid).get()).docs.map((d) => d.data() as Invite);
      return { uid, asked: asked[0]! };
    };
    const respond = (uid: string, inviteId: string, yes: boolean) =>
      respondToInviteHandler(fakeCallableRequest<RespondToInviteInput>({ inviteId, accept: yes }, { uid }));
    const entryOf = async (m: string) => (await db.doc(cp.entry(`${sessionId}_${m}`)).get()).data() as Entry | undefined;

    // Declined: the inviter's booking is untouched, and they are told it stays.
    const first = await join(address('declines'));
    await respond(first.uid, first.asked.id, false);
    expect((await entryOf(inviter))!.partner).toMatchObject({ kind: 'visitor' });
    expect(await entryOf(first.uid)).toBeUndefined();
    expect((await notificationsFor(inviter, 'invite_declined'))[0]!.body).toContain('Your booking stays as it is');

    // The booking has gone by the time they answer: nothing to confirm, and nothing is made up.
    await db.doc(cp.entry(`${sessionId}_${inviter}`)).delete();
    const second = await join(address('toolate'));
    await db.doc(cp.entry(`${sessionId}_${inviter}`)).delete();
    await expect(respond(second.uid, second.asked.id, true)).rejects.toMatchObject({ code: 'failed-precondition' });
    expect(await entryOf(second.uid)).toBeUndefined();
  }, 40_000);
});

describe('accepting and approving, in either order', () => {
  it('accept, then approve: nobody is a member until the admin approves', async () => {
    const inviter = await makeMember(address('inviter'));
    const email = address('later');
    const { invitation: sent } = await invite(inviter, email);
    const id = sent!.id;

    const signedIn = await signInByCode(email);
    expect(signedIn.token).toBeUndefined();
    expect(signedIn.invitations).toEqual([
      expect.objectContaining({ clubId: cp.clubId, invitationId: id, firstName: 'Pat', lastName: 'Partner', state: 'toAnswer', webAddress: `site.example/c/${cp.clubId}` }),
    ]);
    expect(signedIn.invitations![0]!.inviterNames).toEqual(['Test Member']);

    const answer = await accept(id, signedIn.ticket!, { phone: '021 555 0100', nzbNumber: '31684' });
    expect(answer).toEqual({ outcome: 'waiting' });
    await expect(auth.getUserByEmail(email)).rejects.toBeTruthy();

    // What they told the club is in the admins-only record, not on the invitation.
    const stored = await invitation(id);
    expect(stored.acceptedAt).toBeTruthy();
    expect(JSON.stringify(stored)).not.toContain('021 555 0100');
    expect(JSON.stringify(stored)).not.toContain('31684');
    const details = (await db.doc(cp.memberInvitationDetails(id)).get()).data() as MemberInvitationDetails;
    expect(details.accepted).toEqual({ firstName: 'Patricia', lastName: 'Partner', grade: 'Junior', phone: '021 555 0100', nzbNumber: '31684' });
    expect((await notificationsFor(admin, 'member_invitation_waiting')).some((x) => x.data.invitationId === id)).toBe(true);

    // Signing in again while waiting shows that, and offers nothing to do.
    const again = await signInByCode(email);
    expect(again.token).toBeUndefined();
    expect(again.invitations![0]!.state).toBe('waitingForClub');
    await expect(accept(id, again.ticket!)).rejects.toMatchObject({ code: 'failed-precondition' });

    const decided = await decide(admin, id, true, { grade: 'Intermediate' });
    expect(decided.joined).toBe(true);
    expect(decided.invitation.status).toBe('joined');

    const user = await auth.getUserByEmail(email);
    const member = (await db.doc(cp.member(user.uid)).get()).data() as Member;
    expect(member).toMatchObject({ firstName: 'Patricia', lastName: 'Partner', phone: '021 555 0100', grade: 'Intermediate', nzbNumber: '31684', role: 'member', cohort: 'club', active: true });
    expect(((await db.doc(paths.user(user.uid)).get()).data() as UserDoc).clubIds).toEqual([cp.clubId]);
    expect((await notificationsFor(inviter, 'member_invitation_joined')).length).toBe(1);
    expect((await emailsTo(email)).some((e) => e.subject.startsWith("You're in"))).toBe(true);

    // They can now sign in like any member, and the invitation is not offered again.
    const member2 = await signInByCode(email);
    expect(member2.token).toBeTruthy();
    expect(member2.invitations).toBeUndefined();
  }, 30_000);

  it('approve, then accept: it completes the moment they accept, and signs them in', async () => {
    const inviter = await makeMember(address('inviter'));
    const email = address('sooner');
    const { invitation: sent } = await invite(inviter, email);
    const id = sent!.id;

    const early = await decide(admin, id, true);
    expect(early.joined).toBe(false);
    await expect(auth.getUserByEmail(email)).rejects.toBeTruthy();
    await expect(decide(admin, id, true)).rejects.toMatchObject({ code: 'failed-precondition' });

    const signedIn = await signInByCode(email);
    const answer = await accept(id, signedIn.ticket!);
    expect(answer.outcome).toBe('joined');
    expect(answer.token).toBeTruthy();

    const user = await auth.getUserByEmail(email);
    // No grade from the admin, so the person's own answer stands.
    expect(((await db.doc(cp.member(user.uid)).get()).data() as Member).grade).toBe('Junior');
    // They were told on screen; no "You're in" email on top.
    expect((await emailsTo(email)).some((e) => e.subject.startsWith("You're in"))).toBe(false);
  }, 20_000);
});

describe('declining, withdrawing and stopping emails', () => {
  it('an admin decline tells the inviters; the invitee hears only if they had accepted', async () => {
    const inviter = await makeMember(address('inviter'));
    const ignored = address('ignored');
    const a = await invite(inviter, ignored);
    const closed = await decide(admin, a.invitation!.id, false);
    expect(closed.invitation.status).toBe('declinedByAdmin');
    expect(await emailsTo(ignored)).toHaveLength(1); // the invitation itself, nothing more
    expect((await notificationsFor(inviter, 'member_invitation_closed')).length).toBe(1);
    await expect(decide(admin, a.invitation!.id, true)).rejects.toMatchObject({ code: 'failed-precondition' });

    const keen = address('keen');
    const b = await invite(inviter, keen);
    const signedIn = await signInByCode(keen);
    await accept(b.invitation!.id, signedIn.ticket!);
    await decide(admin, b.invitation!.id, false);
    const closing = (await emailsTo(keen)).filter((e) => e.text.includes('did not confirm your membership'));
    expect(closing).toHaveLength(1);
    await expect(auth.getUserByEmail(keen)).rejects.toBeTruthy();
    // A closed invitation no longer gets them a code.
    await expect(signInByCode(keen)).rejects.toBeTruthy();
  }, 30_000);

  it('withdrawing removes only that inviter; the last one closes it; a stranger cannot', async () => {
    const first = await makeMember(address('first'));
    const second = await makeMember(address('second'));
    const stranger = await makeMember(address('stranger'));
    const { invitation: sent } = await invite(first, address('shared'));
    const id = sent!.id;
    await invite(second, sent!.emailLower);
    const withdraw = (uid: string) =>
      withdrawMemberInvitationHandler(fakeCallableRequest<WithdrawMemberInvitationInput>({ invitationId: id }, { uid }));

    await expect(withdraw(stranger)).rejects.toMatchObject({ code: 'not-found' });
    await withdraw(first);
    expect(await invitation(id)).toMatchObject({ status: 'open', inviterMemberIds: [second] });
    await withdraw(second);
    expect((await invitation(id)).status).toBe('withdrawn');
    await expect(withdraw(second)).rejects.toMatchObject({ code: 'failed-precondition' });
  });

  it('"I\'m not a member" closes it, and "Don\'t email me again" stops later invitation emails silently', async () => {
    const inviter = await makeMember(address('inviter'));
    const other = await makeMember(address('other'));
    const email = address('no-thanks');
    const { invitation: sent } = await invite(inviter, email);
    const signedIn = await signInByCode(email);
    const answer = await respondToMemberInvitationHandler(
      fakeCallableRequest<RespondToMemberInvitationInput>({
        invitationId: sent!.id, ticket: signedIn.ticket!, accept: false, stopEmails: true,
      }),
    );
    expect(answer).toEqual({ outcome: 'declined' });
    expect((await invitation(sent!.id)).status).toBe('declinedByInvitee');

    const before = (await emailsTo(email)).length;
    const next = await invite(other, email);
    // The inviter cannot tell: same answer, and the invitation exists.
    expect(next.outcome).toBe('sent');
    expect((await emailsTo(email)).length).toBe(before);
  }, 20_000);
});

describe('respondToMemberInvitation: who may answer', () => {
  it('needs a live ticket for the invited address', async () => {
    const inviter = await makeMember(address('inviter'));
    const mine = address('mine');
    const theirs = address('theirs');
    const a = await invite(inviter, mine);
    const b = await invite(inviter, theirs);
    const signedIn = await signInByCode(mine);

    // No ticket and no session.
    await expect(
      respondToMemberInvitationHandler(
        fakeCallableRequest<RespondToMemberInvitationInput>({ invitationId: a.invitation!.id, accept: false }),
      ),
    ).rejects.toMatchObject({ code: 'unauthenticated' });
    // A made-up ticket.
    await expect(accept(a.invitation!.id, 'f'.repeat(64))).rejects.toMatchObject({ code: 'permission-denied' });
    // A real ticket, someone else's invitation: indistinguishable from one that does not exist.
    await expect(accept(b.invitation!.id, signedIn.ticket!)).rejects.toMatchObject({ code: 'not-found' });
    // An expired ticket.
    const tickets = await db.collection(paths.memberInvitationTickets()).where('emailLower', '==', mine).get();
    await Promise.all(tickets.docs.map((d) => d.ref.update({ expiresAt: new Date(Date.now() - 1000).toISOString() })));
    await expect(accept(a.invitation!.id, signedIn.ticket!)).rejects.toMatchObject({ code: 'permission-denied' });
  }, 20_000);

  it('an invitation past its expiry is not open, even before the nightly job closes it', async () => {
    const inviter = await makeMember(address('inviter'));
    const email = address('stale');
    const { invitation: sent } = await invite(inviter, email);
    const signedIn = await signInByCode(email);
    await db.doc(cp.memberInvitation(sent!.id)).update({ expiresAt: new Date(Date.now() - 1000).toISOString() });
    await expect(accept(sent!.id, signedIn.ticket!)).rejects.toMatchObject({ code: 'failed-precondition' });
    await expect(decide(admin, sent!.id, true)).rejects.toMatchObject({ code: 'failed-precondition' });
    await expect(signInByCode(email)).rejects.toBeTruthy();
  }, 20_000);
});

describe('the nightly job', () => {
  const DAY = 24 * 3600 * 1000;

  it('closes an invitation nobody answered: the inviter is told, the invited person hears nothing', async () => {
    const inviter = await makeMember(address('inviter'));
    const email = address('silent');
    const { invitation: sent } = await invite(inviter, email);
    // Not yet: 29 days in, it is still open.
    await runMemberInvitationsNightlyForClub(cp, Date.now() + 29 * DAY);
    expect((await invitation(sent!.id)).status).toBe('open');

    const result = await runMemberInvitationsNightlyForClub(cp, Date.now() + 31 * DAY);
    expect(result.expired).toBeGreaterThanOrEqual(1);
    const closed = await invitation(sent!.id);
    expect(closed.status).toBe('expired');
    expect(closed.closedAt).toBeTruthy();
    expect((await notificationsFor(inviter, 'member_invitation_closed')).some((x) => x.data.invitationId === sent!.id)).toBe(true);
    expect(await emailsTo(email)).toHaveLength(1); // the invitation itself, nothing more
  }, 20_000);

  it('reminds admins at 7 and 21 days while an accepted invitation waits, once each, then closes it with the closing email', async () => {
    const inviter = await makeMember(address('inviter'));
    const email = address('waiting');
    const { invitation: sent } = await invite(inviter, email);
    const id = sent!.id;
    const signedIn = await signInByCode(email);
    await accept(id, signedIn.ticket!);
    const acceptedMs = new Date((await invitation(id)).acceptedAt!).getTime();
    const reminders = async () =>
      (await notificationsFor(admin, 'member_invitation_waiting')).filter(
        (x) => x.data.invitationId === id && x.title.includes('still waiting'),
      ).length;

    await runMemberInvitationsNightlyForClub(cp, acceptedMs + 6 * DAY);
    expect(await reminders()).toBe(0);
    await runMemberInvitationsNightlyForClub(cp, acceptedMs + 7 * DAY + 1000);
    await runMemberInvitationsNightlyForClub(cp, acceptedMs + 8 * DAY);
    expect(await reminders()).toBe(1);
    await runMemberInvitationsNightlyForClub(cp, acceptedMs + 21 * DAY + 1000);
    await runMemberInvitationsNightlyForClub(cp, acceptedMs + 22 * DAY);
    expect(await reminders()).toBe(2);
    // Admins are reminded; the person who accepted is never chased.
    expect((await emailsTo(email)).filter((e) => !e.text.includes('sign-in code'))).toHaveLength(1);

    // Acceptance restarted the 30 days; at their end it closes like a decline.
    await runMemberInvitationsNightlyForClub(cp, acceptedMs + 30 * DAY + 1000);
    expect((await invitation(id)).status).toBe('expired');
    expect((await emailsTo(email)).filter((e) => e.text.includes('did not confirm your membership'))).toHaveLength(1);
    expect((await notificationsFor(inviter, 'member_invitation_closed')).some((x) => x.data.invitationId === id)).toBe(true);
    await expect(auth.getUserByEmail(email)).rejects.toBeTruthy();
  }, 40_000);

  it('does not remind about one an admin has already approved', async () => {
    const inviter = await makeMember(address('inviter'));
    const { invitation: sent } = await invite(inviter, address('approved-first'));
    await decide(admin, sent!.id, true);
    const result = await runMemberInvitationsNightlyForClub(cp, Date.now() + 10 * DAY);
    expect((await invitation(sent!.id)).adminRemindersSent).toBeUndefined();
    expect(result.expired).toBe(0);
  }, 20_000);

  it('scrubs a closed invitation 30 days on: no name, no address, no details; inviter and outcome stay', async () => {
    const inviter = await makeMember(address('inviter'));
    const email = address('scrub');
    const { invitation: sent } = await invite(inviter, email);
    const id = sent!.id;
    const signedIn = await signInByCode(email);
    await accept(id, signedIn.ticket!, { phone: '021 555 0100' });
    await decide(admin, id, false);
    const closedMs = new Date((await invitation(id)).closedAt!).getTime();

    await runMemberInvitationsNightlyForClub(cp, closedMs + 29 * DAY);
    expect((await invitation(id)).emailLower).toBe(email);

    const result = await runMemberInvitationsNightlyForClub(cp, closedMs + 30 * DAY + 1000);
    expect(result.scrubbed).toBeGreaterThanOrEqual(1);
    const scrubbed = await invitation(id);
    expect(scrubbed).toMatchObject({ emailLower: '', firstName: '', lastName: '', status: 'declinedByAdmin', inviterMemberIds: [inviter] });
    expect(scrubbed.emailHash).toMatch(/^[0-9a-f]{64}$/);
    expect(scrubbed.scrubbedAt).toBeTruthy();
    expect(JSON.stringify(scrubbed)).not.toContain(email);
    expect((await db.doc(cp.memberInvitationDetails(id)).get()).exists).toBe(false);

    // A second pass leaves it alone.
    const again = await runMemberInvitationsNightlyForClub(cp, closedMs + 40 * DAY);
    expect((await invitation(id)).scrubbedAt).toBe(scrubbed.scrubbedAt);
    expect(again.expired).toBe(0);
  }, 30_000);

  it('deletes tickets that have run out, across every club', async () => {
    const inviter = await makeMember(address('inviter'));
    const email = address('ticket');
    await invite(inviter, email);
    await signInByCode(email);
    const before = await db.collection(paths.memberInvitationTickets()).where('emailLower', '==', email).get();
    expect(before.size).toBe(1);
    await runMemberInvitationsNightly(Date.now() + 3600 * 1000);
    const after = await db.collection(paths.memberInvitationTickets()).where('emailLower', '==', email).get();
    expect(after.size).toBe(0);
  }, 30_000);
});
