/**
 * Scheduled jobs (plan §9.2 "Scheduled", §16 Phase 5): `sendSessionReminders`
 * (08:00 NZ), `sendDailyDigest` (17:00 NZ), `purgeExpired` (03:30 NZ). Every
 * job's actual logic lives in a plain `runXxx(now?)` async function so tests
 * can call it directly with a fixed clock — Cloud Scheduler does not fire in
 * the Firestore/Auth-only emulator this repo's test suite starts
 * (`npm run test:emu` — see `firebase.json`), and a fixed `now` is required
 * to test the NZ-calendar-day maths deterministically (plan §17, DST cases).
 */
import { FieldValue } from 'firebase-admin/firestore';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import {
  addDaysNZ,
  paths,
  todayNZ,
  type Entry,
  type Invite,
  type MemberPrivate,
  type Notification,
  type NotificationType,
  type Session,
  type Visitor,
  type ClubPaths,
} from '@obc/shared';
import { db } from '../lib/admin.js';
import { activePersonIds, allClubs, brandNameFor } from '../lib/clubs.js';
import { audit } from '../lib/audit.js';
import { BatchWriter } from '../lib/batchWriter.js';
import { logger } from '../lib/logger.js';
import { EMAIL_SECRETS } from '../lib/secrets.js';
import { getEmailProvider } from '../email/provider.js';
import { digestEmail } from '../email/templates/digest.js';
import { createNotification } from './create.js';

const REGION = 'australia-southeast1';
const NZ_TIME_ZONE = 'Pacific/Auckland';

/** Kept in lockstep with `dispatch.ts`'s list — these never wait for a digest. */
const ALWAYS_IMMEDIATE_EMAIL_TYPES: readonly NotificationType[] = ['security', 'broadcast', 'on_behalf_action'];

/* ------------------------------ sendSessionReminders ------------------------- */

/**
 * The reminder body (plan §9.2 row / task brief §C): names the series (falls
 * back to the session's title, e.g. for a Holiday Bridge single) and who the
 * member is playing with, or that they are listed as looking for a partner.
 */
async function reminderContent(cp: ClubPaths, entry: Entry): Promise<{ title: string; body: string }> {
  const year = Number(entry.date.slice(0, 4));
  const sessionSnap = await db.doc(cp.session(year, entry.sessionId)).get();
  const session = sessionSnap.data() as Session | undefined;
  const label = session?.seriesName ?? session?.title ?? 'bridge';
  const title = `Reminder: ${entry.date}`;

  if (entry.status === 'looking_for_partner' || entry.status === 'available') {
    return { title, body: `You're listed as looking for a partner on ${entry.date} (${label}).` };
  }
  if (entry.teamId) {
    return { title, body: `You're playing ${label} on ${entry.date} with your team.` };
  }
  if (entry.status === 'substituted' && entry.substitute) {
    return { title, body: `${entry.substitute.displayName} is standing in for you on ${entry.date} (${label}).` };
  }
  if (entry.partner) {
    return { title, body: `You're playing ${label} on ${entry.date} with ${entry.partner.displayName}.` };
  }
  return { title, body: `You're playing ${label} on ${entry.date}.` };
}

export interface ReminderReport {
  sent: number;
}

export async function runSendSessionReminders(now: Date = new Date()): Promise<ReminderReport> {
  let sent = 0;
  for (const cp of await allClubs()) {
    sent += await sendSessionRemindersForClub(cp, now);
  }
  logger.info('send_session_reminders_done', { sent });
  return { sent };
}

/** One club's reminders: its active members' entries in that club. */
async function sendSessionRemindersForClub(cp: ClubPaths, now: Date): Promise<number> {
  let sent = 0;
  const membersSnap = await db.collection(cp.members()).where('active', '==', true).get();

  for (const memberDoc of membersSnap.docs) {
    const memberId = memberDoc.id;
    const privateSnap = await db.doc(paths.userPrivate(memberId)).get();
    const mp = privateSnap.data() as MemberPrivate | undefined;
    if (!mp?.notificationPrefs.reminders) continue;

    const targetDate = addDaysNZ(todayNZ(now), mp.notificationPrefs.reminderDaysBefore);
    const entriesSnap = await db
      .collection(cp.entries())
      .where('memberId', '==', memberId)
      .where('date', '==', targetDate)
      .get();
    if (entriesSnap.empty) continue;

    // One query per member (not per entry) for existing reminders — an
    // equality-only compound query (`memberId`, `type`), so no composite
    // index is required; `data.entryId` is matched in code.
    const existingSnap = await db
      .collection(paths.notifications())
      .where('memberId', '==', memberId)
      .where('type', '==', 'session_reminder')
      .get();
    const alreadyReminded = new Set(existingSnap.docs.map((d) => (d.data() as Notification).data.entryId));

    for (const entryDoc of entriesSnap.docs) {
      const entry = entryDoc.data() as Entry;
      // `unavailable` (plan §21 B2) is "don't ask me for this session" — not a
      // booking, so it gets no reminder either, exactly like `cancelled`.
      if (entry.status === 'cancelled' || entry.status === 'unavailable') continue;
      if (alreadyReminded.has(entry.id)) continue;

      const { title, body } = await reminderContent(cp, entry);
      await createNotification(memberId, 'session_reminder', title, body, {
        entryId: entry.id,
        sessionId: entry.sessionId,
      });
      sent += 1;
    }
  }

  return sent;
}

export const sendSessionReminders = onSchedule(
  { schedule: '0 8 * * *', timeZone: NZ_TIME_ZONE, region: REGION, secrets: EMAIL_SECRETS },
  async () => {
    await runSendSessionReminders();
  },
);

/* -------------------------------- sendDailyDigest ----------------------------- */

export interface DigestReport {
  emailsSent: number;
}

export async function runSendDailyDigest(now: Date = new Date()): Promise<DigestReport> {
  let emailsSent = 0;
  const cutoffIso = new Date(now.getTime() - 24 * 3600 * 1000).toISOString();

  // The digest is per person — one email however many clubs they are in —
  // because notifications are person-level (plan §21 B14.5).
  for (const memberId of await activePersonIds()) {
    const privateSnap = await db.doc(paths.userPrivate(memberId)).get();
    const mp = privateSnap.data() as MemberPrivate | undefined;
    if (!mp || !mp.notificationPrefs.email || mp.notificationPrefs.digest !== 'daily') continue;

    const notifSnap = await db
      .collection(paths.notifications())
      .where('memberId', '==', memberId)
      .where('createdAt', '>=', cutoffIso)
      .get();

    const pending = notifSnap.docs
      .map((d) => d.data() as Notification)
      .filter((n) => !n.channelsSent.includes('email') && !ALWAYS_IMMEDIATE_EMAIL_TYPES.includes(n.type));
    if (pending.length === 0) continue;

    const content = digestEmail(
      pending.map((n) => ({ title: n.title, body: n.body })),
      await brandNameFor(memberId),
    );
    await getEmailProvider().send({ to: mp.emailLower, subject: content.subject, text: content.text, html: content.html });
    emailsSent += 1;

    const writer = new BatchWriter();
    for (const n of pending) {
      writer.update(db.doc(paths.notification(n.id)), {
        channelsSent: FieldValue.arrayUnion('email'),
        updatedAt: new Date().toISOString(),
      });
    }
    await writer.flush();
  }

  logger.info('send_daily_digest_done', { emailsSent });
  return { emailsSent };
}

export const sendDailyDigest = onSchedule(
  { schedule: '0 17 * * *', timeZone: NZ_TIME_ZONE, region: REGION, secrets: EMAIL_SECRETS },
  async () => {
    await runSendDailyDigest();
  },
);

/* ---------------------------------- purgeExpired ------------------------------ */

const RATE_LIMIT_MAX_AGE_MS = 24 * 3600 * 1000;
const VISITOR_UNUSED_MONTHS = 18;
const NOTIFICATION_MAX_AGE_DAYS = 180;
/**
 * Audit-log retention (plan §8.1 "audit log retained 2 years"; the in-app
 * privacy statement says the same). Until the 2026-11-16 security review
 * (L4) nothing enforced it — rows accumulated indefinitely.
 */
const AUDIT_LOG_RETENTION_YEARS = 2;
/** Import reports (`imports/{id}`) follow the audit log's retention (security review L9). */
const IMPORT_RETENTION_YEARS = 2;

/** Every visitorId referenced by a non-cancelled entry dated today or later. */
async function visitorIdsWithFutureEntries(cp: ClubPaths, now: Date): Promise<Set<string>> {
  const today = todayNZ(now);
  const snap = await db.collection(cp.entries()).where('date', '>=', today).get();
  const ids = new Set<string>();
  for (const doc of snap.docs) {
    const entry = doc.data() as Entry;
    if (entry.status === 'cancelled') continue;
    for (const ref of [entry.partner, entry.substitute, entry.partnerSubstitute]) {
      if (ref?.kind === 'visitor') ids.add(ref.visitorId);
    }
  }
  return ids;
}

export interface PurgeReport {
  emailCodesDeleted: number;
  rateLimitsDeleted: number;
  invitesExpired: number;
  visitorsPurged: number;
  notificationsDeleted: number;
  auditLogDeleted: number;
  importsDeleted: number;
}

/** The club-owned part of the purge: stale invites, unused visitors, old audit rows and import reports. */
async function purgeClub(cp: ClubPaths, now: Date, writer: BatchWriter, counts: PurgeReport): Promise<void> {
  const nowIso = now.toISOString();

  // 3. pending invites past expiresAt -> expired, notify the sender.
  const invitesSnap = await db
    .collection(cp.invites())
    .where('status', '==', 'pending')
    .where('expiresAt', '<', nowIso)
    .get();
  for (const doc of invitesSnap.docs) {
    const invite = doc.data() as Invite;
    writer.update(doc.ref, { status: 'expired', updatedAt: nowIso });
    counts.invitesExpired += 1;
    await createNotification(
      invite.fromMemberId,
      'invite_expired',
      'Your invite expired',
      invite.replacesVisitorId
        ? 'A session you booked with someone before they joined was not confirmed by them in time. Your booking stays as it is—cancel it if you no longer want it.'
        : 'Your partner invite expired without a response.',
      { inviteId: invite.id },
    );
  }

  // 4. visitors unused 18+ months with no future non-cancelled entries -> delete.
  const visitorCutoff = new Date(now);
  visitorCutoff.setUTCMonth(visitorCutoff.getUTCMonth() - VISITOR_UNUSED_MONTHS);
  const busyVisitorIds = await visitorIdsWithFutureEntries(cp, now);
  const visitorsSnap = await db.collection(cp.visitors()).where('lastUsedAt', '<', visitorCutoff.toISOString()).get();
  for (const doc of visitorsSnap.docs) {
    const visitor = doc.data() as Visitor;
    if (busyVisitorIds.has(visitor.id)) continue;
    writer.delete(doc.ref);
    counts.visitorsPurged += 1;
    // No member is "acting" for an automated purge; `'system'` is the
    // sentinel actor id for scheduled-job audit rows (there is no earlier
    // convention in this codebase for a system actor — the nightly pairing
    // sweep this mirrors is Phase 6).
    await audit(cp, {
      actorMemberId: 'system',
      action: 'visitor_purged',
      targetMemberId: visitor.createdByMemberId,
      entityRef: cp.visitor(visitor.id),
    });
  }

  // 6. auditLog rows older than the 2-year retention window -> delete.
  // Erasure (`eraseMember`) deliberately leaves audit rows alone so the
  // accountability trail survives the member; this is the one place they
  // ever go, and only by age.
  const auditCutoff = new Date(now);
  auditCutoff.setUTCFullYear(auditCutoff.getUTCFullYear() - AUDIT_LOG_RETENTION_YEARS);
  const auditSnap = await db.collection(cp.auditLog()).where('at', '<', auditCutoff.toISOString()).get();
  for (const doc of auditSnap.docs) {
    writer.delete(doc.ref);
    counts.auditLogDeleted += 1;
  }

  // 7. import reports older than the retention window -> delete. They are
  // server-only and already redacted of raw CSV rows, but still name members
  // in warnings; nothing reads them after the admin's screen closes.
  const importCutoff = new Date(now);
  importCutoff.setUTCFullYear(importCutoff.getUTCFullYear() - IMPORT_RETENTION_YEARS);
  const importsSnap = await db.collection(cp.imports()).where('startedAt', '<', importCutoff.toISOString()).get();
  for (const doc of importsSnap.docs) {
    writer.delete(doc.ref);
    counts.importsDeleted += 1;
  }
}

export async function runPurgeExpired(now: Date = new Date()): Promise<PurgeReport> {
  const nowIso = now.toISOString();
  const writer = new BatchWriter();
  const counts: PurgeReport = {
    emailCodesDeleted: 0,
    rateLimitsDeleted: 0,
    invitesExpired: 0,
    visitorsPurged: 0,
    notificationsDeleted: 0,
    auditLogDeleted: 0,
    importsDeleted: 0,
  };

  // 1. emailCodes past expiry.
  const codesSnap = await db.collection(paths.emailCodes()).where('expiresAt', '<', nowIso).get();
  for (const doc of codesSnap.docs) {
    writer.delete(doc.ref);
    counts.emailCodesDeleted += 1;
  }

  // 2. rateLimits older than 1 day.
  const rateLimitCutoffIso = new Date(now.getTime() - RATE_LIMIT_MAX_AGE_MS).toISOString();
  const rateLimitsSnap = await db.collection(paths.rateLimits()).where('windowStart', '<', rateLimitCutoffIso).get();
  for (const doc of rateLimitsSnap.docs) {
    writer.delete(doc.ref);
    counts.rateLimitsDeleted += 1;
  }

  // 3, 4, 6, 7: everything a club owns, club by club.
  for (const cp of await allClubs()) {
    await purgeClub(cp, now, writer, counts);
  }

  // 5. notifications older than 180 days -> delete.
  const notificationCutoffIso = new Date(now.getTime() - NOTIFICATION_MAX_AGE_DAYS * 24 * 3600 * 1000).toISOString();
  const notificationsSnap = await db.collection(paths.notifications()).where('createdAt', '<', notificationCutoffIso).get();
  for (const doc of notificationsSnap.docs) {
    writer.delete(doc.ref);
    counts.notificationsDeleted += 1;
  }

  await writer.flush();
  logger.info('purge_expired_done', { ...counts });
  return counts;
}

export const purgeExpired = onSchedule(
  { schedule: '30 3 * * *', timeZone: NZ_TIME_ZONE, region: REGION },
  async () => {
    await runPurgeExpired();
  },
);
