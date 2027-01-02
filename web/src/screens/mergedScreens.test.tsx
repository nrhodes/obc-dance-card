/**
 * My card and Calendar for a person in more than one club (plan §21 B14.6):
 * the clubs they have chosen to show are merged, each item says which club
 * it is at, a double booking is flagged, and a hidden club is left out.
 * (The one-club behaviour is `HomeScreen.test.tsx` / `CalendarScreen.test.tsx`,
 * which this change left untouched.)
 */
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Entry, Member, Series, Session, WeekdayProgramme } from '@obc/shared';
import type { ProgrammeContextValue } from '../programme/ProgrammeContext';
import { ClubsContext, type ClubsState } from '../club/ClubContext';
import { OtherClubsContext, type ClubCardData } from '../club/merged/OtherClubsContext';
import { ClubSessionRedirect } from '../club/ClubSessionRedirect';
import { HomeScreen } from './HomeScreen';
import { CalendarScreen } from './CalendarScreen';

const MON = '2099-01-12';
const SESSION_ID = `monday-pairs-${MON}`;

let currentEntries: Entry[] = [];
let actingAs: string | undefined;

vi.mock('../programme/useProgramme', () => ({ useProgramme: () => programme('Orewa Pairs') }));
vi.mock('../auth/useAuth', () => ({ useAuth: () => ({ member: { id: 'me', firstName: 'Jane', cohort: 'club' } as Member }) }));
vi.mock('../admin/useEffectiveMember', () => ({
  useEffectiveMember: () => ({
    effectiveMemberId: actingAs ?? 'me',
    onBehalfOfMemberId: actingAs,
    actingAsName: actingAs ? 'Other Member' : null,
  }),
}));
vi.mock('../firebase', () => ({ db: {} }));
vi.mock('../invites/useInvites', () => ({
  useInvites: () => ({
    incoming: [],
    outgoing: [],
    resolved: [],
    all: { incoming: [], outgoing: [], resolved: [] },
    loading: false,
    error: null,
  }),
}));
const setBulkSoloStatusMock = vi.fn();
vi.mock('../api', () => ({ setBulkSoloStatus: (...args: unknown[]) => setBulkSoloStatusMock(...args) }));
vi.mock('@obc/shared', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  todayNZ: () => '2099-01-01',
}));
vi.mock('firebase/firestore', () => ({
  collection: (_db: unknown, path: string) => ({ path }),
  query: (base: { path: string }) => base,
  where: () => ({}),
  orderBy: () => ({}),
  documentId: () => ({}),
  onSnapshot: (q: { path: string }, onNext: (snap: { docs: Array<{ data: () => unknown }> }) => void) => {
    onNext({ docs: (q.path.endsWith('/entries') ? currentEntries : []).map((d) => ({ data: () => d })) });
    return () => {};
  },
}));

function entry(overrides: Partial<Entry> = {}): Entry {
  return {
    id: 'e1',
    sessionId: SESSION_ID,
    date: MON,
    weekday: 'monday',
    seriesId: 'monday-pairs',
    memberId: 'me',
    cohort: 'club',
    status: 'confirmed',
    partner: { kind: 'member', memberId: 'p', displayName: 'Pat Partner' },
    pairingId: null,
    teamId: null,
    teamSessionOnly: false,
    substitute: null,
    partnerSubstitute: null,
    isSubstituteFor: null,
    createdBy: 'me',
    createdAt: '',
    updatedAt: '',
    ...overrides,
  };
}

function programmeParts(title: string) {
  const weekdays: Array<WeekdayProgramme & { year: number }> = [
    { id: 'monday', weekday: 'monday', label: 'Monday', startTime: '13:00', seatedByTime: '12:45', createdAt: '', updatedAt: '', year: 2099 },
  ];
  const series: Array<Series & { year: number }> = [
    {
      id: 'monday-pairs',
      weekday: 'monday',
      name: title,
      scoring: 'Scr',
      format: 'Pairs',
      bestOf: null,
      allowSubstitute: true,
      order: 0,
      sessionIds: [SESSION_ID],
      teamMin: 4,
      teamMax: 6,
      createdAt: '',
      updatedAt: '',
      year: 2099,
    },
  ];
  const sessions: Array<Session & { year: number }> = [
    {
      id: SESSION_ID,
      date: MON,
      weekday: 'monday',
      seriesId: 'monday-pairs',
      kind: 'series',
      title,
      partnerRequired: true,
      seriesName: title,
      createdAt: '',
      updatedAt: '',
      year: 2099,
    },
  ];
  return { weekdays, series, sessions, years: [2099] };
}

function programme(title: string): ProgrammeContextValue {
  return { ...programmeParts(title), loading: false, error: null, byYear: [], year: 2099, programme: null };
}

/** The other club: the same programme shape (so every id collides), under its own titles. */
function testClubData(entries: Entry[]): ClubCardData {
  return { clubId: 'testclub', ...programmeParts('Test Pairs'), entries, teams: [], loading: false, error: null };
}

const setShownClubs = vi.fn();
const selectClub = vi.fn();

function clubsState(overrides: Partial<ClubsState> = {}): ClubsState {
  return {
    clubs: [
      { id: 'orewa', name: 'Orewa Bridge Club', shortName: 'Orewa' },
      { id: 'testclub', name: 'TestClub', shortName: 'Test', colour: '#aa3300' },
    ],
    currentClubId: 'orewa',
    selectClub,
    shownClubIds: ['orewa', 'testclub'],
    setShownClubs,
    ...overrides,
  };
}

function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>;
}

function renderAt(path: string, opts: { clubs?: ClubsState; other?: ClubCardData | null } = {}) {
  const others = new Map<string, ClubCardData>();
  if (opts.other !== null) others.set('testclub', opts.other ?? testClubData([]));
  return render(
    <ClubsContext.Provider value={opts.clubs ?? clubsState()}>
      <OtherClubsContext.Provider value={others}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/" element={<HomeScreen />} />
            <Route path="/calendar" element={<CalendarScreen />} />
            <Route path="/c/:clubId/session/:year/:sessionId" element={<ClubSessionRedirect />} />
            <Route path="*" element={<Where />} />
          </Routes>
        </MemoryRouter>
      </OtherClubsContext.Provider>
    </ClubsContext.Provider>,
  );
}

beforeEach(() => {
  currentEntries = [];
  actingAs = undefined;
  setShownClubs.mockReset();
  setBulkSoloStatusMock.mockReset();
  setBulkSoloStatusMock.mockResolvedValue({ updated: 1, skipped: [] });
  selectClub.mockReset();
});

describe('My card across clubs', () => {
  it('merges both clubs, says which club each series is at, and links the other club’s session through /c/', () => {
    currentEntries = [entry({ id: 'orewa-entry' })];
    renderAt('/', {
      other: testClubData([
        entry({ id: 'test-entry', date: '2099-01-19', sessionId: 'monday-pairs-2099-01-19', partner: { kind: 'member', memberId: 'q', displayName: 'Quinn' } }),
      ]),
    });

    const orewaTitle = screen.getByText('Orewa Pairs').closest('p')!;
    expect(within(orewaTitle).getByText('Orewa')).toBeTruthy();
    const testTitle = screen.getByText('Test Pairs').closest('p')!;
    expect(within(testTitle).getByText('Test')).toBeTruthy();

    expect(screen.getByRole('link', { name: /with Pat Partner/ }).getAttribute('href')).toBe(`/session/2099/${SESSION_ID}`);
    expect(screen.getByRole('link', { name: /with Quinn/ }).getAttribute('href')).toBe(
      '/c/testclub/session/2099/monday-pairs-2099-01-19',
    );
    expect(screen.queryByText('Clash')).toBeNull();
  });

  it('flags a double booking on both sessions and says so', () => {
    currentEntries = [entry({ id: 'orewa-entry' })];
    renderAt('/', { other: testClubData([entry({ id: 'test-entry' })]) });
    expect(screen.getAllByText('Clash')).toHaveLength(2);
    expect(screen.getByRole('status').textContent).toMatch(/booked at two clubs at the same time/);
  });

  it('shows “Clubs shown: All” as one line, and changes it through a dialog', async () => {
    renderAt('/');
    const user = userEvent.setup();
    expect(screen.queryByRole('checkbox')).toBeNull(); // nothing to tick on the page itself
    await user.click(screen.getByRole('button', { name: 'Clubs shown: All. Change' }));

    const dialog = screen.getByRole('dialog', { name: 'Clubs shown' });
    const orewa = within(dialog).getByRole('checkbox', { name: 'Orewa Bridge Club' }) as HTMLInputElement;
    const test = within(dialog).getByRole('checkbox', { name: 'TestClub' }) as HTMLInputElement;
    expect([orewa.checked, test.checked]).toEqual([true, true]);

    await user.click(test);
    // Orewa is now the only one ticked, so it cannot be unticked: none is not allowed.
    expect(orewa.disabled).toBe(true);
    expect(setShownClubs).not.toHaveBeenCalled(); // nothing is saved until Save
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(setShownClubs).toHaveBeenCalledWith(['orewa']);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('cancelling the dialog changes nothing', async () => {
    renderAt('/');
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /^Clubs shown/ }));
    await user.click(within(screen.getByRole('dialog')).getByRole('checkbox', { name: 'TestClub' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    expect(setShownClubs).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('leaves a hidden club out entirely, drops the badges, and names the club still shown', async () => {
    currentEntries = [entry({ id: 'orewa-entry' })];
    renderAt('/', { clubs: clubsState({ shownClubIds: ['orewa'] }), other: null });
    expect(screen.getByText('Orewa Pairs')).toBeTruthy();
    expect(screen.queryByText('Test Pairs')).toBeNull();
    expect(document.querySelector('.club-badge')).toBeNull();

    await userEvent.setup().click(screen.getByRole('button', { name: 'Clubs shown: Orewa. Change' }));
    const dialog = screen.getByRole('dialog');
    expect((within(dialog).getByRole('checkbox', { name: 'Orewa Bridge Club' }) as HTMLInputElement).disabled).toBe(true);
    expect((within(dialog).getByRole('checkbox', { name: 'TestClub' }) as HTMLInputElement).checked).toBe(false);
  });

  it('shows only the other club when the current one is hidden, still badged', () => {
    currentEntries = [entry({ id: 'orewa-entry' })];
    renderAt('/', {
      clubs: clubsState({ shownClubIds: ['testclub'] }),
      other: testClubData([entry({ id: 'test-entry' })]),
    });
    expect(screen.queryByText('Orewa Pairs')).toBeNull();
    expect(within(screen.getByText('Test Pairs').closest('p')!).getByText('Test')).toBeTruthy();
    expect(screen.queryByText('Clash')).toBeNull();
  });

  it('shows the current club alone, with no filter, while acting on behalf of a member', () => {
    actingAs = 'someone-else';
    currentEntries = [entry({ id: 'their-entry', memberId: 'someone-else' })];
    renderAt('/', { other: testClubData([entry({ id: 'test-entry' })]) });
    expect(screen.getByText('Orewa Pairs')).toBeTruthy();
    expect(screen.queryByText('Test Pairs')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Clubs shown/ })).toBeNull();
    expect(document.querySelector('.club-badge')).toBeNull();
  });

  it('waits for a shown club’s data rather than showing half a card', () => {
    currentEntries = [entry({ id: 'orewa-entry' })];
    renderAt('/', { other: null }); // TestClub is shown but has not reported yet
    expect(screen.getByText('Loading…')).toBeTruthy();
    expect(screen.queryByText('Orewa Pairs')).toBeNull();
  });
});

describe('Calendar across clubs', () => {
  it('lists both clubs’ sessions on the day, each with its club and its own status', () => {
    currentEntries = [entry({ id: 'orewa-entry' })];
    renderAt('/calendar');
    const orewa = screen.getByRole('link', { name: 'Orewa Pairs' }).closest('li')!;
    expect(within(orewa).getByText('Orewa')).toBeTruthy();
    expect(orewa.textContent).toMatch(/Booked/);
    const test = screen.getByRole('link', { name: 'Test Pairs' }).closest('li')!;
    expect(within(test).getByText('Test')).toBeTruthy();
    expect(test.textContent).toMatch(/Open/);
    expect(screen.getByRole('link', { name: 'Test Pairs' }).getAttribute('href')).toBe(`/c/testclub/session/2099/${SESSION_ID}`);
    expect(screen.queryByText('Clash')).toBeNull();
  });

  it('flags a double booking in the list, in a warning, and on the month cell', async () => {
    currentEntries = [entry({ id: 'orewa-entry' })];
    renderAt('/calendar', { other: testClubData([entry({ id: 'test-entry' })]) });
    expect(screen.getAllByText('Clash')).toHaveLength(2);
    expect(screen.getByText(/You are booked at two clubs at the same time on/)).toBeTruthy();

    const user = userEvent.setup();
    await user.click(screen.getByRole('tab', { name: 'Month' }));
    const cell = screen.getByRole('button', { name: /12 Jan.*booked at two clubs at once/ });
    expect(cell.className).toContain('month-cell-clash');
  });
});

describe('“Set availability…” across clubs', () => {
  async function openDialog() {
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Set availability…' }));
    return { user, dialog: screen.getByRole('dialog', { name: 'Set availability' }) };
  }

  it('asks which club, starting on the current one, and leaves clubId out for it', async () => {
    renderAt('/calendar');
    const { user, dialog } = await openDialog();
    const club = within(dialog).getByLabelText('Club') as HTMLSelectElement;
    expect(club.value).toBe('orewa');
    expect([...club.options].map((o) => o.textContent)).toEqual(['Orewa Bridge Club', 'TestClub']);

    await user.click(within(dialog).getByRole('checkbox', { name: 'Monday' }));
    await user.click(within(dialog).getByRole('button', { name: 'Confirm' }));
    expect(setBulkSoloStatusMock).toHaveBeenCalledTimes(1);
    expect(setBulkSoloStatusMock.mock.calls[0]![0]).not.toHaveProperty('clubId');
    expect(await screen.findByText(/Marked 1 session at Orewa Bridge Club as available\./)).toBeTruthy();
  });

  it('sets it at the other club when that is chosen, previewing that club’s sessions', async () => {
    // Booked at TestClub on the Monday, so the preview there skips it; Orewa's would not.
    renderAt('/calendar', { other: testClubData([entry({ id: 'test-entry' })]) });
    const { user, dialog } = await openDialog();
    await user.click(within(dialog).getByRole('checkbox', { name: 'Monday' }));
    expect(within(dialog).getByRole('status').textContent).toMatch(/about 1 session as available\.$/);

    await user.selectOptions(within(dialog).getByLabelText('Club'), 'testclub');
    expect(within(dialog).getByRole('status').textContent).toMatch(/1 booked session will not be changed/);

    await user.click(within(dialog).getByRole('button', { name: 'Confirm' }));
    expect(setBulkSoloStatusMock.mock.calls[0]![0]).toMatchObject({ clubId: 'testclub', status: 'available' });
    expect(await screen.findByText(/at TestClub as available/)).toBeTruthy();
  });

  it('with one of several clubs shown, names it in the title, offers no choice, and acts on it even when it is not the current club', async () => {
    renderAt('/calendar', { clubs: clubsState({ shownClubIds: ['testclub'] }) });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Set availability…' }));
    const dialog = screen.getByRole('dialog', { name: 'Set availability for Test' });
    expect(within(dialog).queryByLabelText('Club')).toBeNull();
    await user.click(within(dialog).getByRole('checkbox', { name: 'Monday' }));
    await user.click(within(dialog).getByRole('button', { name: 'Confirm' }));
    expect(setBulkSoloStatusMock.mock.calls[0]![0]).toMatchObject({ clubId: 'testclub' });
  });

  it('does not name a club for a one-club member', async () => {
    renderAt('/calendar', {
      clubs: clubsState({ clubs: [{ id: 'orewa', name: 'Orewa Bridge Club', shortName: 'Orewa' }], shownClubIds: ['orewa'] }),
      other: null,
    });
    const { dialog } = await openDialog();
    expect(within(dialog).queryByLabelText('Club')).toBeNull();
    expect(dialog.textContent).not.toMatch(/for Orewa/);
  });

  it('has no spaces around the em dash in the status options', async () => {
    renderAt('/calendar');
    const { dialog } = await openDialog();
    expect(dialog.textContent).toContain('Available—Show me as free on the noticeboard—anyone can invite me.');
    expect(dialog.textContent).not.toMatch(/ —|— /);
  });
});

describe('hovering a day in the Month view', () => {
  it('says who with and at which club when several clubs are in view', async () => {
    currentEntries = [entry({ id: 'orewa-entry' })];
    renderAt('/calendar', {
      other: testClubData([entry({ id: 'test-entry', status: 'looking_for_partner', partner: null })]),
    });
    await userEvent.setup().click(screen.getByRole('tab', { name: 'Month' }));
    const cell = screen.getByRole('button', { name: /12 Jan/ });
    expect(cell.getAttribute('title')).toMatch(/Booked.*—Orewa: with Pat Partner; Test: Looking for a partner$/);
    expect(cell.getAttribute('aria-label')).toBe(cell.getAttribute('title'));
  });

  it('says who with, and names no club, for a one-club member', async () => {
    currentEntries = [entry({ id: 'orewa-entry' })];
    renderAt('/calendar', {
      clubs: clubsState({ clubs: [{ id: 'orewa', name: 'Orewa Bridge Club', shortName: 'Orewa' }], shownClubIds: ['orewa'] }),
      other: null,
    });
    await userEvent.setup().click(screen.getByRole('tab', { name: 'Month' }));
    const title = screen.getByRole('button', { name: /12 Jan/ }).getAttribute('title')!;
    expect(title).toMatch(/Booked.*—with Pat Partner$/);
    expect(title).not.toMatch(/Orewa:/);
  });
});

describe('/c/:clubId/session/…', () => {
  it('switches to the club first when it is not the current one', () => {
    renderAt('/c/testclub/session/2099/abc');
    expect(selectClub).toHaveBeenCalledWith('testclub');
    expect(screen.queryByTestId('where')).toBeNull();
  });

  it('goes straight to the session once that club is current', () => {
    renderAt('/c/testclub/session/2099/abc', { clubs: clubsState({ currentClubId: 'testclub' }) });
    expect(selectClub).not.toHaveBeenCalled();
    expect(screen.getByTestId('where').textContent).toBe('/session/2099/abc');
  });

  it('sends a club the person does not belong to home', () => {
    currentEntries = [];
    renderAt('/c/elsewhere/session/2099/abc');
    expect(selectClub).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: 'Hello, Jane' })).toBeTruthy();
  });
});
