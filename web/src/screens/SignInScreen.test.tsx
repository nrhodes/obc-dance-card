import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { SignInScreen } from './SignInScreen';

// `render`'s `wrapper` wants a component whose props are exactly
// `{ children: ReactNode }`. Under @types/react 19 + react-router-dom 6,
// `MemoryRouter`'s optional-children props type no longer satisfies that
// overload directly, so give it the one-liner it needs.
function RouterWrapper({ children }: { children: ReactNode }) {
  return <MemoryRouter>{children}</MemoryRouter>;
}

const requestLoginCodeMock = vi.fn();
const verifyLoginCodeMock = vi.fn();
const respondMock = vi.fn();
const signInWithCustomTokenMock = vi.fn();
const signInWithEmailAndPasswordMock = vi.fn();

// Which club the server says this address (or a link) belongs to; none by default.
const clubFrontDoorMock = vi.fn();

vi.mock('../api', () => ({
  clubFrontDoor: (...args: unknown[]) => clubFrontDoorMock(...args),
  requestLoginCode: (...args: unknown[]) => requestLoginCodeMock(...args),
  verifyLoginCode: (...args: unknown[]) => verifyLoginCodeMock(...args),
  respondToMemberInvitation: (...args: unknown[]) => respondMock(...args),
}));

vi.mock('../firebase', () => ({
  auth: {},
  toAppError: (err: unknown) => err,
}));

vi.mock('firebase/auth', () => ({
  signInWithCustomToken: (...args: unknown[]) => signInWithCustomTokenMock(...args),
  signInWithEmailAndPassword: (...args: unknown[]) => signInWithEmailAndPasswordMock(...args),
}));

beforeEach(() => {
  clubFrontDoorMock.mockReset();
  clubFrontDoorMock.mockResolvedValue({ club: null });
  window.localStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
  requestLoginCodeMock.mockReset();
  verifyLoginCodeMock.mockReset();
  respondMock.mockReset();
  signInWithCustomTokenMock.mockReset();
  signInWithEmailAndPasswordMock.mockReset();
});

describe('SignInScreen — email -> code step -> verify -> signed in', () => {
  it('disables "Email me a code" until the email looks valid', async () => {
    const user = userEvent.setup();
    render(<SignInScreen />, { wrapper: RouterWrapper });

    const sendCodeButton = screen.getByRole('button', { name: 'Email me a code' });
    expect(sendCodeButton).toHaveProperty('disabled', true);

    await user.type(screen.getByLabelText('Email address'), 'member@example.org');
    expect(sendCodeButton).toHaveProperty('disabled', false);
  });

  it('requests a code and shows the code step with no clickable "link" wording', async () => {
    requestLoginCodeMock.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<SignInScreen />, { wrapper: RouterWrapper });

    await user.type(screen.getByLabelText('Email address'), 'member@example.org');
    await user.click(screen.getByRole('button', { name: 'Email me a code' }));

    expect(
      await screen.findByText(/We've emailed a 6-digit code to member@example.org/),
    ).toBeTruthy();
    expect(requestLoginCodeMock).toHaveBeenCalledWith({ email: 'member@example.org' });
    // No auth email should ever tell someone to click a link.
    expect(document.body.textContent).not.toMatch(/click.*link/i);
  });

  it('Return in the email field asks for a code, as the button does', async () => {
    requestLoginCodeMock.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<SignInScreen />, { wrapper: RouterWrapper });
    await user.type(screen.getByLabelText('Email address'), 'member@example.org{Enter}');
    await screen.findByLabelText('6-digit code');
    expect(requestLoginCodeMock).toHaveBeenCalledWith({ email: 'member@example.org' });
  });

  it('puts the cursor in the code field, so the code can be typed straight away', async () => {
    requestLoginCodeMock.mockResolvedValue({ ok: true });
    verifyLoginCodeMock.mockResolvedValue({ token: 'custom-token-abc' });
    const user = userEvent.setup();
    render(<SignInScreen />, { wrapper: RouterWrapper });
    await user.type(screen.getByLabelText('Email address'), 'member@example.org{Enter}');
    const field = await screen.findByLabelText('6-digit code');
    expect(document.activeElement).toBe(field);
    // Typed without clicking anything, then Return.
    await user.keyboard('123456{Enter}');
    expect(verifyLoginCodeMock).toHaveBeenCalledWith({ email: 'member@example.org', code: '123456' });
  });

  it('Return does nothing until the address looks like one', async () => {
    const user = userEvent.setup();
    render(<SignInScreen />, { wrapper: RouterWrapper });
    await user.type(screen.getByLabelText('Email address'), 'member{Enter}');
    expect(screen.queryByLabelText('6-digit code')).toBeNull();
    expect(requestLoginCodeMock).not.toHaveBeenCalled();
  });

  it('verifies the code and signs in with the returned custom token', async () => {
    requestLoginCodeMock.mockResolvedValue({ ok: true });
    verifyLoginCodeMock.mockResolvedValue({ token: 'custom-token-abc' });
    const user = userEvent.setup();
    render(<SignInScreen />, { wrapper: RouterWrapper });

    await user.type(screen.getByLabelText('Email address'), 'member@example.org');
    await user.click(screen.getByRole('button', { name: 'Email me a code' }));
    await screen.findByLabelText('6-digit code');

    await user.type(screen.getByLabelText('6-digit code'), '123456');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(verifyLoginCodeMock).toHaveBeenCalledWith({
      email: 'member@example.org',
      code: '123456',
    });
    await vi.waitFor(() =>
      expect(signInWithCustomTokenMock).toHaveBeenCalledWith({}, 'custom-token-abc'),
    );
  });

  it('maps an invalid-code error without ever showing the raw backend message', async () => {
    requestLoginCodeMock.mockResolvedValue({ ok: true });
    verifyLoginCodeMock.mockRejectedValue({
      code: 'invalid-argument',
      message: 'HMAC mismatch for hash xyz',
    });
    const user = userEvent.setup();
    render(<SignInScreen />, { wrapper: RouterWrapper });

    await user.type(screen.getByLabelText('Email address'), 'member@example.org');
    await user.click(screen.getByRole('button', { name: 'Email me a code' }));
    await user.type(await screen.findByLabelText('6-digit code'), '000000');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/not valid/);
    expect(alert.textContent).not.toContain('HMAC');
  });

  it('maps a rate-limit error to the "too many attempts" message', async () => {
    requestLoginCodeMock.mockRejectedValue({ code: 'resource-exhausted', message: 'x' });
    const user = userEvent.setup();
    render(<SignInScreen />, { wrapper: RouterWrapper });

    await user.type(screen.getByLabelText('Email address'), 'member@example.org');
    await user.click(screen.getByRole('button', { name: 'Email me a code' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/Too many attempts/);
  });

  it('does not claim an email went out when the first send is refused (rate limit)', async () => {
    requestLoginCodeMock.mockRejectedValue({ code: 'resource-exhausted', message: 'x' });
    const user = userEvent.setup();
    render(<SignInScreen />, { wrapper: RouterWrapper });

    await user.type(screen.getByLabelText('Email address'), 'member@example.org');
    await user.click(screen.getByRole('button', { name: 'Email me a code' }));

    await screen.findByRole('alert');
    expect(screen.queryByText(/We've emailed a 6-digit code/)).toBeNull();
    expect(screen.getByText(/We couldn't send a code to member@example.org/)).toBeTruthy();
  });

  it('never shows the could-not-send page while the first code is still on its way', async () => {
    // The request never settles: whatever is on screen is the "sending" state.
    requestLoginCodeMock.mockReturnValue(new Promise(() => {}));
    const user = userEvent.setup();
    render(<SignInScreen />, { wrapper: RouterWrapper });
    await user.type(screen.getByLabelText('Email address'), 'member@example.org{Enter}');
    expect(screen.getByLabelText('6-digit code')).toBeTruthy();
    expect(screen.getByText('Sending a 6-digit code to member@example.org…')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('offers to try again, not a code field, when no code could be sent', async () => {
    requestLoginCodeMock.mockRejectedValueOnce({ code: 'internal', message: 'x' }).mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<SignInScreen />, { wrapper: RouterWrapper });

    await user.type(screen.getByLabelText('Email address'), 'member@example.org');
    await user.click(screen.getByRole('button', { name: 'Email me a code' }));

    await screen.findByRole('alert');
    expect(screen.getByRole('heading', { level: 2, name: "Your code wasn't sent" })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Enter your code' })).toBeNull();
    expect(screen.queryByLabelText('6-digit code')).toBeNull();
    expect(screen.getByRole('button', { name: 'Use a different email' })).toBeTruthy();

    // Trying again, with the service back, leads to the code field as usual.
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    const field = await screen.findByLabelText('6-digit code');
    expect(document.activeElement).toBe(field);
    expect(screen.getByRole('heading', { level: 2, name: 'Enter your code' })).toBeTruthy();
  });

  it('shows an error when the code verifies but redeeming the token fails, instead of sitting silent', async () => {
    requestLoginCodeMock.mockResolvedValue({ ok: true });
    verifyLoginCodeMock.mockResolvedValue({ token: 'custom-token' });
    signInWithCustomTokenMock.mockRejectedValue(new Error('auth/network-request-failed'));
    const user = userEvent.setup();
    render(<SignInScreen />, { wrapper: RouterWrapper });

    await user.type(screen.getByLabelText('Email address'), 'member@example.org');
    await user.click(screen.getByRole('button', { name: 'Email me a code' }));
    await user.type(await screen.findByLabelText('6-digit code'), '123456');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/signing in didn’t finish/);
    expect(alert.textContent).not.toMatch(/auth\/network-request-failed/);
  });

  it('offers a reset of this browser from the sign-in screen', () => {
    render(<SignInScreen />, { wrapper: RouterWrapper });
    expect(screen.getByRole('button', { name: 'Reset this browser' })).toBeTruthy();
  });

  it('disables resend immediately after sending, and re-enables it after the cooldown', async () => {
    // Fake timers are engaged for the whole interaction (including the
    // click that triggers the countdown's `setInterval`) — see
    // useEmailCodeFlow.test.ts for the underlying reducer/state-transition
    // coverage. Plain `fireEvent` (no artificial delay) is used instead of
    // `userEvent` to avoid it needing its own fake-timer wiring.
    vi.useFakeTimers();
    try {
      requestLoginCodeMock.mockResolvedValue({ ok: true });
      render(<SignInScreen />, { wrapper: RouterWrapper });

      fireEvent.change(screen.getByLabelText('Email address'), {
        target: { value: 'member@example.org' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Email me a code' }));

      // Flush the mocked requestLoginCode()'s microtask chain — fake timers
      // only virtualise setTimeout/setInterval/Date, not promise microtasks.
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });

      const resendButton = screen.getByRole('button', { name: /Send a new code/ });
      expect(resendButton).toHaveProperty('disabled', true);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(61_000);
      });

      expect(resendButton.textContent).toBe('Send a new code');
      expect(resendButton).toHaveProperty('disabled', false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('"Use a different email" returns to the chooser step', async () => {
    requestLoginCodeMock.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<SignInScreen />, { wrapper: RouterWrapper });

    await user.type(screen.getByLabelText('Email address'), 'member@example.org');
    await user.click(screen.getByRole('button', { name: 'Email me a code' }));
    await screen.findByLabelText('6-digit code');

    await user.click(screen.getByRole('button', { name: 'Use a different email' }));

    expect(screen.getByRole('button', { name: 'Email me a code' })).toBeTruthy();
  });
});

describe('SignInScreen — password path', () => {
  it('reveals the password field on request', async () => {
    const user = userEvent.setup();
    render(<SignInScreen />, { wrapper: RouterWrapper });

    expect(screen.queryByLabelText('Password')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'I have a password' }));
    expect(screen.getByLabelText('Password')).toBeTruthy();
  });

  it('shows one generic message for both wrong-password and unknown-user, never a raw Firebase error', async () => {
    signInWithEmailAndPasswordMock.mockRejectedValue({
      code: 'auth/wrong-password',
      message: 'INVALID_PASSWORD',
    });
    const user = userEvent.setup();
    render(<SignInScreen />, { wrapper: RouterWrapper });

    await user.type(screen.getByLabelText('Email address'), 'member@example.org');
    await user.click(screen.getByRole('button', { name: 'I have a password' }));
    await user.type(screen.getByLabelText('Password'), 'whatever123');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/don't match/);
    expect(alert.textContent).not.toContain('INVALID_PASSWORD');
  });
});

describe('SignInScreen: says what the site is before asking anyone to sign in (plan §21 B14.9)', () => {
  const orewa = { id: 'orewa', name: 'Orewa Bridge Club', shortName: 'Orewa' };

  it('with no club known, names the product and what it is for', async () => {
    render(<SignInScreen />, { wrapper: RouterWrapper });
    expect(screen.getByRole('heading', { level: 1, name: 'Bridge Programme' })).toBeTruthy();
    expect(screen.getByText(/online programme for bridge clubs/)).toBeTruthy();
    expect(screen.getByRole('heading', { level: 2, name: 'Sign in' })).toBeTruthy();
    // The lookup sends the address the person is at, and no club id.
    await act(async () => {});
    expect(clubFrontDoorMock).toHaveBeenCalledWith({ host: window.location.host });
  });

  it('names the club whose address this is, under the product name, and remembers it', async () => {
    clubFrontDoorMock.mockResolvedValue({ club: orewa });
    render(<SignInScreen />, { wrapper: RouterWrapper });
    expect(await screen.findByRole('heading', { level: 1, name: 'Orewa Bridge Club' })).toBeTruthy();
    expect(screen.getByText('Bridge Programme')).toBeTruthy();
    expect(screen.getByText(/online programme for Orewa Bridge Club/)).toBeTruthy();
    expect(JSON.parse(window.localStorage.getItem('obc:frontDoor')!)).toEqual(orewa);
  });

  it('on a club’s own page, asks for that club and never shows a different remembered one', async () => {
    window.localStorage.setItem('obc:frontDoor', JSON.stringify(orewa));
    let answer: (v: unknown) => void = () => {};
    clubFrontDoorMock.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    render(<SignInScreen clubId="ecbbc" />, { wrapper: RouterWrapper });
    // Until the server answers: the product alone, not the other club.
    expect(screen.getByRole('heading', { level: 1, name: 'Bridge Programme' })).toBeTruthy();
    expect(clubFrontDoorMock).toHaveBeenCalledWith({ clubId: 'ecbbc', host: window.location.host });
    await act(async () => answer({ club: { id: 'ecbbc', name: 'East Coast Bays Bridge Club', shortName: 'ECB' } }));
    expect(screen.getByRole('heading', { level: 1, name: 'East Coast Bays Bridge Club' })).toBeTruthy();
  });

  it('shows the club last used on this device at once, and keeps it when the lookup fails or finds nothing', async () => {
    window.localStorage.setItem('obc:frontDoor', JSON.stringify(orewa));
    clubFrontDoorMock.mockRejectedValue({ code: 'unavailable' });
    render(<SignInScreen />, { wrapper: RouterWrapper });
    expect(screen.getByRole('heading', { level: 1, name: 'Orewa Bridge Club' })).toBeTruthy();
    await act(async () => {});
    expect(screen.getByRole('heading', { level: 1, name: 'Orewa Bridge Club' })).toBeTruthy();
  });

  it('keeps the header on the code step', async () => {
    clubFrontDoorMock.mockResolvedValue({ club: orewa });
    requestLoginCodeMock.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<SignInScreen />, { wrapper: RouterWrapper });
    await user.type(screen.getByLabelText('Email address'), 'jane@example.org');
    await user.click(screen.getByRole('button', { name: 'Email me a code' }));
    expect(await screen.findByRole('heading', { level: 2, name: 'Enter your code' })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: 'Orewa Bridge Club' })).toBeTruthy();
  });
});

describe('SignInScreen: an invited address (plan B15.1)', () => {
  const TICKET = 'a'.repeat(64);
  const offer = {
    clubId: 'c1',
    invitationId: 'inv1',
    clubName: 'Test Bridge Club',
    inviterNames: ['Alex Smith', 'Jo Brown'],
    firstName: 'Pat',
    lastName: 'Jones',
    state: 'toAnswer' as const,
  };

  async function reachInvitation(result: unknown) {
    requestLoginCodeMock.mockResolvedValue({ ok: true });
    verifyLoginCodeMock.mockResolvedValue(result);
    const user = userEvent.setup();
    render(<SignInScreen />, { wrapper: RouterWrapper });
    await user.type(screen.getByLabelText('Email address'), 'pat@example.org');
    await user.click(screen.getByRole('button', { name: 'Email me a code' }));
    await user.type(await screen.findByLabelText('6-digit code'), '123456');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    await screen.findByRole('heading', { name: 'Your invitation' });
    return user;
  }

  it('shows the invitation, and accepting it waits for the club without signing in', async () => {
    const user = await reachInvitation({ ticket: TICKET, invitations: [offer] });
    expect(screen.getByText(/Alex Smith and Jo Brown invited you to join Test Bridge Club/)).toBeTruthy();
    expect(signInWithCustomTokenMock).not.toHaveBeenCalled();
    // A grade and a phone number are required before Accept does anything.
    expect((screen.getByRole('button', { name: 'Accept' }) as HTMLButtonElement).disabled).toBe(true);

    respondMock.mockResolvedValue({ outcome: 'waiting' });
    await user.click(screen.getByLabelText('Not sure'));
    expect((screen.getByRole('button', { name: 'Accept' }) as HTMLButtonElement).disabled).toBe(true);
    await user.type(screen.getByLabelText('Phone'), ' 021 555 0100 ');
    await user.type(screen.getByLabelText('NZ Bridge number (optional)'), '12-345');
    await user.click(screen.getByRole('button', { name: 'Accept' }));
    expect(respondMock).toHaveBeenCalledWith({
      clubId: 'c1',
      invitationId: 'inv1',
      ticket: TICKET,
      accept: true,
      firstName: 'Pat',
      lastName: 'Jones',
      grade: 'Unknown',
      phone: '021 555 0100',
      nzbNumber: '12345',
    });
    expect(await screen.findByText(/An administrator at Test Bridge Club confirms each new member/)).toBeTruthy();
    expect(signInWithCustomTokenMock).not.toHaveBeenCalled();
  });

  it('signs straight in when the club had already approved', async () => {
    const user = await reachInvitation({ ticket: TICKET, invitations: [offer] });
    respondMock.mockResolvedValue({ outcome: 'joined', token: 'new-member-token' });
    await user.click(screen.getByLabelText('Intermediate'));
    await user.type(screen.getByLabelText('Phone'), '021 555 0100');
    await user.click(screen.getByRole('button', { name: 'Accept' }));
    await vi.waitFor(() => expect(signInWithCustomTokenMock).toHaveBeenCalledWith({}, 'new-member-token'));
  });

  it('"I\'m not a member" declines, with "don\'t email me again" when ticked', async () => {
    const user = await reachInvitation({ ticket: TICKET, invitations: [offer] });
    respondMock.mockResolvedValue({ outcome: 'declined' });
    await user.click(screen.getByRole('button', { name: 'I\'m not a member' }));
    await user.click(screen.getByLabelText("Don't email me invitations again"));
    await user.click(screen.getByRole('button', { name: 'Yes, I’m not a member' }));
    expect(respondMock).toHaveBeenCalledWith({
      clubId: 'c1',
      invitationId: 'inv1',
      ticket: TICKET,
      accept: false,
      stopEmails: true,
    });
    expect(await screen.findByText(/You won't be added to Test Bridge Club/)).toBeTruthy();
  });

  it('says there is nothing more to do for one already accepted', async () => {
    await reachInvitation({ ticket: TICKET, invitations: [{ ...offer, state: 'waitingForClub' }] });
    expect(screen.getByText(/you've accepted/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Accept' })).toBeNull();
  });

  it('lets a member of another club answer first and then carry on signing in', async () => {
    const user = await reachInvitation({ token: 'existing-token', ticket: TICKET, invitations: [offer] });
    expect(signInWithCustomTokenMock).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Continue to sign in' }));
    await vi.waitFor(() => expect(signInWithCustomTokenMock).toHaveBeenCalledWith({}, 'existing-token'));
  });
});
