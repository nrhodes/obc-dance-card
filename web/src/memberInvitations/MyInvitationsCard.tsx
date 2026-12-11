/**
 * "People you've invited" on Members (plan §21 B15.1): each invitation with
 * the signed-in member's name on it, how it stands, and "Withdraw" while it
 * is still open. Shows only what the member typed themselves; what the
 * invited person went on to tell the club is not theirs to see.
 */
import { useState } from 'react';
import type { MemberInvitation } from '@obc/shared';
import { withdrawMemberInvitation } from '../api';
import { toAppError } from '../firebase';
import { mapActionError } from '../lib/actionErrors';
import { SubscriptionError } from '../components/SubscriptionError';
import { invitationStatusText, isStillOpen } from './status';

/** Closed invitations stay listed this long, so the member sees how each ended. */
const SHOW_CLOSED_FOR_MS = 30 * 24 * 3600 * 1000;

export function MyInvitationsCard({ invitations, error }: { invitations: MemberInvitation[]; error: { code: string } | null }) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [now] = useState(() => Date.now());

  const listed = invitations
    .filter((i) => i.status !== 'withdrawn')
    .filter((i) => isStillOpen(i, now) || now - new Date(i.closedAt ?? i.expiresAt).getTime() < SHOW_CLOSED_FOR_MS)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  if (!error && listed.length === 0) return null;

  async function handleWithdraw(invitation: MemberInvitation) {
    setBusyId(invitation.id);
    setActionError(null);
    try {
      await withdrawMemberInvitation({ invitationId: invitation.id });
    } catch (err) {
      setActionError(mapActionError(toAppError(err)));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="card">
      <h2>People you&apos;ve invited</h2>
      {error && <SubscriptionError resource="your invitations" />}
      {actionError && (
        <div className="alert alert-error" role="alert">
          {actionError}
        </div>
      )}
      <ul className="member-invitation-list">
        {listed.map((i) => (
          <li key={i.id}>
            <div>
              <strong>
                {i.firstName} {i.lastName}
              </strong>
              <div className="muted">{i.emailLower}</div>
            </div>
            <div className="member-invitation-status">{invitationStatusText(i, now)}</div>
            {isStillOpen(i, now) && (
              <button
                type="button"
                className="button button-secondary"
                disabled={busyId === i.id}
                aria-label={`Withdraw your invitation to ${i.firstName} ${i.lastName}`}
                onClick={() => void handleWithdraw(i)}
              >
                {busyId === i.id ? 'Withdrawing…' : 'Withdraw'}
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
