/**
 * Contracts for the callable Cloud Functions (plan §9.2). Names here match the
 * deployed callable names. Every privileged mutation (anything touching
 * another member's card, imports, on-behalf actions, auth codes) goes through
 * one of these.
 *
 * Input types are derived from the zod schemas in `schemas.ts` (the parser and
 * the type can never drift apart); result types are hand-written interfaces.
 */

import type { MemberImportReport, ProgrammeImportReport } from './csv.js';
import type { Weekday } from './enums.js';
import type { Club, AuditLogEntry, Entry, IntegrityViolation, Invite, Member, MemberInvitation, Notification, Series, Session, Team, Visitor, WeekdayProgramme } from './models.js';
import type { Id, IsoDate } from './primitives.js';

export type {
  AddTeamSessionSubstituteInput,
  AddVisitorToTeamInput,
  BroadcastInput,
  BulkSoloStatusFilter,
  CancelEntryInput,
  CancelInviteInput,
  ClaimLookingForPartnerInput,
  ClearSoloStatusInput,
  ClearSubstituteInput,
  ClearTeamSessionSubstituteInput,
  CreateIcalFeedInput,
  CreateTeamInput,
  CreateVisitorInput,
  DeactivateMemberInput,
  DeleteVisitorInput,
  DisbandTeamInput,
  EraseMemberInput,
  GetIcalFeedInput,
  ImportMembersInput,
  ImportProgrammeInput,
  InviteToTeamInput,
  LeaveTeamInput,
  ListAuditLogInput,
  MarkNotificationsReadInput,
  MarkPasswordSetInput,
  SetPasswordInput,
  PingInput,
  PublishProgrammeInput,
  ReactivateMemberInput,
  RegisterDeviceInput,
  SetHiddenClubsInput,
  RemoveFromTeamInput,
  RemoveIcalFeedInput,
  RemovePasswordInput,
  RemoveVisitorFromTeamInput,
  RequestLoginCodeInput,
  RespondToInviteInput,
  RotateIcalFeedInput,
  RunPairingSweepInput,
  SendInviteInput,
  SetBulkSoloStatusInput,
  SetMemberRoleInput,
  SetSoloStatusInput,
  SetSubstituteInput,
  SignUpWithVisitorInput,
  TransferCaptaincyInput,
  UnregisterDeviceInput,
  UpdateMyContactInput,
  UpdateMyPrefsInput,
  UpdateSeriesInput,
  UpdateSeriesPatch,
  UpdateSessionInput,
  UpdateSessionPatch,
  UpdateVisitorInput,
  UpdateWeekdayInput,
  UpdateWeekdayPatch,
  VerifyLoginCodeInput,
  InviteMemberInput,
  WithdrawMemberInvitationInput,
  DecideMemberInvitationInput,
  RespondToMemberInvitationInput,
  SetMemberInvitesInput,
} from './schemas.js';

/* ----------------------------- auth: email code --------------------------- */

/** Always resolves the same way, whether or not the email is a known member. */
export interface RequestLoginCodeResult {
  ok: true;
}

/**
 * A correct code proves the address. What comes back depends on who it
 * belongs to (plan §21 B15.1):
 *  - an active member: `token`;
 *  - someone invited to a club who is not a member of any: `ticket` and
 *    `invitations`, and no `token` (they have no account yet);
 *  - a member of one club invited to another: all three.
 */
export interface VerifyLoginCodeResult {
  /** Firebase custom token for `signInWithCustomToken`. Absent for someone who is not yet a member anywhere. */
  token?: string;
  /** Good for 15 minutes; passed to `respondToMemberInvitation`. Present with `invitations`. */
  ticket?: string;
  /** Every club with an open invitation to this address. */
  invitations?: MemberInvitationOffer[];
}

/** An invitation as the invited person sees it: the club and who invited them, nothing more. */
export interface MemberInvitationOffer {
  clubId: Id;
  invitationId: Id;
  clubName: string;
  /** The club's address for the site, without a scheme ("example.nz/c/club"); for a client that sends them to a browser. */
  webAddress?: string;
  inviterNames: string[];
  /** As the inviter typed them; the person may correct them. */
  firstName: string;
  lastName: string;
  /** `waitingForClub`: already accepted, nothing more for them to do. */
  state: 'toAnswer' | 'waitingForClub';
}

/* ------------------ members invite members (plan §21 B15.1) --------------- */

export interface InviteMemberResult {
  /**
   * `sent`: a new invitation. `addedToExisting`: the person had already been
   * invited; the caller's name was added and no second email went out.
   * `alreadyMember`: they are an active member of this club already.
   * `reactivationRequested`: they are a deactivated member; the admins were asked.
   * Never says anything about another club.
   */
  outcome: 'sent' | 'addedToExisting' | 'alreadyMember' | 'reactivationRequested';
  invitation?: MemberInvitation;
  /** Present when `book` was asked for: whether the visitor booking was made, and if not, why. */
  booking?: { booked: boolean; reason?: string };
}

export interface WithdrawMemberInvitationResult {
  ok: true;
}

export interface DecideMemberInvitationResult {
  invitation: MemberInvitation;
  /** True when this decision completed it and the person is now a member. */
  joined: boolean;
}

export interface RespondToMemberInvitationResult {
  /**
   * `joined`: an admin had already approved, so they are a member now.
   * `waiting`: accepted; an admin has yet to confirm. `declined`: they said no.
   */
  outcome: 'joined' | 'waiting' | 'declined';
  /** With `joined`, for someone not signed in: a custom token to sign them straight in. */
  token?: string;
}

export interface SetMemberInvitesResult {
  club: Club;
}

/* ------------------------------- ical feed (plan §21 B1) ----------------- */

export interface IcalFeedInfo {
  /** `https://…/ical/{token}.ics` */
  url: string;
  /** Same URL with scheme `webcal:`, for "Open in Apple Calendar". */
  webcalUrl: string;
  createdAt: string;
}

/** `{ url: null }` when the member has never created a feed. */
export type GetIcalFeedResult = IcalFeedInfo | { url: null };

export interface CreateIcalFeedResult {
  url: string;
  webcalUrl: string;
}

export interface RotateIcalFeedResult {
  url: string;
  webcalUrl: string;
}

export interface RemoveIcalFeedResult {
  ok: true;
}

/* ------------------------------- invites -------------------------------- */

export interface SendInviteResult {
  invite: Invite;
}

export interface RespondToInviteResult {
  invite: Invite;
  /** The mirrored entries created on accept (both members, every session); empty when declined. */
  entries: Entry[];
  /** Set when accepting a team invite that brought the team from `forming` to `active`. */
  team?: Team;
  /** True when accepting pairs the same two members again within an Individual series (plan §2). Never blocks. */
  repeatPartnerWarning?: boolean;
}

export interface CancelInviteResult {
  invite: Invite;
}

/* -------------------------------- entries ------------------------------- */

export interface SetSoloStatusResult {
  entry: Entry;
}

export interface ClearSoloStatusResult {
  entry: Entry;
}

export interface BulkSoloStatusSkip {
  sessionId: Id;
  date: IsoDate;
  /** Why this session was left untouched. Only `'booked'` today — a real pairing/team commitment is never overwritten. */
  reason: 'booked';
}

export interface SetBulkSoloStatusResult {
  /** Entries created/changed (upserted to `available`/`unavailable`, or flipped to `cancelled` by `'clear'`). */
  updated: number;
  skipped: BulkSoloStatusSkip[];
}

export interface ClaimLookingForPartnerResult {
  entries: Entry[];
  team?: Team;
  /** True when this pairs the same two members again within an Individual series (plan §2). Never blocks. */
  repeatPartnerWarning?: boolean;
}

export interface SignUpWithVisitorResult {
  entries: Entry[];
}

export interface SetSubstituteResult {
  entries: Entry[];
}

export interface ClearSubstituteResult {
  entries: Entry[];
}

export interface CancelEntryResult {
  /** The caller's now-cancelled entry. */
  entry: Entry;
  /** The former partner's entry, flipped back to looking_for_partner, if any. */
  partnerEntry?: Entry;
}

/* -------------------------------- visitors ------------------------------- */

export interface CreateVisitorResult {
  visitor: Visitor;
  /** Plan §12.6: a non-blocking warning, e.g. a display-name collision with an active member. */
  warnings: string[];
}
export interface UpdateVisitorResult {
  visitor: Visitor;
}
export interface DeleteVisitorResult {
  ok: true;
}

/* ---------------------------------- teams --------------------------------- */

export interface CreateTeamResult {
  team: Team;
  entries: Entry[];
}
export interface InviteToTeamResult {
  invite: Invite;
}
export interface AddVisitorToTeamResult {
  team: Team;
}
export interface RemoveVisitorFromTeamResult {
  team: Team;
}
export interface LeaveTeamResult {
  team: Team;
}
export interface RemoveFromTeamResult {
  team: Team;
}
export interface DisbandTeamResult {
  team: Team;
}
export interface TransferCaptaincyResult {
  invite: Invite;
}
export interface AddTeamSessionSubstituteResult {
  entry?: Entry;
  team: Team;
}
export interface ClearTeamSessionSubstituteResult {
  entry?: Entry;
  team: Team;
}

/* --------------------------- admin: imports --------------------------- */

export type ImportMembersResult = MemberImportReport;

export type ImportProgrammeResult = ProgrammeImportReport;

export interface PublishProgrammeResult {
  year: number;
  publishedAt: string;
}

/* --------------------------- admin: misc --------------------------- */

export interface BroadcastResult {
  recipients: number;
}

export interface ListAuditLogResult {
  entries: AuditLogEntry[];
  /** Pass as `before` to fetch the next page; absent when this is the last page. */
  nextBefore?: string;
}

/* --------------------------- admin: members --------------------------- */

export interface AddMemberResult {
  member: Member;
}

export interface UpdateMemberResult {
  member: Member;
  /** False when the patch matched what was already stored — nothing was written. */
  changed: boolean;
}

export interface SetMemberRoleResult {
  member: Member;
}

export interface DeactivateMemberResult {
  member: Member;
  cancelledEntries: number;
  expiredInvites: number;
}

export interface ReactivateMemberResult {
  member: Member;
}

export interface EraseMemberResult {
  ok: true;
}

/* --------------------------- admin: programme edits --------------------------- */

export interface UpdateSeriesResult {
  series: Series;
}

export interface UpdateSessionResult {
  session: Session | null;
  removed: boolean;
}

export interface UpdateWeekdayResult {
  weekday: WeekdayProgramme;
}

/* --------------------------- integrity --------------------------- */

export interface RunPairingSweepResult {
  checkedSessions: number;
  checkedTeams: number;
  violations: IntegrityViolation[];
  repaired: number;
}

/* --------------------------- read helpers --------------------------- */

/** Roster for one session: who is playing, and who is looking. */
export interface SessionRoster {
  sessionId: Id;
  date: IsoDate;
  confirmed: Array<{ pairingId: Id; members: [Member, Member]; substituteFor?: Id }>;
  teams: Team[];
  lookingForPartner: Member[];
  available: Member[];
}

export interface NoticeboardItem {
  entry: Entry;
  member: Member;
  session: { id: Id; date: IsoDate; weekday: Weekday; title: string };
}

export type { Notification };

/* --------------------------- platform admin: clubs --------------------------- */

/** One club as the Platform area shows it. */
export interface ClubSummary {
  club: Club;
  /** Active members, admins included. */
  activeMembers: number;
  /** Active admins of this club. */
  admins: Array<{ memberId: Id; name: string; email?: string }>;
}

/** What the sign-in page may show of a club before anyone has signed in. */
export interface ClubFrontDoor {
  id: Id;
  name: string;
  shortName: string;
  colour?: string;
}

export interface ClubFrontDoorResult {
  /** `null` when no active club matches. */
  club: ClubFrontDoor | null;
}

export interface ListClubsResult {
  clubs: ClubSummary[];
}

export interface CreateClubResult {
  club: Club;
}

export interface UpdateClubResult {
  club: Club;
  /** False when the patch matched what was already stored. */
  changed: boolean;
}

export interface SetClubAdminResult {
  member: Member;
  /** True when this created the person's membership of the club (or the person themself). */
  membershipCreated: boolean;
}
