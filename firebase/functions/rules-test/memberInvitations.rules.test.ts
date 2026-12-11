/**
 * Invitations to join a club (plan §21 B15.1). The invitation itself is for
 * the club's admins and the members who sent it; what the invitee told the
 * club (`private/details`) is for admins alone; tickets and suppressions are
 * for no client at all.
 */
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { collection, doc, getDoc, getDocs, query, setDoc, updateDoc, where } from 'firebase/firestore';
import type { RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { assertFails, assertSucceeds, clientAnon, clientAs, makeTestEnv, seedDoc, seedMember } from './harness.js';

let env: RulesTestEnvironment;

const INVITATION = 'clubs/orewa/memberInvitations/i1';
const DETAILS = `${INVITATION}/private/details`;

beforeAll(async () => {
  env = await makeTestEnv();
});
afterAll(async () => {
  await env?.cleanup();
});
beforeEach(async () => {
  await env.clearFirestore();
  await seedMember(env, 'inviter');
  await seedMember(env, 'second');
  await seedMember(env, 'bystander');
  await seedMember(env, 'admin', { role: 'admin' });
  await seedMember(env, 'outsider', { clubId: 'other' });
  await seedMember(env, 'otheradmin', { clubId: 'other', role: 'admin' });
  await seedDoc(env, INVITATION, {
    id: 'i1',
    emailLower: 'pat@example.org',
    firstName: 'Pat',
    lastName: 'Partner',
    inviterMemberIds: ['inviter', 'second'],
    status: 'open',
  });
  await seedDoc(env, DETAILS, { id: 'i1', accepted: { phone: '021 555 0100', grade: 'Junior', nzbNumber: '31684' } });
  await seedDoc(env, 'memberInvitationTickets/abc', { id: 'abc', emailLower: 'pat@example.org' });
  await seedDoc(env, 'emailSuppressions/def', { id: 'def' });
});

describe('memberInvitations', () => {
  it('each inviter reads the invitation and can list their own', async () => {
    for (const uid of ['inviter', 'second']) {
      const db = clientAs(env, uid);
      await assertSucceeds(getDoc(doc(db, INVITATION)));
      await assertSucceeds(
        getDocs(query(collection(db, 'clubs/orewa/memberInvitations'), where('inviterMemberIds', 'array-contains', uid))),
      );
    }
  });

  it('an inviter never reads what the invitee told the club', async () => {
    await assertFails(getDoc(doc(clientAs(env, 'inviter'), DETAILS)));
    await assertFails(getDocs(collection(clientAs(env, 'inviter'), `${INVITATION}/private`)));
  });

  it("the club's admins read every invitation and its details", async () => {
    const db = clientAs(env, 'admin');
    await assertSucceeds(getDoc(doc(db, INVITATION)));
    await assertSucceeds(getDocs(collection(db, 'clubs/orewa/memberInvitations')));
    await assertSucceeds(getDoc(doc(db, DETAILS)));
  });

  it('another member of the club reads neither, and cannot list the collection', async () => {
    const db = clientAs(env, 'bystander');
    await assertFails(getDoc(doc(db, INVITATION)));
    await assertFails(getDoc(doc(db, DETAILS)));
    await assertFails(getDocs(collection(db, 'clubs/orewa/memberInvitations')));
    // Nor by asking for someone else's.
    await assertFails(
      getDocs(query(collection(db, 'clubs/orewa/memberInvitations'), where('inviterMemberIds', 'array-contains', 'inviter'))),
    );
  });

  it("another club's member and admin read nothing, nor does someone signed out", async () => {
    for (const db of [clientAs(env, 'outsider'), clientAs(env, 'otheradmin'), clientAnon(env)]) {
      await assertFails(getDoc(doc(db, INVITATION)));
      await assertFails(getDoc(doc(db, DETAILS)));
    }
  });

  it('a deactivated inviter loses sight of it', async () => {
    await seedMember(env, 'inviter', { active: false });
    await assertFails(getDoc(doc(clientAs(env, 'inviter'), INVITATION)));
  });

  it('no client writes an invitation or its details, not even an admin', async () => {
    for (const uid of ['inviter', 'admin']) {
      const db = clientAs(env, uid);
      await assertFails(updateDoc(doc(db, INVITATION), { status: 'joined' }));
      await assertFails(setDoc(doc(db, 'clubs/orewa/memberInvitations/new'), { inviterMemberIds: [uid], status: 'open' }));
      await assertFails(setDoc(doc(db, DETAILS), { approved: { by: uid } }));
    }
  });
});

describe('memberInvitationTickets and emailSuppressions', () => {
  it('no client reads or writes either', async () => {
    for (const db of [clientAs(env, 'admin'), clientAs(env, 'inviter'), clientAnon(env)]) {
      await assertFails(getDoc(doc(db, 'memberInvitationTickets/abc')));
      await assertFails(getDoc(doc(db, 'emailSuppressions/def')));
      await assertFails(setDoc(doc(db, 'memberInvitationTickets/x'), { emailLower: 'x@example.org' }));
      await assertFails(setDoc(doc(db, 'emailSuppressions/x'), { id: 'x' }));
    }
  });
});
