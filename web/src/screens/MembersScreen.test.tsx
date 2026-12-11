import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { vi } from 'vitest';
import type { Member, MemberInvitation } from '@obc/shared';
import { MembersScreen } from './MembersScreen';

let membersFixture: Member[] = [];
let errorFixture: { code: string } | null = null;
let loadingFixture = false;

vi.mock('../members/useMembersDirectory', () => ({
  useMembersDirectory: () => ({
    members: membersFixture,
    byId: new Map(membersFixture.map((m) => [m.id, m])),
    nameOf: (id: string) => membersFixture.find((m) => m.id === id)?.firstName ?? id,
    loading: loadingFixture,
    error: errorFixture,
  }),
}));

let invitesOn = false;
let myInvitations: MemberInvitation[] = [];
const inviteMemberMock = vi.fn();
const withdrawMock = vi.fn();

vi.mock('../auth/useAuth', () => ({
  useAuth: () => ({ member: { id: 'me', firstName: 'Me', lastName: 'Myself', cohort: 'club' } }),
}));
vi.mock('../memberInvitations/useMemberInvitesOn', () => ({ useMemberInvitesOn: () => invitesOn }));
vi.mock('../memberInvitations/useMyMemberInvitations', () => ({
  useMyMemberInvitations: (_uid: string, enabled: boolean) => ({ invitations: enabled ? myInvitations : [], error: null }),
}));
vi.mock('../firebase', () => ({ db: {}, toAppError: (err: unknown) => err }));
vi.mock('../api', () => ({
  inviteMember: (...args: unknown[]) => inviteMemberMock(...args),
  withdrawMemberInvitation: (...args: unknown[]) => withdrawMock(...args),
}));

afterEach(() => {
  invitesOn = false;
  myInvitations = [];
  inviteMemberMock.mockReset();
  withdrawMock.mockReset();
  membersFixture = [];
  errorFixture = null;
  loadingFixture = false;
});

function member(overrides: Partial<Member> = {}): Member {
  return {
    id: 'm1',
    firstName: 'Jane',
    lastName: 'Doe',
    phone: '021 555 0100',
    email: 'jane.doe@example.org',
    grade: 'Open',
    role: 'member',
    cohort: 'club',
    active: true,
    createdAt: '2027-01-01T00:00:00.000Z',
    updatedAt: '2027-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('MembersScreen', () => {
  it('shows an empty state with no members', () => {
    render(<MembersScreen />);
    expect(screen.getByText('No members match.')).toBeTruthy();
  });

  it('lists members sorted by last name with tel:/mailto: links', () => {
    membersFixture = [
      member({ id: 'm1', firstName: 'Zack', lastName: 'Young', phone: '021 555 0102', email: 'zack.young@example.org' }),
      member({ id: 'm2', firstName: 'Jane', lastName: 'Adams', phone: '021 555 0101', email: 'jane.adams@example.org' }),
    ];
    render(<MembersScreen />);
    const rows = screen.getAllByRole('row').slice(1); // drop the header row
    expect(rows[0]!.textContent).toContain('Jane Adams');
    expect(rows[1]!.textContent).toContain('Zack Young');

    const phoneLink = screen.getByRole('link', { name: /Call Jane Adams/ });
    expect(phoneLink.getAttribute('href')).toBe('tel:021 555 0101');
    const emailLink = screen.getByRole('link', { name: /Email Jane Adams/ });
    expect(emailLink.getAttribute('href')).toBe('mailto:jane.adams@example.org');
  });

  it('tolerates a member with no phone or email — renders nothing, not "undefined"', () => {
    const noContact = member({ id: 'm3', firstName: 'No', lastName: 'Contact', phone: '' });
    delete noContact.email;
    membersFixture = [noContact];
    render(<MembersScreen />);
    expect(screen.getByText('No Contact')).toBeTruthy();
    expect(screen.queryByRole('link', { name: /Call/ })).toBeNull();
    expect(screen.queryByRole('link', { name: /Email/ })).toBeNull();
    expect(screen.queryByText('undefined')).toBeNull();
  });

  it('filters by name, case-insensitively', async () => {
    membersFixture = [
      member({ id: 'm1', firstName: 'Jane', lastName: 'Doe' }),
      member({ id: 'm2', firstName: 'John', lastName: 'Smith' }),
    ];
    const user = userEvent.setup();
    render(<MembersScreen />);
    await user.type(screen.getByLabelText('Search by name'), 'smith');
    expect(screen.queryByText('Jane Doe')).toBeNull();
    expect(screen.getByText('John Smith')).toBeTruthy();
  });

  it('shows a subscription error banner', () => {
    errorFixture = { code: 'permission-denied' };
    render(<MembersScreen />);
    expect(screen.getByRole('alert')).toBeTruthy();
  });
});

function invitation(overrides: Partial<MemberInvitation> = {}): MemberInvitation {
  return {
    id: 'inv1',
    emailLower: 'pat@example.org',
    firstName: 'Pat',
    lastName: 'Jones',
    inviterMemberIds: ['me'],
    status: 'open',
    expiresAt: new Date(Date.now() + 20 * 86400_000).toISOString(),
    createdAt: new Date(Date.now() - 86400_000).toISOString(),
    updatedAt: new Date(Date.now() - 86400_000).toISOString(),
    ...overrides,
  } as MemberInvitation;
}

describe('MembersScreen: inviting people to join (plan B15.1)', () => {
  it('offers nothing where the club has not turned invitations on', () => {
    myInvitations = [invitation()];
    render(<MembersScreen />);
    expect(screen.queryByRole('button', { name: 'Invite a member' })).toBeNull();
    expect(screen.queryByText("People you've invited")).toBeNull();
  });

  it('sends an invitation with a name and an email address, and nothing else', async () => {
    invitesOn = true;
    inviteMemberMock.mockResolvedValue({ outcome: 'sent' });
    const user = userEvent.setup();
    render(<MembersScreen />);
    await user.click(screen.getByRole('button', { name: 'Invite a member' }));
    await user.type(screen.getByLabelText('First name'), 'Pat');
    await user.type(screen.getByLabelText('Last name'), 'Jones');
    await user.type(screen.getByLabelText('Email address'), 'Pat@Example.org');
    await user.click(screen.getByRole('button', { name: 'Send invite' }));
    expect(inviteMemberMock).toHaveBeenCalledWith({ firstName: 'Pat', lastName: 'Jones', email: 'pat@example.org' });
    expect(await screen.findByText('Invitation sent to Pat Jones.')).toBeTruthy();
  });

  it('says so when the person is already a member', async () => {
    invitesOn = true;
    inviteMemberMock.mockResolvedValue({ outcome: 'alreadyMember' });
    const user = userEvent.setup();
    render(<MembersScreen />);
    await user.click(screen.getByRole('button', { name: 'Invite a member' }));
    await user.type(screen.getByLabelText('First name'), 'Pat');
    await user.type(screen.getByLabelText('Last name'), 'Jones');
    await user.type(screen.getByLabelText('Email address'), 'pat@example.org');
    await user.click(screen.getByRole('button', { name: 'Send invite' }));
    expect(await screen.findByText('Pat Jones is already a member. Find them in Members.')).toBeTruthy();
  });

  it('shows a refusal in the server\'s own words', async () => {
    invitesOn = true;
    inviteMemberMock.mockRejectedValue({ code: 'resource-exhausted', message: 'You can send 5 invitations a day.' });
    const user = userEvent.setup();
    render(<MembersScreen />);
    await user.click(screen.getByRole('button', { name: 'Invite a member' }));
    await user.type(screen.getByLabelText('First name'), 'Pat');
    await user.type(screen.getByLabelText('Last name'), 'Jones');
    await user.type(screen.getByLabelText('Email address'), 'pat@example.org');
    await user.click(screen.getByRole('button', { name: 'Send invite' }));
    expect((await screen.findByRole('alert')).textContent).toBe('You can send 5 invitations a day.');
  });

  it('offers to invite someone a search did not find, starting from what was typed', async () => {
    invitesOn = true;
    const user = userEvent.setup();
    render(<MembersScreen />);
    await user.type(screen.getByLabelText('Search by name'), 'Pat Jones');
    await user.click(screen.getByRole('button', { name: 'Invite them' }));
    expect((screen.getByLabelText('First name') as HTMLInputElement).value).toBe('Pat');
    expect((screen.getByLabelText('Last name') as HTMLInputElement).value).toBe('Jones');
  });

  it('lists the people the member has invited, how each stands, and withdraws an open one', async () => {
    invitesOn = true;
    withdrawMock.mockResolvedValue({ ok: true });
    myInvitations = [
      invitation(),
      invitation({ id: 'inv2', firstName: 'Sam', lastName: 'Lee', emailLower: 'sam@example.org', acceptedAt: new Date().toISOString() }),
      invitation({ id: 'inv3', firstName: 'Kim', lastName: 'Tay', status: 'joined', closedAt: new Date().toISOString() }),
      invitation({ id: 'inv4', firstName: 'Gone', lastName: 'Away', status: 'withdrawn', closedAt: new Date().toISOString() }),
    ];
    const user = userEvent.setup();
    render(<MembersScreen />);
    expect(screen.getByText('Waiting for Pat to accept')).toBeTruthy();
    expect(screen.getByText('Waiting for the club to confirm')).toBeTruthy();
    expect(screen.getByText('Joined')).toBeTruthy();
    expect(screen.queryByText('Gone Away')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Withdraw your invitation to Kim Tay' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Withdraw your invitation to Pat Jones' }));
    expect(withdrawMock).toHaveBeenCalledWith({ invitationId: 'inv1' });
  });
});
