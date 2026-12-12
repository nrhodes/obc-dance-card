/**
 * Firestore document shapes. Collection paths are given in comments; see
 * `docs/data-model.md` for the full picture and `firestore.rules` for who may
 * read/write each one.
 *
 * Convention: every stored document includes its own `id` field mirroring the
 * Firestore document id, so a document carried around in client state is
 * self-describing.
 */

import type {
  AuditAction,
  DigestMode,
  EntryStatus,
  InviteKind,
  InviteScope,
  InviteStatus,
  MemberCohort,
  MemberGrade,
  MemberRole,
  NotificationChannel,
  NotificationType,
  PartnerKind,
  ProgrammeStatus,
  ScoringType,
  SeriesFormat,
  SessionKind,
  TeamStatus,
  Weekday,
  ClubKind,
  ClubStatus,
  PlatformAuditAction,
  MemberInvitationStatus,
  MemberInvitesMode,
} from './enums.js';
import type { EmailLower, Id, IsoDate, IsoDateTime, Timestamps, TimeOfDay } from './primitives.js';

/* -------------------------------------------------------------------------- */
/* members/{memberId} — public-to-members profile                           */
/* -------------------------------------------------------------------------- */

/**
 * `memberId` is the Firebase Auth uid. Created only by `importMembers` or
 * `addMember` (both via `provisionMember`). No
 * email, no tokens: those live in `MemberPrivate`.
 */
export interface Member extends Timestamps {
  id: Id;
  firstName: string;
  lastName: string;
  phone: string;
  /**
   * Denormalised from memberPrivate.emailLower for the members directory
   * (decided 2026-09-05); memberPrivate remains the source of truth for
   * login. Optional: members created before the backfill lack it until
   * `backfill-member-emails.ts` runs — UI must tolerate absence.
   */
  email?: string;
  grade: MemberGrade;
  role: MemberRole;
  /**
   * App-Store-review cohort partition (decided 2026-09-05, plan §8.1):
   * `'club'` for every real member, `'review'` only for fake accounts
   * `provision-review-cohort.ts` creates. Required on every new write;
   * treated as always-present after `backfill-cohort.ts` runs once against
   * an existing project. Never settable by an import — see `MEMBER_COHORTS`.
   */
  cohort: MemberCohort;
  /** False once a member leaves the club; row is kept, never hard-deleted. */
  active: boolean;
  /** Set when this member was created/updated by a CSV import. */
  lastImportId?: Id;
  /**
   * NZ Bridge computer number, when the member gave one on joining by
   * invitation (plan §21 B15.1). Kept so a yearly re-grade can be done from
   * NZ Bridge's own file. Optional; digits only.
   */
  nzbNumber?: string;
  /** Set by `deactivateMember`; `eraseMember`'s 30-day wait is measured from here. */
  deactivatedAt?: IsoDateTime;
  /** Set by `eraseMember`, once PII has been scrubbed (§8.1 "Privacy law"). */
  erasedAt?: IsoDateTime;
}

/* -------------------------------------------------------------------------- */
/* memberPrivate/{memberId} — owner + admin only                            */
/* -------------------------------------------------------------------------- */

export interface NotificationPrefs {
  push: boolean;
  email: boolean;
  /** Pre-session reminder N days ahead (see `reminderDaysBefore`). */
  reminders: boolean;
  /** Opt-in to "someone is looking for a partner" alerts. */
  matchmakingAlerts: boolean;
  /** How email notifications are batched. */
  digest: DigestMode;
  /** Days before a session to send the reminder, when `reminders` is on. */
  reminderDaysBefore: number;
}

export interface RegisteredDevice {
  /** FCM registration token (iOS) or web-push token. */
  token: string;
  platform: 'ios' | 'web';
  label?: string;
  lastSeenAt: IsoDateTime;
}

/* -------------------------------------------------------------------------- */
/* clubs/{clubId} and users/{uid} (plan §21 B14.2)                             */
/* -------------------------------------------------------------------------- */

/** A bridge club. Everything it owns lives under `clubs/{clubId}/…`. */
export interface Club extends Timestamps {
  /** Stable, URL-safe slug; also the document id. Never renamed. */
  id: Id;
  name: string;
  /** For badges and compact headers. */
  shortName: string;
  /** IANA zone the club's dates and cutoffs are reckoned in. */
  timezone: string;
  status: ClubStatus;
  /**
   * Whether the club itself has approved the programme (plan §21 B14.7).
   * Decides how its emails are signed. Absent means `'grassroots'`: mail must
   * never look as though the committee sent it unless a platform admin has
   * said the club is official.
   */
  kind?: ClubKind;
  /** Accent colour for this club's badge, `#rrggbb`. Optional. */
  colour?: string;
  /**
   * The address a visitor is told to write to if they want their details
   * removed (plan §12, visitor courtesy emails). Optional; without it the
   * email says to ask the member who signed them up.
   */
  contactEmail?: string;
  /**
   * Where the club plays, as one line ("12 Example Street, Orewa"). Optional;
   * when set it follows the club's name in each calendar event's location,
   * so calendar apps can offer a map and travel time.
   */
  address?: string;
  /**
   * Web addresses that are this club's own front door (plan §21 B14.9), as
   * lower-case hosts ("obc-dance-card.web.app"). Someone not yet signed in
   * who arrives at one sees this club's name on the sign-in page. It is
   * presentation only and grants nothing. Optional; a host belongs to at
   * most one club.
   */
  hostnames?: string[];
  /**
   * Set once, when the stage-1b copy of this club's pre-club data was
   * declared finished (plan §21 B14.8). The migration refuses to copy again
   * after this. Absent on a club created natively.
   */
  migratedFromLegacyAt?: IsoDateTime;
  /**
   * Whether members may invite other members (plan §21 B15.1). Absent means
   * `'off'`. Set by one of the club's admins (`setMemberInvites`).
   */
  memberInvites?: MemberInvitesMode;
}

/**
 * `platformAdmins/{uid}` — its existence is the grant (plan §21 B14.3).
 * A platform admin creates and suspends clubs and appoints their admins;
 * inside a club they have no rights beyond their own membership of it.
 */
export interface PlatformAdmin {
  id: Id;
  grantedAt: IsoDateTime;
  /** `'bootstrap-script'`, or the uid of whoever ran the grant. */
  grantedBy: string;
}

/** `platformAuditLog/{id}` — server-only. */
export interface PlatformAuditEntry {
  id: Id;
  at: IsoDateTime;
  actorUid: Id;
  action: PlatformAuditAction;
  clubId?: Id;
  /** The person an appointment or removal concerned. */
  targetUid?: Id;
  /** Field names and non-personal values only — never a name, email or phone. */
  detail?: Record<string, unknown>;
}

/**
 * The person, independent of any club. `clubIds` lists the clubs they hold an
 * ACTIVE membership of. Maintained only by the server, whenever a membership
 * is created, deactivated or reactivated. It is an index for clients and for
 * the rules' "signed-in person with at least one active membership" check —
 * never an authority on its own: every club-scoped rule and callable reads
 * the membership document itself.
 */
export interface UserDoc {
  id: Id;
  clubIds: Id[];
  /**
   * Clubs the person has chosen to leave out of the merged My card and
   * Calendar (plan §21 B14.6) — a display preference, set only through
   * `setHiddenClubs`, the same on every device. Absent means none. May name
   * a club the person has since left; readers ignore those. The HIDDEN set
   * is what is stored so that a club joined later shows by default.
   */
  hiddenClubIds?: Id[];
  updatedAt: IsoDateTime;
}

/**
 * `userPrivate/{uid}` — the person's private record (login email, devices,
 * notification prefs, iCal token). Named `MemberPrivate` from when it was
 * `memberPrivate/{memberId}`; it has always been per person, not per club.
 */
export interface MemberPrivate extends Timestamps {
  id: Id;
  /** Natural key. Always lower-cased. Unique across active + inactive members. */
  emailLower: EmailLower;
  notificationPrefs: NotificationPrefs;
  /** Max 10; oldest/least-recently-seen pruned first. */
  devices: RegisteredDevice[];
  /** Maintained by the server; never trust a client-supplied value. */
  hasPassword: boolean;
  lastLoginAt?: IsoDateTime;
  /**
   * Plan §21 B1: the plaintext iCal subscription feed token, when the member
   * has one. DEVIATION from the B1 sketch's "store hashed only" — recorded
   * deliberately: the owner must be able to re-display their subscription
   * URL (rotating on every view would break existing calendar subscriptions,
   * exactly like Google Calendar's re-displayable "secret address"). This
   * doc is already owner+admin read-only via rules and written only by
   * callables, so the token's confidentiality is no weaker than the
   * account's. The server-only `icalTokens/{sha256hex(token)}` doc is the
   * one actually consulted by the unauthenticated feed endpoint — this
   * plaintext copy exists purely so `getIcalFeed` can redisplay the URL.
   */
  icalToken?: string;
  icalTokenCreatedAt?: IsoDateTime;
}

export const DEFAULT_NOTIFICATION_PREFS: NotificationPrefs = {
  push: true,
  email: true,
  reminders: true,
  matchmakingAlerts: false,
  digest: 'immediate',
  reminderDaysBefore: 2,
};

/* -------------------------------------------------------------------------- */
/* visitors/{visitorId} — sponsor + admin only                               */
/* -------------------------------------------------------------------------- */

/**
 * A visitor belongs to the member who created it. Other members see only
 * `displayName`, denormalised onto entries (`PartnerRef`) — never this doc.
 */
export interface Visitor extends Timestamps {
  id: Id;
  /** Required, 1..80 chars. */
  displayName: string;
  /** Validated, lowercased, when present. */
  email?: string;
  phone?: string;
  createdByMemberId: Id;
  notes?: string;
  /** Opt-in courtesy emails on confirm/join/disband/cancel. Default false. */
  courtesyEmails: boolean;
  lastUsedAt: IsoDateTime;
  /**
   * Set by `importMembers` (§12.5) when a new member's email matches this
   * visitor's and the visitor still has a future non-cancelled entry (so the
   * doc is kept, rather than deleted, to keep denormalising `displayName`).
   */
  promotedToMemberId?: Id;
  /**
   * Set by `inviteMember` (plan §21 B15.1): this is someone the member has
   * invited to join the club. The partner search lists them alongside
   * members, so sessions can be booked with them before they join.
   */
  invitedToJoin?: boolean;
}

/* -------------------------------------------------------------------------- */
/* Partner references (denormalised onto entries)                           */
/* -------------------------------------------------------------------------- */

export type PartnerRef =
  | { kind: Extract<PartnerKind, 'member'>; memberId: Id; displayName: string }
  | { kind: Extract<PartnerKind, 'visitor'>; visitorId: Id; displayName: string };

/* -------------------------------------------------------------------------- */
/* programmes/{year}                                                         */
/* -------------------------------------------------------------------------- */

export interface Programme extends Timestamps {
  /** Document id is the 4-digit year as a string, e.g. "2027". */
  id: Id;
  year: number;
  status: ProgrammeStatus;
  importedAt?: IsoDateTime;
  publishedAt?: IsoDateTime;
}

/* programmes/{year}/weekdays/{weekday} */
export interface WeekdayProgramme extends Timestamps {
  /** Document id is the `Weekday` value. */
  id: Weekday;
  weekday: Weekday;
  /** Human label, e.g. "Monday Afternoon", "Tuesday (Juniors) Evening". */
  label: string;
  startTime: TimeOfDay;
  /** "Players must be seated by" time. */
  seatedByTime: TimeOfDay;
  partnerStewardMemberId?: Id;
  /** Free text, e.g. "No partner required". */
  notes?: string;
}

/* programmes/{year}/series/{seriesId} */
export interface Series extends Timestamps {
  id: Id;
  weekday: Weekday;
  name: string;
  scoring: ScoringType;
  format: SeriesFormat;
  /** "best N from M" sessions count, when the series uses it. */
  bestOf: { n: number; m: number } | null;
  /** Whether a one-week substitute may be recorded for this series. */
  allowSubstitute: boolean;
  /** Displayed, not enforced, e.g. "Max 1 open player, min 1 junior player". */
  eligibilityNote?: string;
  /** Any other note printed against the series, e.g. "note Jun 01 is holiday bridge". */
  generalNote?: string;
  /** Sort order within the weekday. */
  order: number;
  /** Every session id generated for this series, in date order. */
  sessionIds: Id[];
  /** Teams format only. Defaults 4/6. */
  teamMin: number;
  teamMax: number;
}

/* programmes/{year}/sessions/{sessionId} */
export interface Session extends Timestamps {
  id: Id;
  date: IsoDate;
  weekday: Weekday;
  /** Null for `holidayBridge` / `noBridge` sessions. */
  seriesId: Id | null;
  kind: SessionKind;
  /** e.g. series name, or "Holiday Bridge", "Labour Day", "Waitangi Day". */
  title: string;
  /** `noBridge` sessions are shown but cannot be signed up for. */
  partnerRequired: boolean;

  /** Denormalised for list rendering without a series lookup. */
  seriesName?: string;
  scoring?: ScoringType;
  format?: SeriesFormat;
}

/* -------------------------------------------------------------------------- */
/* entries/{sessionId}_{memberId}                                            */
/* -------------------------------------------------------------------------- */

/**
 * One member's dance-card entry for one session. The document id is
 * deterministic (`${sessionId}_${memberId}`): there can only ever be one entry
 * per member per session. Re-signing-up after a cancel updates the same doc.
 *
 * See plan §5.6 / §7 for the full invariants; `shared/src/pairing.ts` checks
 * them programmatically.
 */
export interface Entry extends Timestamps {
  id: Id;
  sessionId: Id;
  /** Denormalised from the session for range queries (noticeboard, reminders). */
  date: IsoDate;
  weekday: Weekday;
  seriesId: Id | null;
  memberId: Id;
  /**
   * Denormalised copy of `memberId`'s `Member.cohort`, stamped server-side at
   * write time (plan §8.1, decided 2026-09-05) — never trust a client value.
   * Exists purely so `firestore.rules` can prove a non-owning read is
   * cohort-scoped without an extra lookup (see the `entries` rule).
   */
  cohort: MemberCohort;
  status: EntryStatus;
  /** The other half of a member/visitor pairing; null while solo or on a team. */
  partner: PartnerRef | null;
  /** Shared by all entries of one pairing. Null for team entries and solo statuses. */
  pairingId: Id | null;
  /** Set for every entry that belongs to a team (Teams series). */
  teamId: Id | null;
  /** True for a session-only team substitute added by the captain. */
  teamSessionOnly: boolean;
  /** On the *covered* member's entry: who stands in this week. */
  substitute: PartnerRef | null;
  /** On the *remaining* member's entry: who their partner sent as a sub. */
  partnerSubstitute: PartnerRef | null;
  /** On a member-substitute's own entry: the memberId they are covering for. */
  isSubstituteFor: Id | null;

  note?: string;
  /** memberId of whoever created the entry (self, or an admin acting on behalf). */
  createdBy: Id;
  /** Set when an admin created/last changed this on behalf of the member. */
  onBehalfBy?: Id;
}

/* -------------------------------------------------------------------------- */
/* invites/{inviteId}                                                        */
/* -------------------------------------------------------------------------- */

export interface Invite extends Timestamps {
  id: Id;
  scope: InviteScope;
  /**
   * Set only for `scope: 'team'`. Absent (and every non-team invite) means
   * `'join'`. `'captaincy'` is `transferCaptaincy`'s offer to the new
   * captain — plan §9.2.
   */
  kind?: InviteKind;
  /**
   * Programme year the sessions belong to. Threaded through so later
   * lookups (respond/cancel) never have to re-derive it from a session id
   * shape (plan §5.4's two id forms aren't reliably splittable).
   */
  year: number;
  /** 1..N session ids this invite covers. */
  sessionIds: Id[];
  seriesId: Id | null;
  /** Set only for `scope: 'team'`. */
  teamId: Id | null;
  /** The captain, for team invites. */
  fromMemberId: Id;
  toMemberId: Id;
  status: InviteStatus;
  /** memberId of whoever sent it (self, or an admin acting on behalf). */
  createdBy: Id;
  onBehalfBy?: Id;
  respondedAt?: IsoDateTime;
  /** ISO instant; 7 days out or the first session's date, whichever is earlier. */
  expiresAt: IsoDateTime;
  /** <= 200 chars. */
  message?: string;
  /**
   * Set when this invite asks a NEW member to confirm sessions the sender
   * had already booked with them as a visitor, before they joined (plan §21
   * B15.1). Until it is answered those bookings stand as visitor bookings;
   * accepting turns each into an ordinary member pairing. The sender is
   * therefore NOT free on these sessions, unlike every other pending invite.
   */
  replacesVisitorId?: Id;
  /**
   * On a `replacesVisitorId` invite to someone who has never signed in: the
   * 7 days to answer have not started. `expiresAt` is the session's date
   * until their first sign-in, which sets it 7 days out (or the session's
   * date, whichever is earlier) and removes this flag.
   */
  expiryStartsAtSignIn?: boolean;
}

/* -------------------------------------------------------------------------- */
/* notifications/{notificationId}                                            */
/* -------------------------------------------------------------------------- */

export interface Notification extends Timestamps {
  id: Id;
  memberId: Id;
  type: NotificationType;
  title: string;
  body: string;
  /** Deep-link payload, e.g. `{ sessionId, inviteId }`. */
  data: Record<string, string>;
  channelsSent: NotificationChannel[];
  read: boolean;
  readAt?: IsoDateTime;
}

/* -------------------------------------------------------------------------- */
/* teams/{teamId} — one team, for one Teams-format series                   */
/* -------------------------------------------------------------------------- */

export interface TeamMemberEntry {
  ref: PartnerRef;
  joinedAt: IsoDateTime;
}

/**
 * `teamId` is deterministic: `${seriesId}-${captainMemberId}` at creation (a
 * captain has at most one team per series). Readable by all active members;
 * writable only by callables.
 */
export interface Team extends Timestamps {
  id: Id;
  year: number;
  seriesId: Id;
  /** Default "<Captain surname> team". */
  name: string;
  captainMemberId: Id;
  /**
   * Denormalised copy of the captain's `Member.cohort`, stamped server-side
   * at creation (plan §8.1, decided 2026-09-05) — same rationale as
   * `Entry.cohort`. A captaincy transfer never changes a team's cohort:
   * `transferCaptaincy` only offers the captaincy to an existing
   * same-cohort roster member, so the invariant holds without re-stamping.
   */
  cohort: MemberCohort;
  /** Includes the captain; members or visitors. */
  members: TeamMemberEntry[];
  status: TeamStatus;
  /**
   * Session-only substitutes who are visitors (plan §9.2
   * `addTeamSessionSubstitute`): keyed by `sessionId`, since a visitor sub
   * has no `entries` doc of its own to record it on. A member sub is
   * recorded as a `teamSessionOnly` entry instead (I9) and never appears
   * here. Additive field — absent means "none recorded".
   */
  sessionVisitors?: Record<Id, PartnerRef[]>;
}

/* -------------------------------------------------------------------------- */
/* auditLog/{entryId} — server-only, never client-readable/writable          */
/* -------------------------------------------------------------------------- */

export interface AuditLogEntry {
  id: Id;
  at: IsoDateTime;
  actorMemberId: Id;
  action: AuditAction;
  targetMemberId?: Id;
  /** Firestore path of the affected document, when there is a single one. */
  entityRef?: string;
  before?: unknown;
  after?: unknown;
  /** Free-form extra context, e.g. import counts. */
  detail?: Record<string, unknown>;
}

/* -------------------------------------------------------------------------- */
/* emailCodes/{emailHash} — server-only, never read by clients               */
/* -------------------------------------------------------------------------- */

/** Document id is `sha256(emailLower)`. */
export interface EmailLoginCode {
  id: Id;
  /** HMAC-SHA256(pepper, email + ':' + code). */
  codeHmac: string;
  expiresAt: IsoDateTime;
  attempts: number;
  consumedAt?: IsoDateTime;
  createdAt: IsoDateTime;
}

/* -------------------------------------------------------------------------- */
/* rateLimits/{bucket}:{sha256(subject)} — server-only                       */
/* -------------------------------------------------------------------------- */

export interface RateLimit {
  id: Id;
  windowStart: IsoDateTime;
  count: number;
}

/* -------------------------------------------------------------------------- */
/* icalTokens/{sha256hex(token)} — server-only, never client-readable        */
/* -------------------------------------------------------------------------- */

/**
 * Plan §21 B1: the server-only, hash-keyed side of a member's iCal feed
 * token — O(1) lookup for the unauthenticated `icalFeed` HTTP endpoint. At
 * most one per member. `id` is `sha256hex(token)`; the plaintext lives only
 * on `memberPrivate.icalToken` (owner+admin readable, for redisplay).
 */
export interface IcalToken {
  id: Id;
  memberId: Id;
  createdAt: IsoDateTime;
}

/* -------------------------------------------------------------------------- */
/* imports/{importId} — server-only                                          */
/* -------------------------------------------------------------------------- */

export interface ImportRecord {
  id: Id;
  kind: 'members' | 'programme';
  actorMemberId: Id;
  startedAt: IsoDateTime;
  finishedAt?: IsoDateTime;
  report?: unknown;
}

/* -------------------------------------------------------------------------- */
/* integrity/{runId} — server-only, written by the nightly sweep / admin      */
/* -------------------------------------------------------------------------- */

export interface IntegrityViolation {
  kind: 'pairing' | 'team';
  /** `pairingId` (pairing violations) or `teamId` (team violations). */
  id: Id;
  issues: string[];
}

export interface IntegrityRun {
  id: Id;
  at: IsoDateTime;
  repair: boolean;
  checkedSessions: number;
  checkedTeams: number;
  violations: IntegrityViolation[];
  repaired: number;
}

/* -------------------------------------------------------------------------- */
/* clubs/{clubId}/memberInvitations/{id} (plan §21 B15.1)                      */
/* -------------------------------------------------------------------------- */

/**
 * An invitation to join the club: what an inviter typed and how it stands.
 * Readable by the club's admins and by the members in `inviterMemberIds`, so
 * it holds NOTHING the invitee supplied: that is `MemberInvitationDetails`.
 *
 * The person becomes a member when, and only when, `acceptedAt` and
 * `approvedAt` are both set, in either order.
 */
export interface MemberInvitation extends Timestamps {
  id: Id;
  emailLower: EmailLower;
  /** As the first inviter typed them. */
  firstName: string;
  lastName: string;
  /** Everyone who has invited this person; the first is the original inviter. Never empty while `open`. */
  inviterMemberIds: Id[];
  status: MemberInvitationStatus;
  /** Set when the invitee accepted (their details are in `MemberInvitationDetails`). */
  acceptedAt?: IsoDateTime;
  /** Set when an admin approved. */
  approvedAt?: IsoDateTime;
  /** The session the first inviter booked the person for as a visitor, if any. */
  bookedSessionId?: Id;
  /**
   * When an `open` invitation lapses: 30 days after it was sent, restarted
   * to 30 days after acceptance. Readers treat an open invitation past this
   * as expired even before the nightly job says so.
   */
  expiresAt: IsoDateTime;
  /** Set when `status` left `open`. */
  closedAt?: IsoDateTime;
  /** Set on `joined`: the new member's id. */
  memberId?: Id;
  /** Set once the 7-day and 21-day reminders to admins have gone, so each goes once. */
  adminRemindersSent?: number;
  /**
   * Set once a closed invitation has been scrubbed, 30 days after it closed:
   * `emailLower`, `firstName` and `lastName` are then empty, `emailHash`
   * stands in for the address, and the details document is gone.
   */
  scrubbedAt?: IsoDateTime;
  /** sha256 of the address, kept on a scrubbed invitation in place of the address itself. */
  emailHash?: string;
}

/**
 * `clubs/{clubId}/memberInvitations/{id}/private/details` — what the invitee
 * told the club and what the admin decided. The club's admins only; an
 * inviter must never see it.
 */
export interface MemberInvitationDetails {
  id: Id;
  accepted?: {
    firstName: string;
    lastName: string;
    phone?: string;
    grade: MemberGrade;
    nzbNumber?: string;
  };
  approved?: {
    by: Id;
    /** The grade the admin set; absent when they approved before the person had accepted. */
    grade?: MemberGrade;
  };
  /** Set when the invited address already belongs to a person (a member of some club). */
  existingUid?: Id;
  updatedAt: IsoDateTime;
}

/**
 * `memberInvitationTickets/{sha256(ticket)}` — proof, good for 15 minutes,
 * that the holder controls `emailLower` (they typed the code we emailed it).
 * It covers the address, not one invitation. Server-only.
 */
export interface MemberInvitationTicket {
  id: Id;
  emailLower: EmailLower;
  expiresAt: IsoDateTime;
  createdAt: IsoDateTime;
}

/** `emailSuppressions/{sha256(emailLower)}` — "don't email me invitations again". Server-only. */
export interface EmailSuppression {
  id: Id;
  createdAt: IsoDateTime;
}
