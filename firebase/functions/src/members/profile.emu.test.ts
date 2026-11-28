import { describe, expect, it } from 'vitest';
import type { MemberPrivate, RegisterDeviceInput, SetHiddenClubsInput, UserDoc } from '@obc/shared';
import { paths } from '@obc/shared';
import { auth, db } from '../lib/admin.js';
import { setUserClubActive } from '../lib/clubs.js';
import { cp as orewa, fakeCallableRequest, makeMember } from '../testing/fixtures.js';
import { registerDeviceHandler, setHiddenClubsHandler } from './profile.js';
import { removePasswordHandler } from '../auth/password.js';

describe('registerDevice', () => {
  it('caps at 10 devices and evicts the oldest by lastSeenAt', async () => {
    const uid = await makeMember('devices@example.org');

    // Seed 10 devices with strictly increasing lastSeenAt, oldest first.
    const base = Date.now() - 100_000;
    const devices = Array.from({ length: 10 }, (_, i) => ({
      token: `token-${i}`,
      platform: 'web' as const,
      lastSeenAt: new Date(base + i * 1000).toISOString(),
    }));
    await db.doc(paths.userPrivate(uid)).set({ devices }, { merge: true });

    await registerDeviceHandler(fakeCallableRequest<RegisterDeviceInput>({ token: 'token-new', platform: 'ios' }, { uid }));

    const snap = await db.doc(paths.userPrivate(uid)).get();
    const data = snap.data() as MemberPrivate;
    expect(data.devices).toHaveLength(10);
    expect(data.devices.find((d) => d.token === 'token-0')).toBeUndefined(); // oldest evicted
    expect(data.devices.find((d) => d.token === 'token-new')).toBeTruthy();
    // The other 9 originals survive.
    for (let i = 1; i < 10; i++) {
      expect(data.devices.find((d) => d.token === `token-${i}`)).toBeTruthy();
    }
  });

  it('re-registering an existing token updates it in place instead of growing the list', async () => {
    const uid = await makeMember('devices2@example.org');
    await registerDeviceHandler(fakeCallableRequest<RegisterDeviceInput>({ token: 'same', platform: 'web' }, { uid }));
    await registerDeviceHandler(
      fakeCallableRequest<RegisterDeviceInput>({ token: 'same', platform: 'web', label: 'updated' }, { uid }),
    );

    const snap = await db.doc(paths.userPrivate(uid)).get();
    const data = snap.data() as MemberPrivate;
    expect(data.devices).toHaveLength(1);
    expect(data.devices[0]?.label).toBe('updated');
  });
});

describe('removePassword', () => {
  it('sets hasPassword=false while the Auth user still exists', async () => {
    const uid = await makeMember('removepw@example.org', { hasPassword: true });

    await removePasswordHandler(fakeCallableRequest({}, { club: false, uid }));

    const snap = await db.doc(paths.userPrivate(uid)).get();
    expect((snap.data() as MemberPrivate).hasPassword).toBe(false);

    const userRecord = await auth.getUser(uid);
    expect(userRecord.uid).toBe(uid);
    expect(userRecord.disabled).toBe(false);
  });
});

describe('setHiddenClubs (plan §21 B14.6)', () => {
  const run = Date.now();
  // Person-level: the strict schema rejects a `clubId`.
  const asUser = (uid: string | null, hiddenClubIds: string[]) =>
    fakeCallableRequest<SetHiddenClubsInput>({ hiddenClubIds } as never, uid ? { uid, club: false } : { club: false });

  async function twoClubPerson(tag: string): Promise<{ uid: string; other: string }> {
    const uid = await makeMember(`hidden-${tag}-${run}@example.org`);
    const other = `hidden-${tag}-${run}`;
    await setUserClubActive(uid, other, true);
    return { uid, other };
  }

  it('saves the hidden set on the person’s account and leaves their memberships alone', async () => {
    const { uid, other } = await twoClubPerson('a');
    const result = await setHiddenClubsHandler(asUser(uid, [other]));
    expect(result).toEqual({ ok: true, hiddenClubIds: [other] });

    const user = (await db.doc(paths.user(uid)).get()).data() as UserDoc;
    expect(user.hiddenClubIds).toEqual([other]);
    expect([...user.clubIds].sort()).toEqual([orewa.clubId, other].sort());

    // Showing it again clears the set.
    await setHiddenClubsHandler(asUser(uid, []));
    expect(((await db.doc(paths.user(uid)).get()).data() as UserDoc).hiddenClubIds).toEqual([]);
  });

  it('keeps only clubs the caller belongs to', async () => {
    const { uid, other } = await twoClubPerson('b');
    const result = await setHiddenClubsHandler(asUser(uid, [other, 'someone-elses-club']));
    expect(result.hiddenClubIds).toEqual([other]);
  });

  it('refuses to hide every club, for a one-club and a two-club person alike', async () => {
    const { uid, other } = await twoClubPerson('c');
    await expect(setHiddenClubsHandler(asUser(uid, [orewa.clubId, other]))).rejects.toMatchObject({ code: 'failed-precondition' });
    const solo = await makeMember(`hidden-solo-${run}@example.org`);
    await expect(setHiddenClubsHandler(asUser(solo, [orewa.clubId]))).rejects.toMatchObject({ code: 'failed-precondition' });
    expect(((await db.doc(paths.user(solo)).get()).data() as UserDoc).hiddenClubIds).toBeUndefined();
  });

  it('survives a later membership change: the server’s index write does not wipe it', async () => {
    const { uid, other } = await twoClubPerson('d');
    await setHiddenClubsHandler(asUser(uid, [other]));
    await setUserClubActive(uid, `hidden-third-${run}`, true);
    const user = (await db.doc(paths.user(uid)).get()).data() as UserDoc;
    expect(user.hiddenClubIds).toEqual([other]);
    expect(user.clubIds).toContain(`hidden-third-${run}`);
  });

  it('needs a signed-in caller, takes no clubId, and rejects ids that are not club ids', async () => {
    const { uid } = await twoClubPerson('e');
    await expect(setHiddenClubsHandler(asUser(null, []))).rejects.toMatchObject({ code: 'unauthenticated' });
    await expect(
      setHiddenClubsHandler(fakeCallableRequest<SetHiddenClubsInput>({ hiddenClubIds: [] } as never, { uid })),
    ).rejects.toMatchObject({ code: 'invalid-argument' });
    await expect(setHiddenClubsHandler(asUser(uid, ['Not A Slug']))).rejects.toMatchObject({ code: 'invalid-argument' });
  });
});
