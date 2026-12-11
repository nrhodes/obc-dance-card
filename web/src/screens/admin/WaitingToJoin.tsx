/**
 * Admin: "Waiting to join" (plan §21 B15.1). Every open invitation to join
 * the club, with what the invited person told the club once they have
 * accepted, and Approve / Decline. Also where an admin turns members'
 * invitations on or off for the club.
 *
 * Approving one that has not been accepted yet means "yes, this is a
 * member": it completes the moment they accept. The person becomes a member
 * only when both have happened.
 */
import { useEffect, useState } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { MEMBER_GRADES, type MemberGrade, type MemberInvitation, type MemberInvitationDetails } from '@obc/shared';
import { db, toAppError } from '../../firebase';
import { decideMemberInvitation, setMemberInvites } from '../../api';
import { mapAdminActionError } from '../../admin/adminErrors';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { SubscriptionError } from '../../components/SubscriptionError';
import { useClub } from '../../club/useClub';
import { formatDateNZ } from '../../lib/format';
import { todayNZ } from '@obc/shared';
import { useMembersDirectory } from '../../members/useMembersDirectory';
import { useMemberInvitesOn } from '../../memberInvitations/useMemberInvitesOn';
import { useOpenMemberInvitations } from '../../memberInvitations/useOpenMemberInvitations';

/** NZ Bridge's own public masterpoint search; the admin looks the person up there and sets the grade. */
const NZ_BRIDGE_LOOKUP_URL = 'https://www.nzbridge.co.nz/online-points.html';

const GRADE_LABELS: Record<MemberGrade, string> = {
  Open: 'Open',
  Intermediate: 'Intermediate',
  Junior: 'Junior',
  Unknown: 'Not sure',
};

function day(iso: string): string {
  return formatDateNZ(todayNZ(new Date(iso)));
}

function WaitingRow({ invitation }: { invitation: MemberInvitation }) {
  const cp = useClub();
  const { nameOf } = useMembersDirectory();
  const [details, setDetails] = useState<MemberInvitationDetails | null>(null);
  const [grade, setGrade] = useState<MemberGrade | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [declining, setDeclining] = useState(false);

  useEffect(() => {
    return onSnapshot(
      doc(db, cp.memberInvitationDetails(invitation.id)),
      (snap) => setDetails((snap.data() as MemberInvitationDetails | undefined) ?? null),
      (err) => console.error('subscription_failed', 'admin_member_invitation_details', err.code),
    );
  }, [cp, invitation.id]);

  const accepted = invitation.acceptedAt ? details?.accepted : undefined;
  const chosenGrade = grade ?? accepted?.grade ?? null;
  const name = accepted ? `${accepted.firstName} ${accepted.lastName}` : `${invitation.firstName} ${invitation.lastName}`;
  const inviters = invitation.inviterMemberIds.map((id) => nameOf(id)).join(', ');

  async function decide(approve: boolean) {
    setBusy(true);
    setError(null);
    try {
      await decideMemberInvitation({
        invitationId: invitation.id,
        approve,
        ...(approve && chosenGrade ? { grade: chosenGrade } : {}),
      });
      setDeclining(false);
    } catch (err) {
      setError(mapAdminActionError(toAppError(err)));
    } finally {
      setBusy(false);
    }
  }

  return (
    <li>
      <div>
        <strong>{name}</strong> <span className="muted">{invitation.emailLower}</span>
      </div>
      <div className="muted">
        Invited by {inviters}, {day(invitation.createdAt)}
      </div>
      {invitation.acceptedAt ? (
        <div>
          Accepted {day(invitation.acceptedAt)}
          {accepted && (
            <>
              {' '}
              · says {GRADE_LABELS[accepted.grade]}
              {' · '}
              {/* What an admin checks against the club's printed programme (Neil, 2026-12-12). */}
              {accepted.phone ? <strong>Phone {accepted.phone}</strong> : 'No phone given'}
              {accepted.nzbNumber ? ` · NZ Bridge ${accepted.nzbNumber}` : ''}
            </>
          )}{' '}
          <a href={NZ_BRIDGE_LOOKUP_URL} target="_blank" rel="noreferrer noopener">
            Look up on NZ Bridge
          </a>
        </div>
      ) : (
        <div>Not accepted yet</div>
      )}
      {invitation.approvedAt && <div role="status">Approved {day(invitation.approvedAt)}—they join as soon as they accept.</div>}
      {/* One row, the grade's label beside its menu, so Approve and Decline sit level and the same height. */}
      <div className="actions-row actions-row-level">
        {!invitation.approvedAt && invitation.acceptedAt && (
          <span className="field-inline">
            <label htmlFor={`waiting-grade-${invitation.id}`}>Grade</label>
            <select
              id={`waiting-grade-${invitation.id}`}
              value={chosenGrade ?? 'Unknown'}
              onChange={(e) => setGrade(e.target.value as MemberGrade)}
              disabled={busy}
            >
              {MEMBER_GRADES.map((g) => (
                <option key={g} value={g}>
                  {GRADE_LABELS[g]}
                </option>
              ))}
            </select>
          </span>
        )}
        {!invitation.approvedAt && (
          <button type="button" className="button button-primary" disabled={busy} aria-label={`Approve ${name}`} onClick={() => void decide(true)}>
            Approve
          </button>
        )}
        <button type="button" className="button button-secondary" disabled={busy} aria-label={`Decline ${name}`} onClick={() => setDeclining(true)}>
          Decline
        </button>
      </div>
      {error && !declining && (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      )}
      {declining && (
        <ConfirmDialog
          title={`Decline ${name}?`}
          body={
            invitation.acceptedAt
              ? `${name} will be emailed that the club did not confirm their membership, and ${inviters} will be told.`
              : `${inviters} will be told the club did not confirm ${name}. ${name} hears nothing more.`
          }
          confirmLabel="Decline"
          busy={busy}
          error={error}
          onConfirm={() => void decide(false)}
          onClose={() => setDeclining(false)}
        />
      )}
    </li>
  );
}

export function WaitingToJoin() {
  const invitesOn = useMemberInvitesOn();
  const { invitations, error } = useOpenMemberInvitations(true);
  const [busy, setBusy] = useState(false);
  const [settingError, setSettingError] = useState<string | null>(null);

  async function toggle() {
    setBusy(true);
    setSettingError(null);
    try {
      await setMemberInvites({ mode: invitesOn ? 'off' : 'approval' });
    } catch (err) {
      setSettingError(mapAdminActionError(toAppError(err)));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="card">
        <h2>Invitations from members</h2>
        <p>
          {invitesOn
            ? 'On. Any member can invite someone to join by giving their name and email address. Nobody joins until they have accepted and an administrator has approved them here.'
            : 'Off. Only administrators add members.'}
        </p>
        {settingError && (
          <div className="alert alert-error" role="alert">
            {settingError}
          </div>
        )}
        <div className="actions-row">
          <button type="button" className="button button-secondary" disabled={busy} onClick={() => void toggle()}>
            {invitesOn ? 'Turn invitations off' : 'Let members invite people'}
          </button>
        </div>
      </div>

      <div className="card">
        <h2>Waiting to join ({invitations.length})</h2>
        {error && <SubscriptionError resource="invitations" />}
        {!error && invitations.length === 0 && <p className="muted">Nobody is waiting.</p>}
        <ul className="member-invitation-list member-invitation-list-admin">
          {invitations.map((i) => (
            <WaitingRow key={i.id} invitation={i} />
          ))}
        </ul>
      </div>
    </>
  );
}
