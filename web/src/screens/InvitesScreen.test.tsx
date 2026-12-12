import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Invite } from '@obc/shared';
import { InvitesScreen } from './InvitesScreen';

const respondToInviteMock = vi.fn();
const cancelInviteMock = vi.fn();

vi.mock('../api', () => ({
  respondToInvite: (...args: unknown[]) => respondToInviteMock(...args),
  cancelInvite: (...args: unknown[]) => cancelInviteMock(...args),
}));

afterEach(() => {
  respondToInviteMock.mockReset();
  cancelInviteMock.mockReset();
  teamsFixture = [];
  clubOfInvite = {};
  myClubsFixture = [];
  lookedUpClubs.length = 0;
});

let invitesFixture: { incoming: Invite[]; outgoing: Invite[]; resolved: Invite[]; loading: boolean } = {
  incoming: [],
  outgoing: [],
  resolved: [],
  loading: false,
};

/** Which club each fixture invite belongs to; the default club unless a test says otherwise. */
let clubOfInvite: Record<string, string> = {};
const tag = (list: Invite[]) => list.map((invite) => ({ clubId: clubOfInvite[invite.id] ?? 'orewa', invite }));

vi.mock('../invites/useInvites', () => ({
  useInvites: () => ({
    ...invitesFixture,
    all: {
      incoming: tag(invitesFixture.incoming),
      outgoing: tag(invitesFixture.outgoing),
      resolved: tag(invitesFixture.resolved),
    },
  }),
}));

vi.mock('../admin/useEffectiveMember', () => ({
  useEffectiveMember: () => ({ effectiveMemberId: 'member-a', onBehalfOfMemberId: undefined, actingAsName: null }),
}));

let myClubsFixture: Array<{ id: string; name: string; shortName: string }> = [];

vi.mock('../club/useClub', () => ({
  useClub: () => ({ clubId: 'orewa' }),
  useClubs: () => ({ clubs: myClubsFixture, currentClubId: 'orewa', shownClubIds: ['orewa'] }),
}));

/** Stands in for the other club's names, programme and teams, and records which clubs were asked for. */
const lookedUpClubs: string[] = [];

vi.mock('../invites/InviteClubLookup', async () => {
  const { useEffect } = await import('react');
  return {
    InviteClubLookup: ({ clubId, onLookup }: { clubId: string; onLookup: (clubId: string, lookup: unknown) => void }) => {
      useEffect(() => {
        lookedUpClubs.push(clubId);
        onLookup(clubId, {
          nameOf: (id: string) => ({ 'member-a': 'Jane Doe', 'member-t': 'Tessa Test' })[id] ?? id,
          sessions: [{ id: 's1', date: '2027-03-03', weekday: 'wednesday' }],
          series: [],
          teamName: () => undefined,
        });
      }, [clubId, onLookup]);
      return null;
    },
  };
});

vi.mock('../members/useMembersDirectory', () => ({
  useMembersDirectory: () => ({
    members: [],
    byId: new Map(),
    nameOf: (id: string) => ({ 'member-a': 'Jane Doe', 'member-b': 'John Smith' })[id] ?? id,
    loading: false,
  }),
}));

let teamsFixture: Array<{ id: string; name: string }> = [];

vi.mock('../teams/useTeams', () => ({
  useTeams: () => ({
    teams: teamsFixture,
    loading: false,
    teamsForSeries: () => teamsFixture,
    myTeamForSeries: () => null,
    teamById: (id: string) => teamsFixture.find((t) => t.id === id),
  }),
}));

vi.mock('../programme/useProgramme', () => ({
  useProgramme: () => ({
    year: 2027,
    programme: null,
    weekdays: [],
    series: [
      {
        id: 'monday-campbell-cave-teams',
        weekday: 'monday',
        name: 'Campbell Cave Teams',
        scoring: 'Scr',
        format: 'Teams',
        bestOf: null,
        allowSubstitute: true,
        order: 0,
        sessionIds: [],
        teamMin: 4,
        teamMax: 6,
        createdAt: '',
        updatedAt: '',
      },
    ],
    sessions: [
      {
        id: 's1',
        date: '2027-01-11',
        weekday: 'monday',
        seriesId: null,
        kind: 'series',
        title: 'Marion Taylor Pairs',
        partnerRequired: true,
        createdAt: '',
        updatedAt: '',
      },
    ],
    loading: false,
  }),
}));

function invite(overrides: Partial<Invite>): Invite {
  return {
    id: 'invite-1',
    scope: 'session',
    year: 2027,
    sessionIds: ['s1'],
    seriesId: null,
    teamId: null,
    fromMemberId: 'member-b',
    toMemberId: 'member-a',
    status: 'pending',
    createdBy: 'member-b',
    expiresAt: '2027-01-11T01:00:00.000Z',
    createdAt: '2027-01-01T00:00:00.000Z',
    updatedAt: '2027-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('InvitesScreen', () => {
  it('shows empty states when there is nothing to act on', () => {
    invitesFixture = { incoming: [], outgoing: [], resolved: [], loading: false };
    render(<InvitesScreen />);
    expect(screen.getByText('No invites waiting for you.')).toBeTruthy();
    expect(screen.getByText('You have no pending invites out.')).toBeTruthy();
    expect(screen.getByText('Nothing yet.')).toBeTruthy();
  });

  it('accepts an incoming invite and shows the repeat-partner notice', async () => {
    respondToInviteMock.mockResolvedValueOnce({ invite: invite({ status: 'accepted' }), entries: [], repeatPartnerWarning: true });
    invitesFixture = { incoming: [invite({})], outgoing: [], resolved: [], loading: false };
    const user = userEvent.setup();
    render(<InvitesScreen />);

    expect(screen.getByText(/John Smith/)).toBeTruthy();
    expect(screen.getByText(/single session/)).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Accept' }));

    expect(respondToInviteMock).toHaveBeenCalledWith({ inviteId: 'invite-1', accept: true });
    expect(await screen.findByText(/already played with John Smith/)).toBeTruthy();
  });

  it('asks a new member to confirm sessions booked with them before they joined, one by one or all at once', async () => {
    respondToInviteMock.mockResolvedValue({ invite: invite({ status: 'accepted' }), entries: [] });
    invitesFixture = {
      incoming: [
        invite({ id: 'b1', replacesVisitorId: 'v1', sessionIds: ['s1'] }),
        invite({ id: 'b2', replacesVisitorId: 'v1', sessionIds: ['s2'] }),
      ],
      outgoing: [],
      resolved: [],
      loading: false,
    };
    const user = userEvent.setup();
    render(<InvitesScreen />);
    expect(screen.getAllByText(/booked to play with you before you joined/)).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'Accept' })).toBeNull();

    await user.click(screen.getAllByRole('button', { name: 'Confirm' })[1]!);
    expect(respondToInviteMock).toHaveBeenCalledWith({ inviteId: 'b2', accept: true });

    respondToInviteMock.mockClear();
    await user.click(screen.getByRole('button', { name: 'Confirm all 2 booked before you joined' }));
    expect(respondToInviteMock.mock.calls.map((c) => c[0].inviteId)).toEqual(['b1', 'b2']);
  });

  it('declines an incoming invite', async () => {
    respondToInviteMock.mockResolvedValueOnce({ invite: invite({ status: 'declined' }), entries: [] });
    invitesFixture = { incoming: [invite({})], outgoing: [], resolved: [], loading: false };
    const user = userEvent.setup();
    render(<InvitesScreen />);

    await user.click(screen.getByRole('button', { name: 'Decline' }));
    expect(respondToInviteMock).toHaveBeenCalledWith({ inviteId: 'invite-1', accept: false });
  });

  it('withdraws an outgoing invite', async () => {
    cancelInviteMock.mockResolvedValueOnce({ invite: invite({ status: 'cancelled', fromMemberId: 'member-a', toMemberId: 'member-b' }) });
    invitesFixture = {
      incoming: [],
      outgoing: [invite({ fromMemberId: 'member-a', toMemberId: 'member-b' })],
      resolved: [],
      loading: false,
    };
    const user = userEvent.setup();
    render(<InvitesScreen />);

    await user.click(screen.getByRole('button', { name: 'Withdraw' }));
    expect(cancelInviteMock).toHaveBeenCalledWith({ inviteId: 'invite-1' });
  });

  it('shows a failed-precondition error verbatim when accepting fails', async () => {
    respondToInviteMock.mockRejectedValueOnce({
      code: 'failed-precondition',
      message: 'Conflicting session(s): 2027-01-11. The invite is still pending.',
    });
    invitesFixture = { incoming: [invite({})], outgoing: [], resolved: [], loading: false };
    const user = userEvent.setup();
    render(<InvitesScreen />);

    await user.click(screen.getByRole('button', { name: 'Accept' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Conflicting session(s): 2027-01-11. The invite is still pending.',
    );
  });

  it('maps a resource-exhausted decline error to a fixed message', async () => {
    respondToInviteMock.mockRejectedValueOnce({ code: 'resource-exhausted', message: 'internal' });
    invitesFixture = { incoming: [invite({})], outgoing: [], resolved: [], loading: false };
    const user = userEvent.setup();
    render(<InvitesScreen />);

    await user.click(screen.getByRole('button', { name: 'Decline' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Too many invites today');
  });

  it('labels a team join invite "Team invite from <captain> — <team name> (<series>)"', () => {
    teamsFixture = [{ id: 'team-1', name: 'Doe team' }];
    invitesFixture = {
      incoming: [
        invite({
          scope: 'team',
          kind: 'join',
          teamId: 'team-1',
          seriesId: 'monday-campbell-cave-teams',
          sessionIds: ['s-teams-1'],
        }),
      ],
      outgoing: [],
      resolved: [],
      loading: false,
    };
    render(<InvitesScreen />);
    expect(screen.getByText('Team invite from John Smith—Doe team (Campbell Cave Teams)')).toBeTruthy();
  });

  it('labels a captaincy offer "<name> wants you to be captain of <team>"', () => {
    teamsFixture = [{ id: 'team-1', name: 'Doe team' }];
    invitesFixture = {
      incoming: [invite({ scope: 'team', kind: 'captaincy', teamId: 'team-1', seriesId: 'monday-campbell-cave-teams', sessionIds: [] })],
      outgoing: [],
      resolved: [],
      loading: false,
    };
    render(<InvitesScreen />);
    expect(screen.getByText('John Smith wants you to be captain of Doe team')).toBeTruthy();
  });

  it('lists recently resolved invites read-only', () => {
    invitesFixture = {
      incoming: [],
      outgoing: [],
      resolved: [invite({ id: 'resolved-1', status: 'accepted' })],
      loading: false,
    };
    render(<InvitesScreen />);
    expect(screen.getByText(/accepted/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Accept' })).toBeNull();
  });

  describe('for someone in several clubs (plan §21 B14.6)', () => {
    const twoClubs = [
      { id: 'orewa', name: 'Orewa Bridge Club', shortName: 'Orewa' },
      { id: 'testclub', name: 'TestClub', shortName: 'Test' },
    ];

    it('a one-club person sees no club badge and nothing is read from another club', () => {
      myClubsFixture = [twoClubs[0]!];
      invitesFixture = { incoming: [invite({})], outgoing: [], resolved: [], loading: false };
      const { container } = render(<InvitesScreen />);
      expect(container.querySelector('.club-badge')).toBeNull();
      expect(lookedUpClubs).toEqual([]);
    });

    it('lists another club’s invite with that club’s badge, names and dates', async () => {
      myClubsFixture = twoClubs;
      clubOfInvite = { 'invite-t': 'testclub' };
      invitesFixture = {
        incoming: [invite({}), invite({ id: 'invite-t', fromMemberId: 'member-t' })],
        outgoing: [],
        resolved: [],
        loading: false,
      };
      const { container } = render(<InvitesScreen />);

      // The other club's row is described from that club's own directory and programme.
      expect(await screen.findByText('Tessa Test invited you')).toBeTruthy();
      expect(screen.getByText('John Smith invited you')).toBeTruthy();
      expect(screen.getByText(/3 Mar/)).toBeTruthy();
      expect([...container.querySelectorAll('.club-badge')].map((b) => b.textContent)).toEqual(['at Orewa', 'at Test']);
      expect(lookedUpClubs).toEqual(['testclub']);
    });

    it('sends accept, decline and withdraw to the invite’s own club', async () => {
      myClubsFixture = twoClubs;
      clubOfInvite = { 'invite-t': 'testclub', 'invite-out': 'testclub' };
      respondToInviteMock.mockResolvedValue({ invite: invite({}), entries: [] });
      cancelInviteMock.mockResolvedValue({ invite: invite({}) });
      invitesFixture = {
        incoming: [invite({ id: 'invite-t', fromMemberId: 'member-t' })],
        outgoing: [invite({ id: 'invite-out', fromMemberId: 'member-a', toMemberId: 'member-t' })],
        resolved: [],
        loading: false,
      };
      const user = userEvent.setup();
      render(<InvitesScreen />);

      await user.click(screen.getByRole('button', { name: 'Accept' }));
      expect(respondToInviteMock).toHaveBeenLastCalledWith({ inviteId: 'invite-t', accept: true, clubId: 'testclub' });
      await user.click(screen.getByRole('button', { name: 'Decline' }));
      expect(respondToInviteMock).toHaveBeenLastCalledWith({ inviteId: 'invite-t', accept: false, clubId: 'testclub' });
      await user.click(screen.getByRole('button', { name: 'Withdraw' }));
      expect(cancelInviteMock).toHaveBeenLastCalledWith({ inviteId: 'invite-out', clubId: 'testclub' });
    });
  });
});
