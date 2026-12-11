/**
 * Zod input schemas for every callable Cloud Function (plan §9.2) and for the
 * four CSV row shapes (plan §13). `firebase/functions` parses every callable's
 * `req.data` with the matching schema before touching auth or Firestore.
 * Result types stay hand-written interfaces in `api.ts`; input types here are
 * derived with `z.infer` and re-exported from `api.ts`.
 */

import { z } from 'zod';
import { AUDIT_ACTIONS, CLUB_KINDS, CLUB_STATUSES, MEMBER_GRADES, MEMBER_INVITES_MODES, MEMBER_ROLES, SCORING_TYPES, SERIES_FORMATS, SESSION_KINDS, WEEKDAYS } from './enums.js';

/* ------------------------------- primitives ------------------------------ */

const id = z.string().trim().min(1).max(200);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'expected YYYY-MM-DD');
const email = z
  .string()
  .trim()
  .toLowerCase()
  .email()
  .max(320);
const phone = z.string().trim().max(40);
const message200 = z.string().trim().max(200);
const displayName = z.string().trim().min(1).max(80);
const weekday = z.enum(WEEKDAYS);
const onBehalfOfMemberId = id.optional();
/**
 * Which club a club-scoped callable acts in (plan §21 B14). Required since
 * stage 1c: the server never guesses a club. A slug, never free text: it ends
 * up in a document path.
 */
const clubId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/, 'expected a club id');
const year = z.number().int().min(2000).max(2100);
/** Admin-only override of a locked session's cutoff (plan §6); enforced server-side. */
const force = z.boolean().optional();

const partnerRefInput = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('member'), memberId: id }),
  z.object({ kind: z.literal('visitor'), visitorId: id }),
]);

/* -------------------------- auth: email code / password ------------------ */

export const RequestLoginCodeInputSchema = z.object({ email });
export type RequestLoginCodeInput = z.infer<typeof RequestLoginCodeInputSchema>;

export const VerifyLoginCodeInputSchema = z.object({
  email,
  code: z.string().regex(/^\d{6}$/, 'expected a 6-digit code'),
});
export type VerifyLoginCodeInput = z.infer<typeof VerifyLoginCodeInputSchema>;

export const SetPasswordInputSchema = z.object({ password: z.string().min(8).max(200) }).strict();
export type SetPasswordInput = z.infer<typeof SetPasswordInputSchema>;

/**
 * `details.reason` on the `failed-precondition` HttpsError `setPassword`
 * throws when the caller's session isn't recent enough (audit M1 — plan
 * §8.2). Shared between server and client so both agree on the literal
 * without duplicating it: the server throws with this reason, the client's
 * inline re-auth step (never navigates away) dispatches on it.
 */
export const RECENT_LOGIN_REQUIRED_REASON = 'recent-login-required' as const;

export const MarkPasswordSetInputSchema = z.object({}).strict();
export type MarkPasswordSetInput = z.infer<typeof MarkPasswordSetInputSchema>;

export const RemovePasswordInputSchema = z.object({}).strict();
export type RemovePasswordInput = z.infer<typeof RemovePasswordInputSchema>;

/* --------------------------------- profile -------------------------------- */

export const UpdateMyContactInputSchema = z.object({ clubId, phone: phone.optional() });
export type UpdateMyContactInput = z.infer<typeof UpdateMyContactInputSchema>;

export const NotificationPrefsInputSchema = z.object({
  push: z.boolean(),
  email: z.boolean(),
  reminders: z.boolean(),
  matchmakingAlerts: z.boolean(),
  digest: z.enum(['immediate', 'daily']),
  reminderDaysBefore: z.number().int().min(0).max(7),
});
export const UpdateMyPrefsInputSchema = NotificationPrefsInputSchema;
export type UpdateMyPrefsInput = z.infer<typeof UpdateMyPrefsInputSchema>;

/**
 * Person-level, so no `clubId`: which of the caller's clubs to leave out of
 * the merged My card and Calendar (plan §21 B14.6). The whole set each time.
 */
export const SetHiddenClubsInputSchema = z.object({ hiddenClubIds: z.array(clubId).max(50) }).strict();
export type SetHiddenClubsInput = z.infer<typeof SetHiddenClubsInputSchema>;

export const RegisterDeviceInputSchema = z.object({
  token: z.string().trim().min(1).max(4096),
  platform: z.enum(['ios', 'web']),
  label: z.string().trim().max(80).optional(),
});
export type RegisterDeviceInput = z.infer<typeof RegisterDeviceInputSchema>;

export const UnregisterDeviceInputSchema = z.object({ token: z.string().trim().min(1).max(4096) });
export type UnregisterDeviceInput = z.infer<typeof UnregisterDeviceInputSchema>;

/* --------------------------- admin: members / imports ---------------------- */

const csvText = z.string().max(1_000_000, 'CSV must be 1 MB or smaller');

export const ImportMembersInputSchema = z.object({
  clubId,
  csv: csvText,
  dryRun: z.boolean().optional(),
  /** Required to deactivate more than max(5, 20% of active members) in one import. */
  allowMassDeactivation: z.boolean().optional(),
});
export type ImportMembersInput = z.infer<typeof ImportMembersInputSchema>;

export const SetMemberRoleInputSchema = z.object({
  clubId,
  memberId: id,
  role: z.enum(MEMBER_ROLES),
});
export type SetMemberRoleInput = z.infer<typeof SetMemberRoleInputSchema>;

export const DeactivateMemberInputSchema = z.object({
  clubId,
  memberId: id,
  reason: z.string().trim().max(500).optional(),
});
export type DeactivateMemberInput = z.infer<typeof DeactivateMemberInputSchema>;

export const ReactivateMemberInputSchema = z.object({ clubId, memberId: id });
export type ReactivateMemberInput = z.infer<typeof ReactivateMemberInputSchema>;

export const EraseMemberInputSchema = z.object({
  clubId,
  memberId: id,
  /** Must equal the member's current full name — a confirmation, not a lookup. */
  confirmName: z.string().trim().min(1).max(200),
});
export type EraseMemberInput = z.infer<typeof EraseMemberInputSchema>;

/** A member's first or last name, as an admin types it (plan §9.2 `addMember`/`updateMember`). */
const memberName = z.string().trim().min(1).max(80);

/**
 * `addMember` (amended 2026-11-27): one member, typed in by an admin — the
 * same five fields as a `members.csv` row. Never a role or a cohort: a new
 * member always starts as a `'club'` `'member'` (role via `setMemberRole`).
 */
export const AddMemberInputSchema = z
  .object({
    clubId,
    firstName: memberName,
    lastName: memberName,
    email,
    phone: phone.optional(),
    grade: z.enum(MEMBER_GRADES),
  })
  .strict();
export type AddMemberInput = z.infer<typeof AddMemberInputSchema>;

export const UpdateMemberPatchSchema = z
  .object({
    firstName: memberName.optional(),
    lastName: memberName.optional(),
    /** Changing this changes the member's sign-in identity. */
    email: email.optional(),
    /** An empty string clears the phone number. */
    phone: phone.optional(),
    grade: z.enum(MEMBER_GRADES).optional(),
  })
  .strict();
export type UpdateMemberPatch = z.infer<typeof UpdateMemberPatchSchema>;

export const UpdateMemberInputSchema = z
  .object({
    clubId,
    memberId: id,
    patch: UpdateMemberPatchSchema,
  })
  .strict();
export type UpdateMemberInput = z.infer<typeof UpdateMemberInputSchema>;

/* --------------------------- admin: programme ------------------------------ */

export const ImportProgrammeInputSchema = z.object({
  clubId,
  year: z.number().int().min(2000).max(2100),
  weekdaysCsv: csvText,
  seriesCsv: csvText,
  singlesCsv: csvText,
  dryRun: z.boolean().optional(),
  /** Required to re-import over an already-published year. */
  replace: z.boolean().optional(),
});
export type ImportProgrammeInput = z.infer<typeof ImportProgrammeInputSchema>;

export const PublishProgrammeInputSchema = z.object({ clubId, year: z.number().int().min(2000).max(2100) });
export type PublishProgrammeInput = z.infer<typeof PublishProgrammeInputSchema>;

const bestOfPatch = z
  .object({ n: z.number().int().min(1).max(50), m: z.number().int().min(1).max(50) })
  .nullable();

export const UpdateSeriesPatchSchema = z
  .object({
    name: z.string().trim().min(1).max(200).optional(),
    scoring: z.enum(SCORING_TYPES).optional(),
    format: z.enum(SERIES_FORMATS).optional(),
    bestOf: bestOfPatch.optional(),
    allowSubstitute: z.boolean().optional(),
    eligibilityNote: z.string().trim().max(500).optional(),
    generalNote: z.string().trim().max(500).optional(),
    teamMin: z.number().int().min(1).max(20).optional(),
    teamMax: z.number().int().min(1).max(20).optional(),
  })
  .strict();
export type UpdateSeriesPatch = z.infer<typeof UpdateSeriesPatchSchema>;

export const UpdateSeriesInputSchema = z
  .object({
    clubId,
    year: z.number().int().min(2000).max(2100),
    seriesId: id,
    patch: UpdateSeriesPatchSchema,
  })
  .strict();
export type UpdateSeriesInput = z.infer<typeof UpdateSeriesInputSchema>;

export const UpdateSessionPatchSchema = z
  .object({
    date: isoDate.optional(),
    title: z.string().trim().min(1).max(200).optional(),
    partnerRequired: z.boolean().optional(),
    kind: z.enum(SESSION_KINDS).optional(),
    /** Admin removes a session by setting this true; cascades §9.3. */
    remove: z.literal(true).optional(),
  })
  .strict();
export type UpdateSessionPatch = z.infer<typeof UpdateSessionPatchSchema>;

export const UpdateSessionInputSchema = z
  .object({
    clubId,
    year: z.number().int().min(2000).max(2100),
    sessionId: id,
    patch: UpdateSessionPatchSchema,
  })
  .strict();
export type UpdateSessionInput = z.infer<typeof UpdateSessionInputSchema>;

/** `HH:MM`, 24h clock — same shape `validate.ts#assertTimeOfDay` enforces on CSV import. */
const timeOfDay = z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/, 'expected HH:MM (24h)');

export const UpdateWeekdayPatchSchema = z
  .object({
    label: z.string().trim().min(1).max(200).optional(),
    startTime: timeOfDay.optional(),
    seatedByTime: timeOfDay.optional(),
    /** `null` clears the steward. */
    partnerStewardMemberId: id.nullable().optional(),
    /** `null` clears the notes. */
    notes: z.string().trim().max(500).nullable().optional(),
  })
  .strict();
export type UpdateWeekdayPatch = z.infer<typeof UpdateWeekdayPatchSchema>;

export const UpdateWeekdayInputSchema = z
  .object({
    clubId,
    year: z.number().int().min(2000).max(2100),
    weekday,
    patch: UpdateWeekdayPatchSchema,
  })
  .strict();
export type UpdateWeekdayInput = z.infer<typeof UpdateWeekdayInputSchema>;

/* ---------------------------------- invites -------------------------------- */

export const SendInviteInputSchema = z
  .object({
    clubId,
    scope: z.enum(['session', 'series']),
    year,
    sessionId: id.optional(),
    seriesId: id.optional(),
    toMemberId: id,
    message: message200.optional(),
    onBehalfOfMemberId,
    force,
  })
  .refine((v) => (v.scope === 'session' ? !!v.sessionId : !!v.seriesId), {
    message: 'sessionId is required for scope=session, seriesId for scope=series',
  });
export type SendInviteInput = z.infer<typeof SendInviteInputSchema>;

export const RespondToInviteInputSchema = z.object({
  clubId,
  inviteId: id,
  accept: z.boolean(),
  onBehalfOfMemberId,
  force,
});
export type RespondToInviteInput = z.infer<typeof RespondToInviteInputSchema>;

export const CancelInviteInputSchema = z.object({ clubId, inviteId: id, onBehalfOfMemberId });
export type CancelInviteInput = z.infer<typeof CancelInviteInputSchema>;

/* ---------------------------------- entries -------------------------------- */

export const SetSoloStatusInputSchema = z.object({
  clubId,
  year,
  sessionId: id,
  status: z.enum(['looking_for_partner', 'available', 'unavailable']),
  note: z.string().trim().max(200).optional(),
  onBehalfOfMemberId,
  force,
});
export type SetSoloStatusInput = z.infer<typeof SetSoloStatusInputSchema>;

/**
 * The solo-only shortcut of `cancelEntry` (plan §16 Phase 3a addendum): withdraw
 * a `looking_for_partner`/`available` listing. Deliberately has no
 * `onBehalfOfMemberId` — unlike every other entries mutation — because it is
 * the one case the implementer's brief specified without it; see the Phase 3a
 * report for the reasoning.
 */
export const ClearSoloStatusInputSchema = z.object({
  clubId,
  year,
  sessionId: id,
  force,
});
export type ClearSoloStatusInput = z.infer<typeof ClearSoloStatusInputSchema>;

export const ClaimLookingForPartnerInputSchema = z.object({
  clubId,
  year,
  sessionId: id,
  posterMemberId: id,
  onBehalfOfMemberId,
  force,
});
export type ClaimLookingForPartnerInput = z.infer<typeof ClaimLookingForPartnerInputSchema>;

/**
 * `setBulkSoloStatus` (plan §21 B2): a weekday/date filter, expanded
 * server-side to the concrete matching sessions. Deliberately no raw
 * `sessionIds[]` variant — the weekday/date filter *is* the whole feature.
 */
export const BulkSoloStatusFilterSchema = z
  .object({
    // `.max(5)`: there are only five weekdays; an unbounded constrained array
    // is exactly the shape the zod memory-exhaustion advisory concerned
    // (security review 2026-11-16, H1) and a callable payload can be 10 MB.
    weekdays: z.array(weekday).min(1, 'select at least one weekday').max(5, 'at most five weekdays'),
    /** Defaults to `todayNZ()` server-side when absent. */
    fromDate: isoDate.optional(),
    /** No upper bound when absent. */
    toDate: isoDate.optional(),
  })
  .strict()
  .refine((v) => !v.fromDate || !v.toDate || v.fromDate <= v.toDate, {
    message: 'fromDate must be on or before toDate',
    path: ['toDate'],
  });
export type BulkSoloStatusFilter = z.infer<typeof BulkSoloStatusFilterSchema>;

export const SetBulkSoloStatusInputSchema = z
  .object({
    clubId,
    status: z.enum(['available', 'unavailable', 'clear']),
    filter: BulkSoloStatusFilterSchema,
    onBehalfOfMemberId,
  })
  .strict();
export type SetBulkSoloStatusInput = z.infer<typeof SetBulkSoloStatusInputSchema>;

export const SignUpWithVisitorInputSchema = z
  .object({
    clubId,
    scope: z.enum(['session', 'series']),
    year,
    sessionId: id.optional(),
    seriesId: id.optional(),
    visitorId: id,
    onBehalfOfMemberId,
    force,
  })
  .refine((v) => (v.scope === 'session' ? !!v.sessionId : !!v.seriesId), {
    message: 'sessionId is required for scope=session, seriesId for scope=series',
  });
export type SignUpWithVisitorInput = z.infer<typeof SignUpWithVisitorInputSchema>;

/** Which side of the pairing the named substitute stands in for (plan §9.2 design notes). */
const coverFor = z.enum(['self', 'partner']).optional();

export const SetSubstituteInputSchema = z.object({
  clubId,
  entryId: id,
  substitute: partnerRefInput,
  onBehalfOfMemberId,
  coverFor,
  force,
});
export type SetSubstituteInput = z.infer<typeof SetSubstituteInputSchema>;

export const ClearSubstituteInputSchema = z.object({ clubId, entryId: id, onBehalfOfMemberId });
export type ClearSubstituteInput = z.infer<typeof ClearSubstituteInputSchema>;

export const CancelEntryInputSchema = z.object({ clubId, entryId: id, onBehalfOfMemberId, force });
export type CancelEntryInput = z.infer<typeof CancelEntryInputSchema>;

/* ---------------------------------- visitors ------------------------------- */

const visitorNotes = z.string().trim().max(500);

export const CreateVisitorInputSchema = z.object({
  clubId,
  displayName,
  email: email.optional(),
  phone: phone.optional(),
  notes: visitorNotes.optional(),
  courtesyEmails: z.boolean().optional(),
  onBehalfOfMemberId,
});
export type CreateVisitorInput = z.infer<typeof CreateVisitorInputSchema>;

export const UpdateVisitorInputSchema = z.object({
  clubId,
  visitorId: id,
  displayName: displayName.optional(),
  email: email.optional(),
  phone: phone.optional(),
  notes: visitorNotes.optional(),
  courtesyEmails: z.boolean().optional(),
});
export type UpdateVisitorInput = z.infer<typeof UpdateVisitorInputSchema>;

export const DeleteVisitorInputSchema = z.object({ clubId, visitorId: id });
export type DeleteVisitorInput = z.infer<typeof DeleteVisitorInputSchema>;

/* ----------------------------------- teams --------------------------------- */

export const CreateTeamInputSchema = z.object({
  clubId,
  year,
  seriesId: id,
  name: z.string().trim().min(1).max(200).optional(),
  onBehalfOfMemberId,
  force,
});
export type CreateTeamInput = z.infer<typeof CreateTeamInputSchema>;

export const InviteToTeamInputSchema = z.object({
  clubId,
  teamId: id,
  toMemberId: id,
  message: message200.optional(),
  onBehalfOfMemberId,
  force,
});
export type InviteToTeamInput = z.infer<typeof InviteToTeamInputSchema>;

export const AddVisitorToTeamInputSchema = z.object({
  clubId,
  teamId: id,
  visitorId: id,
  onBehalfOfMemberId,
});
export type AddVisitorToTeamInput = z.infer<typeof AddVisitorToTeamInputSchema>;

export const RemoveVisitorFromTeamInputSchema = z.object({
  clubId,
  teamId: id,
  visitorId: id,
  onBehalfOfMemberId,
});
export type RemoveVisitorFromTeamInput = z.infer<typeof RemoveVisitorFromTeamInputSchema>;

export const LeaveTeamInputSchema = z.object({ clubId, teamId: id, onBehalfOfMemberId, force });
export type LeaveTeamInput = z.infer<typeof LeaveTeamInputSchema>;

export const RemoveFromTeamInputSchema = z.object({
  clubId,
  teamId: id,
  ref: partnerRefInput,
  onBehalfOfMemberId,
  force,
});
export type RemoveFromTeamInput = z.infer<typeof RemoveFromTeamInputSchema>;

export const TransferCaptaincyInputSchema = z.object({
  clubId,
  teamId: id,
  toMemberId: id,
  onBehalfOfMemberId,
});
export type TransferCaptaincyInput = z.infer<typeof TransferCaptaincyInputSchema>;

export const DisbandTeamInputSchema = z.object({ clubId, teamId: id, onBehalfOfMemberId, force });
export type DisbandTeamInput = z.infer<typeof DisbandTeamInputSchema>;

export const AddTeamSessionSubstituteInputSchema = z.object({
  clubId,
  teamId: id,
  sessionId: id,
  ref: partnerRefInput,
  onBehalfOfMemberId,
  force,
});
export type AddTeamSessionSubstituteInput = z.infer<typeof AddTeamSessionSubstituteInputSchema>;

export const ClearTeamSessionSubstituteInputSchema = z.object({
  clubId,
  teamId: id,
  sessionId: id,
  ref: partnerRefInput,
  onBehalfOfMemberId,
  force,
});
export type ClearTeamSessionSubstituteInput = z.infer<typeof ClearTeamSessionSubstituteInputSchema>;

/* ------------------------------- notifications ----------------------------- */

export const MarkNotificationsReadInputSchema = z.object({
  ids: z.array(id).min(1).max(200),
});
export type MarkNotificationsReadInput = z.infer<typeof MarkNotificationsReadInputSchema>;

/* ------------------------------- ical feed (plan §21 B1) ------------------- */

export const GetIcalFeedInputSchema = z.object({ clubId, onBehalfOfMemberId }).strict();
export type GetIcalFeedInput = z.infer<typeof GetIcalFeedInputSchema>;

export const CreateIcalFeedInputSchema = z.object({ clubId, onBehalfOfMemberId }).strict();
export type CreateIcalFeedInput = z.infer<typeof CreateIcalFeedInputSchema>;

export const RotateIcalFeedInputSchema = z.object({ clubId, onBehalfOfMemberId }).strict();
export type RotateIcalFeedInput = z.infer<typeof RotateIcalFeedInputSchema>;

export const RemoveIcalFeedInputSchema = z.object({ clubId, onBehalfOfMemberId }).strict();
export type RemoveIcalFeedInput = z.infer<typeof RemoveIcalFeedInputSchema>;

/* --------------------------------- admin: misc ------------------------------ */

export const BroadcastInputSchema = z.object({
  clubId,
  title: z.string().trim().min(1).max(80),
  body: z.string().trim().min(1).max(1000),
  weekdays: z.array(weekday).max(5, 'at most five weekdays').optional(),
});
export type BroadcastInput = z.infer<typeof BroadcastInputSchema>;

export const RunPairingSweepInputSchema = z.object({ clubId, repair: z.boolean().optional() });
export type RunPairingSweepInput = z.infer<typeof RunPairingSweepInputSchema>;

export const ListAuditLogInputSchema = z.object({
  clubId,
  limit: z.number().int().min(1).max(100).optional(),
  /** ISO instant cursor: return entries strictly before this `at`. */
  before: z.string().trim().min(1).max(40).optional(),
  actorMemberId: id.optional(),
  action: z.enum(AUDIT_ACTIONS).optional(),
  targetMemberId: id.optional(),
});
export type ListAuditLogInput = z.infer<typeof ListAuditLogInputSchema>;

/* ----------------------- platform admin: clubs (plan §21 B14.3) ----------------------- */

/*
 * These are NOT club-scoped callables: the caller is a platform administrator
 * acting ON a club, not a member acting IN one, so `clubId` here names the
 * target and a client never fills it in from "the current club".
 */

const clubName = z.string().trim().min(1).max(80);
const clubShortName = z.string().trim().min(1).max(20);

/** A web host as a browser reports it: lower case, with a port only when it is not the default. */
const hostname = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9]([a-z0-9.-]{0,98}[a-z0-9])?(:\d{1,5})?$/, 'expected a host such as club.example.org');

/**
 * Which club's name to show someone who is not signed in yet (plan §21
 * B14.9): the club a link named, else the club whose address they are at.
 * Person-level and unauthenticated; it answers with a public name only.
 */
export const ClubFrontDoorInputSchema = z.object({ clubId: clubId.optional(), host: hostname.optional() }).strict();
export type ClubFrontDoorInput = z.infer<typeof ClubFrontDoorInputSchema>;

export const ListClubsInputSchema = z.object({}).strict();
export type ListClubsInput = z.infer<typeof ListClubsInputSchema>;

export const CreateClubInputSchema = z
  .object({
    /** The new club's permanent id: a slug, 2–40 characters. It can never be renamed. */
    clubId: clubId.min(2),
    name: clubName,
    shortName: clubShortName,
  })
  .strict();
export type CreateClubInput = z.infer<typeof CreateClubInputSchema>;

export const UpdateClubPatchSchema = z
  .object({
    name: clubName.optional(),
    shortName: clubShortName.optional(),
    /** `#rrggbb`; `null` clears it. */
    colour: z
      .string()
      .regex(/^#[0-9a-fA-F]{6}$/, 'expected #rrggbb')
      .nullable()
      .optional(),
    /** Where visitors write to have their details removed; `null` clears it. */
    contactEmail: email.nullable().optional(),
    /** Where the club plays, one line; `null` (or blank) clears it. */
    address: z
      .string()
      .trim()
      .max(200)
      .regex(/^[^\r\n]*$/, 'one line only')
      .nullable()
      .optional(),
    /** The club's own web addresses (hosts, no scheme or path); `null` or empty clears them. */
    hostnames: z.array(hostname).max(5).nullable().optional(),
    status: z.enum(CLUB_STATUSES).optional(),
    /** Whether the club has approved the programme; decides how its emails are signed (plan §21 B14.7). */
    kind: z.enum(CLUB_KINDS).optional(),
  })
  .strict();
export type UpdateClubPatch = z.infer<typeof UpdateClubPatchSchema>;

export const UpdateClubInputSchema = z.object({ clubId, patch: UpdateClubPatchSchema }).strict();
export type UpdateClubInput = z.infer<typeof UpdateClubInputSchema>;

export const SetClubAdminInputSchema = z
  .object({
    clubId,
    /** The person's sign-in email. They need not exist yet, nor be a member of this club. */
    email,
    /** `true` appoints, `false` removes admin rights (they stay a member). */
    admin: z.boolean(),
    /**
     * Needed only when appointing someone who is not yet a member of ANY
     * club; otherwise the name comes from a membership they already hold.
     */
    firstName: memberName.optional(),
    lastName: memberName.optional(),
  })
  .strict();
export type SetClubAdminInput = z.infer<typeof SetClubAdminInputSchema>;

export const PingInputSchema = z.object({}).strict();
export type PingInput = z.infer<typeof PingInputSchema>;

/* -------------------------------- CSV row shapes ---------------------------- */

const csvCell = z.string();

export const MemberCsvRowSchema = z.object({
  firstName: csvCell,
  lastName: csvCell,
  email: csvCell,
  phone: csvCell,
  grade: csvCell,
});
export type MemberCsvRowInput = z.infer<typeof MemberCsvRowSchema>;

export const WeekdayCsvRowSchema = z.object({
  weekday: csvCell,
  label: csvCell,
  startTime: csvCell,
  seatedBy: csvCell,
  stewardEmail: csvCell,
  notes: csvCell,
});
export type WeekdayCsvRowInput = z.infer<typeof WeekdayCsvRowSchema>;

export const SeriesCsvRowSchema = z.object({
  weekday: csvCell,
  name: csvCell,
  scoring: csvCell,
  format: csvCell,
  bestOfN: csvCell,
  bestOfM: csvCell,
  allowSubstitute: csvCell,
  eligibilityNote: csvCell,
  note: csvCell,
  dates: csvCell,
  /** Integers as text, or blank; ignored unless format=Teams. Default 4/6. */
  teamMin: csvCell.optional(),
  teamMax: csvCell.optional(),
});
export type SeriesCsvRowInput = z.infer<typeof SeriesCsvRowSchema>;

export const SingleCsvRowSchema = z.object({
  date: csvCell,
  weekday: csvCell,
  kind: csvCell,
  title: csvCell,
  partnerRequired: csvCell,
});
export type SingleCsvRowInput = z.infer<typeof SingleCsvRowSchema>;

/* ------------------ members invite members (plan §21 B15.1) ---------------- */

/** NZ Bridge computer number: digits only. */
const nzbNumber = z.string().trim().regex(/^\d{1,10}$/, 'expected digits');
/** The random ticket `verifyLoginCode` hands an invitee: 64 hex characters. */
const invitationTicket = z.string().regex(/^[0-9a-f]{64}$/, 'expected a ticket');

/** Any active member of a club that takes invitations. Name and email only: it is someone else's data. */
export const InviteMemberInputSchema = z
  .object({
    clubId,
    firstName: memberName,
    lastName: memberName,
    email,
    /** Also book them, as a visitor, as the caller's partner for this session. */
    book: z.object({ year, sessionId: id }).strict().optional(),
  })
  .strict();
export type InviteMemberInput = z.infer<typeof InviteMemberInputSchema>;

/** An inviter takes their own name off; an admin closes the invitation. */
export const WithdrawMemberInvitationInputSchema = z.object({ clubId, invitationId: id }).strict();
export type WithdrawMemberInvitationInput = z.infer<typeof WithdrawMemberInvitationInputSchema>;

export const DecideMemberInvitationInputSchema = z
  .object({
    clubId,
    invitationId: id,
    approve: z.boolean(),
    /** The grade the admin confirms. Without it the invitee's own answer stands. */
    grade: z.enum(MEMBER_GRADES).optional(),
  })
  .strict();
export type DecideMemberInvitationInput = z.infer<typeof DecideMemberInvitationInputSchema>;

/**
 * The invitee's answer. Not signed in: `ticket` (from `verifyLoginCode`)
 * proves the address is theirs. Signed in (they already use the app at
 * another club): no ticket; their account's address must be the invited one.
 */
export const RespondToMemberInvitationInputSchema = z
  .object({
    clubId,
    invitationId: id,
    ticket: invitationTicket.optional(),
    accept: z.boolean(),
    firstName: memberName.optional(),
    lastName: memberName.optional(),
    phone: phone.optional(),
    grade: z.enum(MEMBER_GRADES).optional(),
    nzbNumber: nzbNumber.optional(),
    /** "Don't email me again": no further invitation emails to this address, from any club. */
    stopEmails: z.boolean().optional(),
  })
  .strict()
  // A phone number is required too (Neil, 2026-12-12): it is what an admin
  // checks against the club's own list to see that this person is a member.
  .refine((v) => !v.accept || (!!v.firstName && !!v.lastName && !!v.grade && !!v.phone), {
    message: 'firstName, lastName, phone and grade are required to accept',
  });
export type RespondToMemberInvitationInput = z.infer<typeof RespondToMemberInvitationInputSchema>;

/** One of the club's admins turns members' invitations on or off. */
export const SetMemberInvitesInputSchema = z.object({ clubId, mode: z.enum(MEMBER_INVITES_MODES) }).strict();
export type SetMemberInvitesInput = z.infer<typeof SetMemberInvitesInputSchema>;

export { isoDate as isoDateSchema, id as idSchema, email as emailSchema, partnerRefInput as partnerRefInputSchema };
