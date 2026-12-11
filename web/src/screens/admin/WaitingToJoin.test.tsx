import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MemberInvitation, MemberInvitationDetails } from '@obc/shared';
import { nzBridgeLookupUrl } from '../../memberInvitations/nzBridge';
import { WaitingToJoin } from './WaitingToJoin';

let invitations: MemberInvitation[] = [];
let details: Record<string, MemberInvitationDetails> = {};
let invitesOn = true;
const decideMock = vi.fn();
const setMemberInvitesMock = vi.fn();

vi.mock('../../memberInvitations/useMemberInvitesOn', () => ({ useMemberInvitesOn: () => invitesOn }));
vi.mock('../../memberInvitations/useOpenMemberInvitations', () => ({
  useOpenMemberInvitations: () => ({ invitations, error: null }),
}));
vi.mock('../../members/useMembersDirectory', () => ({
  useMembersDirectory: () => ({ nameOf: (id: string) => ({ m1: 'Alex Smith', m2: 'Jo Brown' })[id] ?? id }),
}));
vi.mock('../../firebase', () => ({ db: {}, toAppError: (err: unknown) => err }));
vi.mock('../../api', () => ({
  decideMemberInvitation: (...args: unknown[]) => decideMock(...args),
  setMemberInvites: (...args: unknown[]) => setMemberInvitesMock(...args),
}));
// Each row reads its admins-only details document.
vi.mock('firebase/firestore', () => ({
  doc: (_db: unknown, path: string) => path,
  onSnapshot: (path: string, next: (snap: { data: () => unknown }) => void) => {
    const id = path.split('/').slice(-3)[0]!;
    next({ data: () => details[id] });
    return () => {};
  },
}));

afterEach(() => {
  invitations = [];
  details = {};
  invitesOn = true;
  decideMock.mockReset();
  setMemberInvitesMock.mockReset();
});

function invitation(overrides: Partial<MemberInvitation> = {}): MemberInvitation {
  return {
    id: 'inv1',
    emailLower: 'pat@example.org',
    firstName: 'Pat',
    lastName: 'Jones',
    inviterMemberIds: ['m1', 'm2'],
    status: 'open',
    expiresAt: '2099-01-01T00:00:00.000Z',
    createdAt: '2027-01-10T00:00:00.000Z',
    updatedAt: '2027-01-10T00:00:00.000Z',
    ...overrides,
  } as MemberInvitation;
}

describe('WaitingToJoin (plan B15.1)', () => {
  it('shows what an accepted person told the club and approves with the grade the admin sets', async () => {
    invitations = [invitation({ acceptedAt: '2027-01-12T00:00:00.000Z' })];
    details = {
      inv1: {
        id: 'inv1',
        accepted: { firstName: 'Patricia', lastName: 'Jones', grade: 'Unknown', phone: '021 555 0100', nzbNumber: '12345' },
        updatedAt: '2027-01-12T00:00:00.000Z',
      } as MemberInvitationDetails,
    };
    decideMock.mockResolvedValue({ joined: true });
    const user = userEvent.setup();
    render(<WaitingToJoin />);
    expect(screen.getByRole('heading', { name: 'Waiting to join (1)' })).toBeTruthy();
    const row = screen.getByText('Patricia Jones').closest('li')!;
    expect(row.textContent).toContain('Invited by Alex Smith, Jo Brown');
    expect(row.textContent).toContain('says Not sure');
    expect(row.textContent).toContain('Phone 021 555 0100');
    expect(row.textContent).toContain('NZ Bridge 12345');
    // Already searched for their number, so the admin lands on the person.
    expect(within(row).getByRole('link', { name: 'Look up on NZ Bridge' }).getAttribute('href')).toBe(
      'https://www.nzbridge.co.nz/online-points.html?mp_filter_name=&mp_filter_number=12345&mp_search=Search',
    );
    expect(nzBridgeLookupUrl()).toBe('https://www.nzbridge.co.nz/online-points.html');
    await user.selectOptions(within(row).getByLabelText('Grade'), 'Intermediate');
    await user.click(within(row).getByRole('button', { name: 'Approve Patricia Jones' }));
    expect(decideMock).toHaveBeenCalledWith({ invitationId: 'inv1', approve: true, grade: 'Intermediate' });
  });

  it('approves ahead of acceptance without a grade, and then shows it as approved', async () => {
    invitations = [invitation()];
    decideMock.mockResolvedValue({ joined: false });
    const user = userEvent.setup();
    const { rerender } = render(<WaitingToJoin />);
    expect(screen.getByText('Not accepted yet')).toBeTruthy();
    expect(screen.queryByLabelText('Grade')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Approve Pat Jones' }));
    expect(decideMock).toHaveBeenCalledWith({ invitationId: 'inv1', approve: true });

    invitations = [invitation({ approvedAt: '2027-01-11T00:00:00.000Z' })];
    rerender(<WaitingToJoin />);
    expect(screen.getByText(/they join as soon as they accept/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Approve Pat Jones' })).toBeNull();
  });

  it('declines only after confirming, saying who will hear', async () => {
    invitations = [invitation()];
    decideMock.mockResolvedValue({ joined: false });
    const user = userEvent.setup();
    render(<WaitingToJoin />);
    await user.click(screen.getByRole('button', { name: 'Decline Pat Jones' }));
    expect(decideMock).not.toHaveBeenCalled();
    expect(screen.getByText(/Pat Jones hears nothing more/)).toBeTruthy();
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Decline' }));
    expect(decideMock).toHaveBeenCalledWith({ invitationId: 'inv1', approve: false });
  });

  it('turns the club setting on and off, showing the server\'s reason when it refuses', async () => {
    invitesOn = false;
    setMemberInvitesMock.mockRejectedValue({ code: 'failed-precondition', message: 'Set the club a web address first.' });
    const user = userEvent.setup();
    render(<WaitingToJoin />);
    expect(screen.getByText('Off. Only administrators add members.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Let members invite people' }));
    expect(setMemberInvitesMock).toHaveBeenCalledWith({ mode: 'approval' });
    expect((await screen.findByRole('alert')).textContent).toBe('Set the club a web address first.');
  });
});
