/**
 * `/c/:clubId` (plan §21 B14.9): a club's own sign-in page. Signed out it is
 * the sign-in page for that club, at that address; signed in it asks for
 * that club and goes home.
 */
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ClubFrontDoorRoute } from './ClubFrontDoorRoute';
import { ClubsContext } from './ClubContext';

let status: 'signedOut' | 'signedIn' = 'signedOut';
vi.mock('../auth/useAuth', () => ({
  useAuth: () => ({ status, problem: null, member: null, user: null }),
}));

const clubFrontDoorMock = vi.fn();
vi.mock('../api', () => ({
  clubFrontDoor: (...args: unknown[]) => clubFrontDoorMock(...args),
  requestLoginCode: vi.fn(),
  verifyLoginCode: vi.fn(),
}));
vi.mock('../firebase', () => ({ auth: {}, toAppError: (err: unknown) => err }));
vi.mock('firebase/auth', () => ({ signInWithCustomToken: vi.fn(), signInWithEmailAndPassword: vi.fn() }));

const selectClub = vi.fn();

function Where() {
  return <p>at {useLocation().pathname}</p>;
}

function renderAt(path: string) {
  return render(
    <ClubsContext.Provider
      value={{ clubs: [], currentClubId: 'orewa', selectClub, shownClubIds: [], setShownClubs: () => {} }}
    >
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/c/:clubId" element={<><ClubFrontDoorRoute /><Where /></>} />
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>
    </ClubsContext.Provider>,
  );
}

beforeEach(() => {
  status = 'signedOut';
  selectClub.mockReset();
  clubFrontDoorMock.mockReset();
  clubFrontDoorMock.mockResolvedValue({ club: { id: 'ecbbc', name: 'East Coast Bays Bridge Club', shortName: 'ECB' } });
  window.localStorage.clear();
});

describe('a club’s own sign-in page', () => {
  it('signed out: shows the sign-in form for that club and stays at its address', async () => {
    renderAt('/c/ecbbc');
    expect(await screen.findByRole('heading', { level: 1, name: 'East Coast Bays Bridge Club' })).toBeTruthy();
    expect(screen.getByLabelText('Email address')).toBeTruthy();
    expect(screen.getByText('at /c/ecbbc')).toBeTruthy();
    expect(clubFrontDoorMock).toHaveBeenCalledWith({ clubId: 'ecbbc', host: window.location.host });
    expect(selectClub).not.toHaveBeenCalled();
  });

  it('signed in: asks for that club and goes home', () => {
    status = 'signedIn';
    renderAt('/c/ecbbc');
    expect(selectClub).toHaveBeenCalledWith('ecbbc');
    expect(screen.getByText('at /')).toBeTruthy();
  });

  it('something that is not a club id goes to the general sign-in page', () => {
    renderAt('/c/Not%20A%20Club');
    expect(screen.getByText('at /signin')).toBeTruthy();
    expect(clubFrontDoorMock).not.toHaveBeenCalled();
  });
});
