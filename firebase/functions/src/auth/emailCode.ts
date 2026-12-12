/**
 * Emailed 6-digit login code (plan §8.2, §8.3, §9.2 `requestLoginCode` /
 * `verifyLoginCode`). No magic links — see `email/templates/loginCode.ts`.
 *
 * Handlers are exported unwrapped (`requestLoginCodeHandler` /
 * `verifyLoginCodeHandler`) alongside the deployed `onCall` exports so tests
 * can invoke them directly with a fake `CallableRequest` — see
 * `src/testing/README.md`.
 */
import { createHash, createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { onCall, HttpsError, type CallableRequest } from 'firebase-functions/v2/https';
import {
  RequestLoginCodeInputSchema,
  PRODUCT_NAME,
  VerifyLoginCodeInputSchema,
  paths,
  type EmailLoginCode,
  type RequestLoginCodeInput,
  type RequestLoginCodeResult,
  type VerifyLoginCodeInput,
  type VerifyLoginCodeResult,
} from '@obc/shared';
import { auth, db } from '../lib/admin.js';
import { activeMembershipsOf, brandNameForClubs } from '../lib/clubs.js';
import { startConfirmClocks } from '../visitors/promotion.js';
import { callableOptions } from '../lib/callable.js';
import { assertRateLimit } from '../lib/rateLimit.js';
import { clientIpFromForwardedFor, trustedHopsFromEnv } from '../lib/clientIp.js';
import { logger } from '../lib/logger.js';
import { LOGIN_CODE_PEPPER, EMAIL_SECRETS } from '../lib/secrets.js';
import { getEmailProvider } from '../email/provider.js';
import { loginCodeEmail } from '../email/templates/loginCode.js';
import { parseInput } from '../lib/parseInput.js';
import { issueInvitationTicket, offersFor, openInvitationsFor } from '../members/invitations.js';

const TTL_MINUTES = Number(process.env.LOGIN_CODE_TTL_MINUTES ?? 10);
const MAX_ATTEMPTS = Number(process.env.LOGIN_CODE_MAX_ATTEMPTS ?? 5);
/**
 * Minimum wall-clock time for `requestLoginCode` regardless of outcome (plan
 * §8.2 "uniform response + timing"). Two things make the timing uniform:
 *
 *  1. Equal work. The known-and-active path sends an email, which on a real
 *     SMTP relay is dominated by connect + STARTTLS + AUTH. The unknown /
 *     inactive path therefore performs the same handshake via
 *     `EmailProvider.warm()` (security review 2026-11-16, M2) so neither
 *     path is systematically faster than the other.
 *  2. A floor. Whatever work was done, the handler sleeps until at least this
 *     many milliseconds have elapsed, masking the small residual differences
 *     (one Firestore write, a member-doc read, the DATA phase of the send).
 *
 * 1 200 ms rather than the original 400: the old value sat *below* a typical
 * relay round-trip, so it only ever padded the unknown path and the known
 * path leaked through in SMTP time. When the floor is exceeded a
 * `login_code_uniform_floor_exceeded` warning is logged (no email, just the
 * overrun) so ops can raise `LOGIN_CODE_UNIFORM_RESPONSE_MS` if the relay is
 * slower than this in practice.
 */
const UNIFORM_RESPONSE_TARGET_MS = Number(process.env.LOGIN_CODE_UNIFORM_RESPONSE_MS ?? 1200);

const INVALID_CODE_MESSAGE = 'That code is not valid. Request a new one.';

function emailDocId(emailLower: string): string {
  return createHash('sha256').update(emailLower).digest('hex');
}

function computeCodeHmac(pepper: string, emailLower: string, code: string): string {
  return createHmac('sha256', pepper).update(`${emailLower}:${code}`).digest('hex');
}

/**
 * Per-IP bucket subject. A callable is reached directly on Cloud Run, so the
 * platform appends exactly one `x-forwarded-for` entry — the real client —
 * and `TRUSTED_PROXY_HOPS` defaults to 0 (take the last). Never the first
 * entry: that is whatever the caller chose to send (security review
 * 2026-11-16, M1; see `lib/clientIp.ts`).
 */
function clientIp(req: CallableRequest): string {
  return clientIpFromForwardedFor(
    req.rawRequest?.headers?.['x-forwarded-for'],
    req.rawRequest?.ip,
    trustedHopsFromEnv('TRUSTED_PROXY_HOPS', 0),
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function requestLoginCodeHandler(
  req: CallableRequest<RequestLoginCodeInput>,
): Promise<RequestLoginCodeResult> {
  const start = Date.now();
  const input = parseInput(RequestLoginCodeInputSchema, req.data);
  const emailLower = input.email;
  const ip = clientIp(req);

  // Rate limits first (plan §8.2 step 2) — a burst is rejected immediately,
  // deliberately breaking the uniform-timing guarantee below, which only
  // covers the known-vs-unknown-email distinction.
  // Per-email limit is the real brute-force/bombing control. The per-IP limit
  // is deliberately loose: the club's own wifi puts many members behind one
  // NAT address on a session afternoon.
  await assertRateLimit('loginCode:email', emailLower, 3, 15 * 60);
  await assertRateLimit('loginCode:requestIp', ip, 30, 60 * 60);

  let uid: string | undefined;
  try {
    const userRecord = await auth.getUserByEmail(emailLower);
    uid = userRecord.uid;
  } catch {
    uid = undefined;
  }

  let isActiveMember = false;
  let brand = PRODUCT_NAME;
  if (uid) {
    // Sign-in is about the person, not a club: any active membership will do.
    const memberships = await activeMembershipsOf(uid);
    isActiveMember = memberships.length > 0;
    brand = await brandNameForClubs(memberships.map((m) => m.cp.clubId));
  }

  // Someone invited to join a club (plan §21 B15.1) is sent a code like a
  // member: typing it is how they prove the address is theirs. The lookup
  // runs for every request, known or not, so it adds the same work to each.
  const invitedTo = await openInvitationsFor(emailLower);
  if (!isActiveMember && invitedTo.length > 0) {
    brand = await brandNameForClubs([...new Set(invitedTo.map((i) => i.cp.clubId))]);
  }

  const provider = getEmailProvider();

  if ((uid && isActiveMember) || invitedTo.length > 0) {
    const code = randomInt(0, 1_000_000).toString().padStart(6, '0');
    const codeHmac = computeCodeHmac(LOGIN_CODE_PEPPER.value(), emailLower, code);
    const doc: EmailLoginCode = {
      id: emailDocId(emailLower),
      codeHmac,
      expiresAt: new Date(start + TTL_MINUTES * 60_000).toISOString(),
      attempts: 0,
      createdAt: new Date().toISOString(),
    };
    // Overwrite any prior doc for this email (plan §8.2: "new request
    // invalidates old").
    await db.collection('emailCodes').doc(doc.id).set(doc);

    const email = loginCodeEmail(code, brand);
    await provider.send({ to: emailLower, subject: email.subject, text: email.text, html: email.html });
  } else {
    // Equal work for the "no" path — see UNIFORM_RESPONSE_TARGET_MS. A warm
    // failure must not change the response or its timing profile any more
    // than a send failure would, so it is swallowed here.
    try {
      await provider.warm();
    } catch {
      logger.warn('login_code_warm_failed', {});
    }
  }

  // Generic event with no field that identifies the email, known or not.
  logger.info('login_code_requested', {});

  const elapsed = Date.now() - start;
  const remaining = UNIFORM_RESPONSE_TARGET_MS - elapsed;
  if (remaining > 0) {
    await sleep(remaining);
  } else {
    // The floor no longer masks the work — timing is now "equal work" only.
    // Overrun in ms, nothing that identifies the request.
    logger.warn('login_code_uniform_floor_exceeded', { overByMs: -remaining });
  }

  return { ok: true };
}

export const requestLoginCode = onCall(
  { ...callableOptions, secrets: [LOGIN_CODE_PEPPER, ...EMAIL_SECRETS] },
  requestLoginCodeHandler,
);

export async function verifyLoginCodeHandler(
  req: CallableRequest<VerifyLoginCodeInput>,
): Promise<VerifyLoginCodeResult> {
  const input = parseInput(VerifyLoginCodeInputSchema, req.data);
  const emailLower = input.email;
  const ip = clientIp(req);

  await assertRateLimit('loginCode:verifyEmail', emailLower, 10, 15 * 60);
  await assertRateLimit('loginCode:verifyIp', ip, 60, 60 * 60);

  const pepper = LOGIN_CODE_PEPPER.value();
  const ref = db.collection('emailCodes').doc(emailDocId(emailLower));

  const ok = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return false;

    const data = snap.data() as EmailLoginCode;
    const attempts = data.attempts + 1;

    if (attempts > MAX_ATTEMPTS) {
      tx.delete(ref);
      return false;
    }
    tx.update(ref, { attempts });

    if (data.consumedAt) return false;
    if (new Date(data.expiresAt).getTime() < Date.now()) return false;

    const expected = Buffer.from(computeCodeHmac(pepper, emailLower, input.code), 'hex');
    const actual = Buffer.from(data.codeHmac, 'hex');
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
      return false;
    }

    tx.update(ref, { consumedAt: new Date().toISOString() });
    return true;
  });

  if (!ok) {
    throw new HttpsError('invalid-argument', INVALID_CODE_MESSAGE);
  }

  // The emailCodes doc is keyed by email hash only (no uid) — re-resolve.
  // Defence in depth: the code was only issued to an active member or an
  // invited address, but a member may have been deactivated (or the account
  // have vanished) inside the code's 10-minute window. (`beforeSignIn` would
  // also reject the custom token, but do not rely on it.)
  let memberUid: string | undefined;
  try {
    const userRecord = await auth.getUserByEmail(emailLower);
    if (!userRecord.disabled && (await activeMembershipsOf(userRecord.uid)).length > 0) memberUid = userRecord.uid;
  } catch {
    memberUid = undefined;
  }

  // Invitations to join a club (plan §21 B15.1). The code has just proved the
  // address is theirs; the ticket carries that proof to
  // `respondToMemberInvitation`, since an invitee has no account to sign in to.
  const invitedTo = await openInvitationsFor(emailLower);
  if (!memberUid && invitedTo.length === 0) {
    throw new HttpsError('invalid-argument', INVALID_CODE_MESSAGE);
  }

  const result: VerifyLoginCodeResult = {};
  if (memberUid) {
    result.token = await auth.createCustomToken(memberUid);
    await db.doc(paths.userPrivate(memberUid)).set({ lastLoginAt: new Date().toISOString() }, { merge: true });
    // Bookings made with them before they joined: their week to confirm starts now.
    await startConfirmClocks(memberUid);
  }
  if (invitedTo.length > 0) {
    result.invitations = await offersFor(invitedTo);
    result.ticket = await issueInvitationTicket(emailLower);
  }
  return result;
}

export const verifyLoginCode = onCall(
  { ...callableOptions, secrets: [LOGIN_CODE_PEPPER, ...EMAIL_SECRETS] },
  verifyLoginCodeHandler,
);
