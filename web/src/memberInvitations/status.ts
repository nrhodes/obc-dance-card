/** How an invitation to join the club stands, in words, for the member who sent it (plan §21 B15.1). */
import type { MemberInvitation } from '@obc/shared';

export function isStillOpen(invitation: MemberInvitation, nowMs: number = Date.now()): boolean {
  return invitation.status === 'open' && new Date(invitation.expiresAt).getTime() > nowMs;
}

export function invitationStatusText(invitation: MemberInvitation, nowMs: number = Date.now()): string {
  const first = invitation.firstName;
  switch (invitation.status) {
    case 'open':
      if (!isStillOpen(invitation, nowMs)) return 'Ran out';
      if (invitation.acceptedAt) return 'Waiting for the club to confirm';
      if (invitation.approvedAt) return `Confirmed by the club—waiting for ${first} to accept`;
      return `Waiting for ${first} to accept`;
    case 'joined':
      return 'Joined';
    case 'declinedByInvitee':
      return `${first} said no`;
    case 'declinedByAdmin':
      return 'Not confirmed by the club';
    case 'expired':
      return 'Ran out';
    case 'withdrawn':
      return 'Withdrawn';
  }
}
