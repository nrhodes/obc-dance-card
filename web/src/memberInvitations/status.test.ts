import { describe, expect, it } from 'vitest';
import type { MemberInvitation } from '@obc/shared';
import { invitationStatusText, isStillOpen } from './status';

const NOW = Date.parse('2027-02-01T00:00:00.000Z');

function invitation(overrides: Partial<MemberInvitation> = {}): MemberInvitation {
  return {
    id: 'inv1',
    emailLower: 'pat@example.org',
    firstName: 'Pat',
    lastName: 'Jones',
    inviterMemberIds: ['m1'],
    status: 'open',
    expiresAt: '2027-02-20T00:00:00.000Z',
    createdAt: '2027-01-21T00:00:00.000Z',
    updatedAt: '2027-01-21T00:00:00.000Z',
    ...overrides,
  } as MemberInvitation;
}

describe('invitationStatusText', () => {
  it('says who an open invitation is waiting on', () => {
    expect(invitationStatusText(invitation(), NOW)).toBe('Waiting for Pat to accept');
    expect(invitationStatusText(invitation({ acceptedAt: '2027-01-25T00:00:00.000Z' }), NOW)).toBe(
      'Waiting for the club to confirm',
    );
    expect(invitationStatusText(invitation({ approvedAt: '2027-01-25T00:00:00.000Z' }), NOW)).toBe(
      'Confirmed by the club—waiting for Pat to accept',
    );
  });

  it('treats an open invitation past its date as run out, before the nightly job closes it', () => {
    const lapsed = invitation({ expiresAt: '2027-01-31T00:00:00.000Z' });
    expect(isStillOpen(lapsed, NOW)).toBe(false);
    expect(invitationStatusText(lapsed, NOW)).toBe('Ran out');
  });

  it('names each way an invitation ends', () => {
    expect(invitationStatusText(invitation({ status: 'joined' }), NOW)).toBe('Joined');
    expect(invitationStatusText(invitation({ status: 'declinedByInvitee' }), NOW)).toBe('Pat said no');
    expect(invitationStatusText(invitation({ status: 'declinedByAdmin' }), NOW)).toBe('Not confirmed by the club');
    expect(invitationStatusText(invitation({ status: 'expired' }), NOW)).toBe('Ran out');
  });
});
