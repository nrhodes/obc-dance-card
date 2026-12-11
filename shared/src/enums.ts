/**
 * Closed vocabularies used across the data model. Each is declared once as a
 * `const` tuple so it can drive both a union type and runtime validation.
 */

export const MEMBER_GRADES = ['Open', 'Intermediate', 'Junior', 'Unknown'] as const;
export type MemberGrade = (typeof MEMBER_GRADES)[number];

export const MEMBER_ROLES = ['member', 'admin'] as const;
export type MemberRole = (typeof MEMBER_ROLES)[number];

/**
 * App-Store-review cohort partition (decided 2026-09-05): every member,
 * entry and team belongs to exactly one cohort. `'club'` is every real
 * member — imports (`importMembers`, `provisionMember` with no explicit
 * override) can NEVER produce `'review'`. `'review'` is reserved for the
 * handful of fake accounts `provision-review-cohort.ts` creates so an Apple
 * reviewer can exercise the real programme/schedule without ever seeing (or
 * being seen by) real members. Rules (`firestore.rules`) and every
 * cross-member callable (invites, claims, substitutes, team joins) enforce
 * that the two cohorts never see or interact with each other.
 */
export const MEMBER_COHORTS = ['club', 'review'] as const;
export type MemberCohort = (typeof MEMBER_COHORTS)[number];

/** Day a weekday programme runs on. Tuesday is the juniors' evening. */
/**
 * Every day a club can run a programme on, Monday first. A club's own days
 * are whichever of these it has a `WeekdayProgramme` for; one that plays
 * Monday to Friday simply never has the weekend ones.
 */
export const WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'] as const;
export type Weekday = (typeof WEEKDAYS)[number];

/** The two days a Monday-to-Friday club never uses; screens add room for them only when needed. */
export const WEEKEND_DAYS: readonly Weekday[] = ['saturday', 'sunday'];

export const SCORING_TYPES = ['Scr', 'Hcp'] as const;
export type ScoringType = (typeof SCORING_TYPES)[number];

export const SERIES_FORMATS = ['Pairs', 'Teams', 'Individual'] as const;
export type SeriesFormat = (typeof SERIES_FORMATS)[number];

/** What a single dated session is. */
export const SESSION_KINDS = ['series', 'holidayBridge', 'noBridge'] as const;
export type SessionKind = (typeof SESSION_KINDS)[number];

/** Whether a partner reference points at a member or a non-member visitor. */
export const PARTNER_KINDS = ['member', 'visitor'] as const;
export type PartnerKind = (typeof PARTNER_KINDS)[number];

/**
 * State of one member's entry for one session.
 * - `confirmed`            paired (member or visitor), or a member of a team
 * - `looking_for_partner`  public, first-claim-wins
 * - `available`            public, a claim sends an invite
 * - `unavailable`          solo, like `available`/`looking_for_partner` (I6) but
 *                          never shown on the noticeboard and never alerted on
 *                          (plan §21 B2) — "don't offer me this session". It
 *                          still occupies the member's slot: every "is this
 *                          member free" precondition (`isFree`, §7) treats it
 *                          exactly like `confirmed`/`substituted` — only
 *                          `cancelled`/absent frees a slot.
 * - `substituted`          paired, but covered this session by a substitute
 * - `cancelled`            withdrawn; kept for history, treated as absent
 */
export const ENTRY_STATUSES = [
  'confirmed',
  'looking_for_partner',
  'available',
  'unavailable',
  'substituted',
  'cancelled',
] as const;
export type EntryStatus = (typeof ENTRY_STATUSES)[number];

/** The three solo (unpaired, I6) statuses — `partner`/`pairingId`/substitution fields are always null. */
export const SOLO_ENTRY_STATUSES = [
  'looking_for_partner',
  'available',
  'unavailable',
] as const satisfies readonly EntryStatus[];

/**
 * Statuses that occupy a place on a member's *card display* (web `My Card`,
 * `lib/card.ts#isActiveCardEntry`) — deliberately **excludes** `unavailable`,
 * which is a "don't ask me" marker, not a booking, and must not show as a row
 * there (plan §21 B2). This is a display concern only: server-side "is this
 * member free for session S" preconditions never consult this constant —
 * they use `entries/lib.ts#isFree` (any non-cancelled entry, including
 * `unavailable`, blocks), which is intentionally the wider set.
 */
export const ACTIVE_ENTRY_STATUSES = [
  'confirmed',
  'looking_for_partner',
  'available',
  'substituted',
] as const satisfies readonly EntryStatus[];

/** Statuses visible on the public noticeboard. Deliberately excludes `unavailable`. */
export const NOTICEBOARD_STATUSES = [
  'looking_for_partner',
  'available',
] as const satisfies readonly EntryStatus[];

export const INVITE_STATUSES = [
  'pending',
  'accepted',
  'declined',
  'cancelled',
  'expired',
] as const;
export type InviteStatus = (typeof INVITE_STATUSES)[number];

/** What an invite covers: a single session, a whole series sign-up, or a team invite. */
export const INVITE_SCOPES = ['session', 'series', 'team'] as const;
export type InviteScope = (typeof INVITE_SCOPES)[number];

export const PROGRAMME_STATUSES = ['draft', 'published'] as const;
export type ProgrammeStatus = (typeof PROGRAMME_STATUSES)[number];

export const TEAM_STATUSES = ['forming', 'active', 'disbanded'] as const;
export type TeamStatus = (typeof TEAM_STATUSES)[number];

/**
 * What a `scope:'team'` invite is for: joining the roster (`'join'`, the
 * default when the field is absent — every invite created before this kind
 * existed is implicitly a join invite) or accepting the captaincy
 * (`'captaincy'`, plan §9.2 `transferCaptaincy`).
 */
export const INVITE_KINDS = ['join', 'captaincy'] as const;
export type InviteKind = (typeof INVITE_KINDS)[number];

export const NOTIFICATION_CHANNELS = ['inapp', 'push', 'email', 'sms'] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];

export const NOTIFICATION_TYPES = [
  'invite_received',
  'invite_accepted',
  'invite_declined',
  'invite_cancelled',
  'invite_expired',
  'claimed',
  'partner_cancelled',
  'substitute_arranged',
  'substitute_cleared',
  'matchmaking_alert',
  'session_reminder',
  'on_behalf_action',
  'team_invite_received',
  'team_member_joined',
  'team_member_declined',
  'team_member_left',
  'team_member_absent',
  'team_removed',
  'team_captaincy_offered',
  'team_captaincy_transferred',
  'team_disbanded',
  'broadcast',
  'security',
  /** §12.5: a visitor's email now matches a newly-imported member. */
  'visitor_promoted',
  /** Phase 6: `updateSeries`/`updateSession` changed something affecting a member's future entry. */
  'programme_changed',
  /** Plan §21 B15.1, to a club's admins: someone has accepted an invitation and is waiting on them. */
  'member_invitation_waiting',
  /** B15.1, to each inviter: the person they invited is now a member. */
  'member_invitation_joined',
  /** B15.1, to each inviter: the club did not confirm the person, or the invitation ran out. */
  'member_invitation_closed',
  /** B15.1, to a club's admins: a member asks that a deactivated member be reactivated. */
  'member_reactivation_requested',
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export const DIGEST_MODES = ['immediate', 'daily'] as const;
export type DigestMode = (typeof DIGEST_MODES)[number];

/**
 * Actions recorded in the audit log: admin-initiated system actions, plus one
 * `<callable>_on_behalf` action per callable that supports `onBehalfOfMemberId`
 * (§9.2), logged whenever it is actually used on someone else's behalf.
 */
export const AUDIT_ACTIONS = [
  // System / admin actions
  'member_import',
  /** An admin added one member by hand (`addMember`, amended 2026-11-27). */
  'member_added',
  /** An admin edited a member's name/email/phone/grade (`updateMember`, amended 2026-11-27). */
  'member_updated',
  'role_changed',
  'member_deactivated',
  'member_reactivated',
  'member_erased',
  'programme_import',
  'programme_publish',
  'programme_edit',
  'broadcast_sent',
  'pairing_repair',
  /** System action: `importMembers` promoted a visitor whose email matched a new member (§12.5). */
  'visitor_promoted',
  /** System action: `purgeExpired` deleted a visitor unused for 18+ months with no future entries. */
  'visitor_purged',
  /** Plan §21 B15.1: a member invited someone to join the club. */
  'member_invited',
  /** B15.1: an admin approved an invitation (the person is, or will be on accepting, a member). */
  'member_invitation_approved',
  /** B15.1: an admin declined an invitation. */
  'member_invitation_declined',
  /** B15.1: the person became a member through an invitation. */
  'member_joined_by_invitation',
  /** B15.1: an admin turned members' invitations on or off for the club. */
  'member_invites_setting_changed',
  // Per-callable on-behalf actions (§9.2 "Audit" column)
  'send_invite_on_behalf',
  'respond_to_invite_on_behalf',
  'cancel_invite_on_behalf',
  'set_solo_status_on_behalf',
  'set_bulk_solo_status_on_behalf',
  'claim_looking_for_partner_on_behalf',
  'create_visitor_on_behalf',
  'sign_up_with_visitor_on_behalf',
  'set_substitute_on_behalf',
  'clear_substitute_on_behalf',
  'cancel_entry_on_behalf',
  'create_team_on_behalf',
  'invite_to_team_on_behalf',
  'add_visitor_to_team_on_behalf',
  'remove_visitor_from_team_on_behalf',
  'leave_team_on_behalf',
  'remove_from_team_on_behalf',
  'transfer_captaincy_on_behalf',
  'disband_team_on_behalf',
  'add_team_session_substitute_on_behalf',
  'clear_team_session_substitute_on_behalf',
  /** plan §21 B1: an admin acted on a member's iCal subscription feed. */
  'get_ical_feed_on_behalf',
  'create_ical_feed_on_behalf',
  'rotate_ical_feed_on_behalf',
  'remove_ical_feed_on_behalf',
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

/** Runtime membership test for any of the const tuples above. */
export function isOneOf<T extends readonly string[]>(
  vocab: T,
  value: unknown,
): value is T[number] {
  return typeof value === 'string' && (vocab as readonly string[]).includes(value);
}

/**
 * Actions recorded in `platformAuditLog` (plan §21 B14.3): what a platform
 * administrator did to the set of clubs, as opposed to what an admin did
 * inside one club (`AUDIT_ACTIONS`).
 */
export const PLATFORM_AUDIT_ACTIONS = [
  'platform_admin_granted',
  'club_created',
  'club_updated',
  'club_suspended',
  'club_reactivated',
  'club_admin_appointed',
  'club_admin_removed',
] as const;
export type PlatformAuditAction = (typeof PLATFORM_AUDIT_ACTIONS)[number];

/**
 * Whether a club's members may invite other members (plan §21 B15.1).
 * `'approval'`: they may, and each person joins only once they have accepted
 * AND an admin has approved. Absent on a club record means `'off'`.
 */
export const MEMBER_INVITES_MODES = ['off', 'approval'] as const;
export type MemberInvitesMode = (typeof MEMBER_INVITES_MODES)[number];

/** Where an invitation to join a club stands (plan §21 B15.1). Only `open` can still change. */
export const MEMBER_INVITATION_STATUSES = [
  'open',
  'joined',
  'declinedByInvitee',
  'declinedByAdmin',
  'withdrawn',
  'expired',
] as const;
export type MemberInvitationStatus = (typeof MEMBER_INVITATION_STATUSES)[number];

/** The states a club can be in. A suspended club is refused by every callable. */
export const CLUB_STATUSES = ['active', 'suspended'] as const;
export type ClubStatus = (typeof CLUB_STATUSES)[number];

/**
 * Whose mail a club's emails are (plan §21 B14.7). `official`: the club has
 * approved the programme, and mail goes out under the club's own name.
 * `grassroots`: members brought it in, so mail is plainly the programme's and
 * says it is not an official club mailing.
 */
export const CLUB_KINDS = ['official', 'grassroots'] as const;
export type ClubKind = (typeof CLUB_KINDS)[number];
