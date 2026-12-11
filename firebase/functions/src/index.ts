/**
 * Cloud Functions entry point. Each phase of the build plan adds its callables
 * and triggers here; Phase 0.5 ships only a health check to prove the wiring.
 */
import { setGlobalOptions } from 'firebase-functions/v2';
import { onCall } from 'firebase-functions/v2/https';
import { callableOptions } from './lib/callable.js';

// Keep a tight lid on cost: never fan out to many instances for a club-sized load.
setGlobalOptions({ region: 'australia-southeast1', maxInstances: 5 });

export const ping = onCall(callableOptions, (req) => {
  return {
    ok: true,
    at: new Date().toISOString(),
    authed: req.auth?.uid ?? null,
  };
});

// Phase 1 — auth + members
export { requestLoginCode, verifyLoginCode } from './auth/emailCode.js';
export { beforeUserCreated, beforeSignIn } from './auth/blocking.js';
export { setPassword, markPasswordSet, removePassword } from './auth/password.js';
export { updateMyContact, updateMyPrefs, setHiddenClubs, registerDevice, unregisterDevice } from './members/profile.js';
export { importMembers } from './admin/importMembers.js';

// Phase 2 — programme
export { importProgramme } from './admin/importProgramme.js';
export { publishProgramme } from './admin/programme.js';

// Phase 3a — dance card core
export { sendInvite, respondToInvite, cancelInvite } from './entries/invites.js';
export { setSoloStatus, clearSoloStatus, claimLookingForPartner, cancelEntry } from './entries/entries.js';
export { markNotificationsRead } from './notifications/read.js';

// Backlog §21 B2 — bulk day/weekday availability.
export { setBulkSoloStatus } from './entries/bulkSoloStatus.js';

// Phase 4a — visitors + substitutes
export { createVisitor, updateVisitor, deleteVisitor } from './visitors/visitors.js';
export { signUpWithVisitor } from './visitors/signUp.js';
export { setSubstitute, clearSubstitute } from './entries/substitute.js';

// Phase 4b — teams
export {
  createTeam,
  inviteToTeam,
  addVisitorToTeam,
  removeVisitorFromTeam,
  leaveTeam,
  removeFromTeam,
  transferCaptaincy,
  disbandTeam,
  addTeamSessionSubstitute,
  clearTeamSessionSubstitute,
} from './teams/teams.js';

// Phase 5 — notifications fan-out
export { onNotificationCreated } from './notifications/dispatch.js';
export { sendSessionReminders, sendDailyDigest, purgeExpired } from './notifications/scheduled.js';

// Phase 6 — admin extras + integrity
// Platform administration (plan §21 B14.3, stage 2).
export { listClubs, createClub, updateClub, setClubAdmin } from './clubs/platform.js';
export { clubFrontDoor } from './clubs/frontDoor.js';
export { addMember, updateMember, setMemberRole, deactivateMember, reactivateMember, eraseMember } from './admin/members.js';
export { updateSeries, updateSession, updateWeekday } from './admin/programmeEdit.js';
export { broadcast, listAuditLog } from './admin/misc.js';
// The deployed callable name is `runPairingSweep` (plan §9.2's canonical
// name); `sweep.ts` names its `onCall` wrapper `runPairingSweepCallable` to
// avoid colliding with the plain, directly-testable `runPairingSweep`
// function it also exports (see that file's module doc comment).
export { verifyPairingConsistency, runPairingSweepCallable as runPairingSweep } from './integrity/sweep.js';

// Backlog §21 B1 — iCal subscription feed. `icalFeed` is the app's first
// unauthenticated HTTP endpoint (onRequest, not onCall); see its module doc.
export { getIcalFeed, createIcalFeed, rotateIcalFeed, removeIcalFeed } from './ical/tokens.js';
export { icalFeed } from './ical/feed.js';

// Backlog §21 B15.1 — members invite members.
export {
  inviteMember,
  withdrawMemberInvitation,
  decideMemberInvitation,
  respondToMemberInvitation,
  setMemberInvites,
  memberInvitationsNightly,
} from './members/invitations.js';

// Ops — which build is serving? Public, read-only, for the post-deploy smoke
// test (plan §21 B12 item 9); see `version.ts` for why it is not a callable.
export { version } from './version.js';
