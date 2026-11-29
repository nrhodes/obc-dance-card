/**
 * AppShell: admin nav rows and the acting-as banner (plan Phase 6b task
 * deliverable 7: "Admin section in AppShell... The acting-as banner sits
 * above the main content").
 */
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import type { Member } from '@obc/shared';
import { AppShell } from './AppShell';
import { ClubsContext, type ClubsState } from '../club/ClubContext';

let memberFixture: Member | null = null;
let actingAsFixture: { memberId: string; name: string } | null = null;
let toastFixture: string | null = null;
let needsRefreshFixture = false;
let invitesEverywhere: unknown[] = [];
const stopActingAsMock = vi.fn();
const signOutMock = vi.fn();
const dismissToastMock = vi.fn();
const reloadMock = vi.fn();

vi.mock('../auth/useAuth', () => ({
  useAuth: () => ({ member: memberFixture, signOut: signOutMock }),
}));

vi.mock('../invites/useInvites', () => ({
  useInvites: () => ({ incoming: [], all: { incoming: invitesEverywhere, outgoing: [], resolved: [] } }),
}));

vi.mock('../notifications/useNotifications', () => ({
  useNotifications: () => ({ unreadCount: 0 }),
}));

vi.mock('../admin/useActingAs', () => ({
  useActingAs: () => ({
    actingAs: actingAsFixture,
    startActingAs: vi.fn(),
    stopActingAs: stopActingAsMock,
  }),
}));

vi.mock('../push/usePushForeground', () => ({
  usePushForeground: () => ({ toast: toastFixture, dismissToast: dismissToastMock }),
}));

vi.mock('../pwa/usePwaUpdate', () => ({
  usePwaUpdate: () => ({ needsRefresh: needsRefreshFixture, reload: reloadMock }),
}));

let platformAdminFixture = false;
vi.mock('../platform/usePlatformAdmin', () => ({
  usePlatformAdmin: () => ({ isPlatformAdmin: platformAdminFixture, loading: false }),
}));

vi.mock('../session/useIdleSignOut', () => ({
  useIdleSignOut: () => undefined,
}));

function member(overrides: Partial<Member> = {}): Member {
  return {
    id: 'member-a',
    firstName: 'Jane',
    lastName: 'Doe',
    phone: '',
    grade: 'Open',
    role: 'member',
    cohort: 'club',
    active: true,
    createdAt: '',
    updatedAt: '',
    ...overrides,
  };
}

function renderShell() {
  return render(
    <MemoryRouter initialEntries={['/']}>
      <Routes>
        <Route path="/" element={<AppShell />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('AppShell', () => {
  it('shows the admin nav section only for an admin', () => {
    memberFixture = member({ role: 'member' });
    actingAsFixture = null;
    renderShell();
    expect(screen.queryByRole('button', { name: /Admin/ })).toBeNull();

    memberFixture = member({ role: 'admin' });
    renderShell();
    const adminButton = screen.getByRole('button', { name: /Admin/ });
    expect(adminButton.getAttribute('aria-expanded')).toBe('false');
    // The five admin destinations are behind the disclosure, not in the flat
    // nav — distinct from the always-visible member-facing "Members" link
    // (`/members`), so assert on the admin-only href rather than the link's
    // visible name (both links happen to be named "Members").
    expect(document.querySelector('a[href="/admin/members"]')).toBeNull();
    fireEvent.click(adminButton);
    expect(adminButton.getAttribute('aria-expanded')).toBe('true');
    expect(document.querySelector('a[href="/admin/members"]')).not.toBeNull();
    for (const name of ['Programme', 'Broadcast', 'Audit log', 'Integrity']) {
      expect(screen.getAllByRole('link', { name }).length).toBeGreaterThan(0);
    }
  });

  it('shows the acting-as banner with a Stop button when acting on behalf of a member', async () => {
    memberFixture = member({ role: 'admin' });
    actingAsFixture = { memberId: 'member-b', name: 'John Smith' };
    const user = userEvent.setup();
    renderShell();

    expect(screen.getByText(/Acting on behalf of/)).toBeTruthy();
    expect(screen.getByText('John Smith')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Stop' }));
    expect(stopActingAsMock).toHaveBeenCalled();
  });

  it('shows no banner when not acting on behalf of anyone', () => {
    memberFixture = member({ role: 'admin' });
    actingAsFixture = null;
    renderShell();
    expect(screen.queryByText(/Acting on behalf of/)).toBeNull();
  });

  it('signs out from the nav\'s "More" disclosure (task deliverable C: sign-out stays one tap away)', async () => {
    // The old header "Not you? Sign out" link is gone (2026-09-06 UI review:
    // removed the duplicate sign-out control) — Sign out now lives in the
    // "More" disclosure alongside Profile/Help, mirroring the Admin
    // disclosure below.
    memberFixture = member();
    actingAsFixture = null;
    const user = userEvent.setup();
    renderShell();
    expect(screen.queryByRole('button', { name: /not you\? sign out/i })).toBeNull();
    const moreButton = screen.getByRole('button', { name: /More/ });
    expect(moreButton.getAttribute('aria-expanded')).toBe('false');
    await user.click(moreButton);
    expect(moreButton.getAttribute('aria-expanded')).toBe('true');
    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(signOutMock).toHaveBeenCalled();
  });

  it('has a Help link behind the nav\'s "More" disclosure', async () => {
    memberFixture = member();
    const user = userEvent.setup();
    renderShell();
    expect(screen.queryByRole('link', { name: 'Help' })).toBeNull();
    await user.click(screen.getByRole('button', { name: /More/ }));
    expect(screen.getByRole('link', { name: 'Help' })).toBeTruthy();
  });

  it('closes the "More" disclosure on Escape', async () => {
    memberFixture = member();
    const user = userEvent.setup();
    renderShell();
    const moreButton = screen.getByRole('button', { name: /More/ });
    await user.click(moreButton);
    expect(screen.getByRole('link', { name: 'Profile' })).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('link', { name: 'Profile' })).toBeNull();
  });

  it('shows a dismissible foreground push toast from anywhere in the app (task deliverable F)', async () => {
    memberFixture = member();
    toastFixture = 'Your partner accepted';
    const user = userEvent.setup();
    renderShell();
    const statuses = screen.getAllByRole('status');
    expect(statuses.some((el) => /Your partner accepted/.test(el.textContent ?? ''))).toBe(true);
    await user.click(screen.getByRole('button', { name: /dismiss/i }));
    expect(dismissToastMock).toHaveBeenCalled();
    toastFixture = null;
  });

  it('shows a PWA update prompt when a new version is waiting (task deliverable D)', async () => {
    memberFixture = member();
    needsRefreshFixture = true;
    const user = userEvent.setup();
    renderShell();
    expect(screen.getByText(/new version is ready/i)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /reload/i }));
    expect(reloadMock).toHaveBeenCalled();
    needsRefreshFixture = false;
  });

  it('names the product, not a club, until the club is known, and offers no switcher', () => {
    memberFixture = member();
    renderShell();
    expect(screen.getByText('Bridge Programme')).toBeTruthy();
    expect(screen.queryByRole('combobox', { name: 'Club' })).toBeNull();
  });

  it('offers a club switcher to a member of several clubs and shows the current club’s name', async () => {
    memberFixture = member();
    const selectClub = vi.fn();
    const clubs: ClubsState = {
      clubs: [
        { id: 'orewa', name: 'Orewa Bridge Club', shortName: 'Orewa' },
        { id: 'testclub', name: 'TestClub', shortName: 'Test' },
      ],
      currentClubId: 'testclub',
      selectClub,
      shownClubIds: ['orewa', 'testclub'],
      setShownClubs: vi.fn(),
    };
    const user = userEvent.setup();
    render(
      <ClubsContext.Provider value={clubs}>
        <MemoryRouter initialEntries={['/']}>
          <Routes>
            <Route path="/" element={<AppShell />} />
          </Routes>
        </MemoryRouter>
      </ClubsContext.Provider>,
    );

    expect(document.querySelector('.app-header .title')?.textContent).toBe('TestClub');
    const switcher = screen.getByRole('combobox', { name: 'Club' }) as HTMLSelectElement;
    expect(switcher.value).toBe('testclub');
    await user.selectOptions(switcher, 'orewa');
    expect(selectClub).toHaveBeenCalledWith('orewa');
  });

  it('counts pending invites from every club on the Invites link, not only the current club’s', () => {
    memberFixture = member({});
    invitesEverywhere = [{ clubId: 'orewa' }, { clubId: 'testclub' }];
    try {
      renderShell();
      expect(screen.getByRole('link', { name: /Invites/ }).textContent).toContain('2');
    } finally {
      invitesEverywhere = [];
    }
  });

  it('offers the Platform area under "More" only to a platform administrator', async () => {
    memberFixture = member({ role: 'admin' });
    const user = userEvent.setup();

    platformAdminFixture = false;
    const first = renderShell();
    await user.click(screen.getByRole('button', { name: /More/ }));
    expect(document.querySelector('a[href="/platform"]')).toBeNull();
    first.unmount();

    platformAdminFixture = true;
    renderShell();
    await user.click(screen.getByRole('button', { name: /More/ }));
    expect(document.querySelector('a[href="/platform"]')).not.toBeNull();
    platformAdminFixture = false;
  });
});
