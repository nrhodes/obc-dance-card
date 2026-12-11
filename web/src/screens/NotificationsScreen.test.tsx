import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type * as ReactRouterDom from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import type { Notification } from '@obc/shared';
import { NotificationsScreen } from './NotificationsScreen';

const markNotificationsReadMock = vi.fn();
const navigateMock = vi.fn();
const selectClubMock = vi.fn();
let clubsFixture = { clubs: [{ id: 'c1' }, { id: 'c2' }], currentClubId: 'c1' };
vi.mock('../club/useClub', () => ({
  useClubs: () => ({ ...clubsFixture, selectClub: selectClubMock }),
}));

vi.mock('../notifications/markRead', () => ({
  markNotificationsRead: (...args: unknown[]) => markNotificationsReadMock(...args),
}));

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof ReactRouterDom>('react-router-dom');
  return { ...actual, useNavigate: () => navigateMock };
});

let notificationsFixture: { notifications: Notification[]; unreadCount: number; loading: boolean } = {
  notifications: [],
  unreadCount: 0,
  loading: false,
};

vi.mock('../notifications/useNotifications', () => ({
  useNotifications: () => notificationsFixture,
}));

function notification(overrides: Partial<Notification>): Notification {
  return {
    id: 'n1',
    memberId: 'member-a',
    type: 'invite_received',
    title: 'You have a new partner invite',
    body: 'John Smith would like to play with you.',
    data: {},
    channelsSent: [],
    read: false,
    createdAt: '2027-01-01T00:00:00.000Z',
    updatedAt: '2027-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function renderScreen() {
  return render(
    <MemoryRouter>
      <NotificationsScreen />
    </MemoryRouter>,
  );
}

describe('NotificationsScreen', () => {
  it('shows an empty state', () => {
    notificationsFixture = { notifications: [], unreadCount: 0, loading: false };
    renderScreen();
    expect(screen.getByText('Nothing here yet.')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Mark all read' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('styles unread notifications distinctly', () => {
    notificationsFixture = {
      notifications: [
        notification({ id: 'n-unread', title: 'Unread one', read: false }),
        notification({ id: 'n-read', title: 'Read one', read: true }),
      ],
      unreadCount: 1,
      loading: false,
    };
    renderScreen();
    const unreadButton = screen.getByText('Unread one').closest('button')!;
    const readButton = screen.getByText('Read one').closest('button')!;
    expect(unreadButton.className).toContain('notification-item-unread');
    expect(readButton.className).not.toContain('notification-item-unread');
  });

  it('marks a notification read and follows its session deep link', async () => {
    markNotificationsReadMock.mockResolvedValueOnce({ ok: true });
    notificationsFixture = {
      notifications: [notification({ id: 'n1', data: { sessionId: 's1', year: '2027' } })],
      unreadCount: 1,
      loading: false,
    };
    const user = userEvent.setup();
    renderScreen();

    await user.click(screen.getByText('You have a new partner invite'));
    expect(markNotificationsReadMock).toHaveBeenCalledWith(['n1']);
    expect(navigateMock).toHaveBeenCalledWith('/session/2027/s1');
  });

  it('follows an invite deep link to /invites', async () => {
    markNotificationsReadMock.mockResolvedValueOnce({ ok: true });
    notificationsFixture = {
      notifications: [notification({ id: 'n2', data: { inviteId: 'invite-1' } })],
      unreadCount: 1,
      loading: false,
    };
    const user = userEvent.setup();
    renderScreen();

    await user.click(screen.getByText('You have a new partner invite'));
    expect(navigateMock).toHaveBeenCalledWith('/invites');
  });

  // Plan §21 B15.1: a notice about someone invited to join leads to where it is dealt with.
  it.each([
    ['member_invitation_waiting', '/admin/members?tab=waiting'],
    ['member_reactivation_requested', '/admin/members'],
    ['member_invitation_joined', '/members'],
    ['member_invitation_closed', '/members'],
  ] as const)('follows a %s notification to %s', async (type, target) => {
    markNotificationsReadMock.mockResolvedValueOnce({ ok: true });
    notificationsFixture = {
      notifications: [notification({ id: 'n3', type, title: 'About an invitation', data: { clubId: 'c1', invitationId: 'inv1' } })],
      unreadCount: 1,
      loading: false,
    };
    const user = userEvent.setup();
    renderScreen();

    await user.click(screen.getByText('About an invitation'));
    expect(navigateMock).toHaveBeenCalledWith(target);
  });

  it('switches to the notification’s club before opening its page, when another club is in view', async () => {
    markNotificationsReadMock.mockResolvedValue({ ok: true });
    const waiting = (clubId: string) => ({
      notifications: [
        notification({ id: 'n4', type: 'member_invitation_waiting', title: 'Someone is waiting', data: { clubId, invitationId: 'inv1' } }),
      ],
      unreadCount: 1,
      loading: false,
    });
    const user = userEvent.setup();

    selectClubMock.mockClear();
    clubsFixture = { clubs: [{ id: 'c1' }, { id: 'c2' }], currentClubId: 'c1' };
    notificationsFixture = waiting('c2');
    const first = renderScreen();
    await user.click(screen.getByText('Someone is waiting'));
    expect(selectClubMock).toHaveBeenCalledWith('c2');
    expect(navigateMock).toHaveBeenLastCalledWith('/admin/members?tab=waiting');
    first.unmount();

    // Already there, or a club the person is no longer in: nothing to switch to.
    selectClubMock.mockClear();
    notificationsFixture = waiting('c1');
    const second = renderScreen();
    await user.click(screen.getByText('Someone is waiting'));
    second.unmount();
    notificationsFixture = waiting('gone');
    renderScreen();
    await user.click(screen.getByText('Someone is waiting'));
    expect(selectClubMock).not.toHaveBeenCalled();
  });

  it('marks all unread as read', async () => {
    markNotificationsReadMock.mockResolvedValueOnce({ ok: true });
    notificationsFixture = {
      notifications: [notification({ id: 'n1', read: false }), notification({ id: 'n2', read: false })],
      unreadCount: 2,
      loading: false,
    };
    const user = userEvent.setup();
    renderScreen();

    await user.click(screen.getByRole('button', { name: 'Mark all read' }));
    expect(markNotificationsReadMock).toHaveBeenCalledWith(['n1', 'n2']);
  });
});
