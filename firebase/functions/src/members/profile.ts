/**
 * Member self-service (plan §9.2 `updateMyContact`, `updateMyPrefs`,
 * `registerDevice`, `unregisterDevice`). Every handler writes only the
 * caller's own docs — the acting member is always `req.auth.uid` here (no
 * on-behalf support for these; that's an admin-only concept elsewhere).
 */
import { onCall, HttpsError, type CallableRequest } from 'firebase-functions/v2/https';
import {
  RegisterDeviceInputSchema,
  UnregisterDeviceInputSchema,
  UpdateMyContactInputSchema,
  UpdateMyPrefsInputSchema,
  paths,
  type MemberPrivate,
  type RegisterDeviceInput,
  type RegisteredDevice,
  type UnregisterDeviceInput,
  type UpdateMyContactInput,
  type UpdateMyPrefsInput,
  SetHiddenClubsInputSchema,
  type SetHiddenClubsInput,
  type UserDoc,
} from '@obc/shared';
import { db } from '../lib/admin.js';
import { callableOptions } from '../lib/callable.js';
import { requireMember, requireUser } from '../lib/context.js';
import { clubOf } from '../lib/clubs.js';
import { parseInput } from '../lib/parseInput.js';

const MAX_DEVICES = 10;

export async function updateMyContactHandler(
  req: CallableRequest<UpdateMyContactInput>,
): Promise<{ ok: true }> {
  const input = parseInput(UpdateMyContactInputSchema, req.data);
  const cp = await clubOf(input);
  const caller = await requireMember(req, cp);

  if (input.phone !== undefined) {
    await db
      .doc(cp.member(caller.uid))
      .set({ phone: input.phone, updatedAt: new Date().toISOString() }, { merge: true });
  }

  return { ok: true };
}

export const updateMyContact = onCall(callableOptions, updateMyContactHandler);

export async function updateMyPrefsHandler(
  req: CallableRequest<UpdateMyPrefsInput>,
): Promise<{ ok: true }> {
  const input = parseInput(UpdateMyPrefsInputSchema, req.data);
  const caller = await requireUser(req);

  await db
    .doc(paths.userPrivate(caller.uid))
    .set({ notificationPrefs: input, updatedAt: new Date().toISOString() }, { merge: true });

  return { ok: true };
}

export const updateMyPrefs = onCall(callableOptions, updateMyPrefsHandler);

/**
 * `setHiddenClubs` (plan §21 B14.6): which of the caller's clubs the merged
 * My card and Calendar leave out. A display preference on `users/{uid}` —
 * it grants and removes nothing, and hiding a club changes no membership.
 *
 * Only clubs the caller is an active member of are kept, and never all of
 * them: at least one club always stays shown.
 */
export async function setHiddenClubsHandler(
  req: CallableRequest<SetHiddenClubsInput>,
): Promise<{ ok: true; hiddenClubIds: string[] }> {
  const input = parseInput(SetHiddenClubsInputSchema, req.data);
  const caller = await requireUser(req);
  const ref = db.doc(paths.user(caller.uid));

  const hiddenClubIds = await db.runTransaction(async (tx) => {
    const user = (await tx.get(ref)).data() as UserDoc | undefined;
    const mine = user?.clubIds ?? [];
    const hidden = mine.filter((id) => input.hiddenClubIds.includes(id));
    if (mine.length > 0 && hidden.length === mine.length) {
      throw new HttpsError('failed-precondition', 'At least one club must stay shown.');
    }
    tx.set(ref, { id: caller.uid, hiddenClubIds: hidden, updatedAt: new Date().toISOString() }, { merge: true });
    return hidden;
  });

  return { ok: true, hiddenClubIds };
}

export const setHiddenClubs = onCall(callableOptions, setHiddenClubsHandler);

export async function registerDeviceHandler(
  req: CallableRequest<RegisterDeviceInput>,
): Promise<{ ok: true }> {
  const input = parseInput(RegisterDeviceInputSchema, req.data);
  const caller = await requireUser(req);
  const ref = db.doc(paths.userPrivate(caller.uid));

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) {
      throw new HttpsError('not-found', 'Profile not found.');
    }
    const data = snap.data() as MemberPrivate;
    const devices = data.devices ?? [];
    const now = new Date().toISOString();
    const newDevice: RegisteredDevice = {
      token: input.token,
      platform: input.platform,
      label: input.label,
      lastSeenAt: now,
    };

    const existingIndex = devices.findIndex((d) => d.token === input.token);
    let next: RegisteredDevice[];
    if (existingIndex >= 0) {
      next = [...devices];
      next[existingIndex] = newDevice;
    } else if (devices.length < MAX_DEVICES) {
      next = [...devices, newDevice];
    } else {
      // Cap at 10: evict the oldest by lastSeenAt, then add the new one.
      const oldestFirst = [...devices].sort((a, b) => a.lastSeenAt.localeCompare(b.lastSeenAt));
      next = [...oldestFirst.slice(1), newDevice];
    }

    tx.set(ref, { devices: next, updatedAt: now }, { merge: true });
  });

  return { ok: true };
}

export const registerDevice = onCall(callableOptions, registerDeviceHandler);

export async function unregisterDeviceHandler(
  req: CallableRequest<UnregisterDeviceInput>,
): Promise<{ ok: true }> {
  const input = parseInput(UnregisterDeviceInputSchema, req.data);
  const caller = await requireUser(req);
  const ref = db.doc(paths.userPrivate(caller.uid));

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return;
    const data = snap.data() as MemberPrivate;
    const devices = (data.devices ?? []).filter((d) => d.token !== input.token);
    tx.set(ref, { devices, updatedAt: new Date().toISOString() }, { merge: true });
  });

  return { ok: true };
}

export const unregisterDevice = onCall(callableOptions, unregisterDeviceHandler);
