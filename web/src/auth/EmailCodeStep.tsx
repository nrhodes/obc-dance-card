/**
 * The "enter the 6-digit code" step, shared between the Sign in screen and
 * the inline re-authentication step in Profile (setting a password requires
 * a recent sign-in — plan §8.2). Sends the first code on mount.
 */
import { useEffect, useRef, useState } from 'react';
import type { MemberInvitationOffer } from '@obc/shared';
import { useEmailCodeFlow } from './useEmailCodeFlow';

/** What a code proved for an address that has been invited to join a club (plan §21 B15.1). */
export interface InvitedResult {
  invitations: MemberInvitationOffer[];
  /** Answers the invitations without an account. */
  ticket?: string;
  /** Also an active member somewhere: sign in with this once the invitations are dealt with. */
  token?: string;
}

export interface EmailCodeStepProps {
  email: string;
  /** Shown above the code input, e.g. "We've emailed a 6-digit code to …" */
  introText?: string;
  /**
   * A heading for the step, given where it is a page of its own (sign-in).
   * Owned here so it can stop saying "enter your code" when none was sent.
   */
  heading?: string;
  onVerified: (token: string) => void | Promise<void>;
  /**
   * Given by the sign-in screen: the address has invitations to answer, and
   * it takes over from here. Without it (re-authenticating) invitations are
   * ignored and only a token counts.
   */
  onInvited?: (result: InvitedResult) => void;
  onUseDifferentEmail: () => void;
  useDifferentEmailLabel?: string;
  /** The verify button's label — "Sign in" for the sign-in flow; e.g. "Confirm" when re-authenticating inline (set-password, audit M1). */
  verifyLabel?: string;
  /** The verify button's in-progress label, paired with `verifyLabel`. */
  verifyingLabel?: string;
}

export function EmailCodeStep({
  email,
  introText,
  heading,
  onVerified,
  onInvited,
  onUseDifferentEmail,
  useDifferentEmailLabel = 'Use a different email',
  verifyLabel = 'Sign in',
  verifyingLabel = 'Signing in…',
}: EmailCodeStepProps) {
  const { state, sendCode, verify } = useEmailCodeFlow();
  const [code, setCode] = useState('');
  // Set when the code verified but what follows (redeeming the token with
  // Firebase Auth, in the sign-in flow) threw. Without this the rejection
  // was unhandled and the screen just sat there (incident 2026-11-17).
  const [afterVerifyError, setAfterVerifyError] = useState<string | null>(null);
  // Lazy initializer: `useState(Date.now())` would re-evaluate Date.now() on
  // every render (react-hooks 7 `purity` rule catch on the 5.2->7.1 upgrade).
  const [now, setNow] = useState(() => Date.now());
  const sentOnce = useRef(false);
  const codeInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (sentOnce.current) return;
    sentOnce.current = true;
    void sendCode(email);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [email]);

  useEffect(() => {
    if (!state.resendAvailableAt) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [state.resendAvailableAt]);

  const secondsRemaining =
    state.resendAvailableAt && state.resendAvailableAt > now
      ? Math.ceil((state.resendAvailableAt - now) / 1000)
      : 0;

  async function handleVerify() {
    setAfterVerifyError(null);
    const result = await verify(email, code);
    if (!result) return;
    const { token, ticket, invitations } = result;
    if (onInvited && invitations && invitations.length > 0) {
      onInvited({ invitations, ...(ticket ? { ticket } : {}), ...(token ? { token } : {}) });
      return;
    }
    if (!token) {
      // Invited but not a member, somewhere that cannot answer an invitation.
      setAfterVerifyError('That address is not a member yet. Sign in from the sign-in page to answer your invitation.');
      return;
    }
    try {
      await onVerified(token);
    } catch {
      setAfterVerifyError(
        'Your code was right, but signing in didn’t finish. If you use an ad or privacy blocker, allow this site and try again.',
      );
    }
  }

  // Never claim an email went out before the request succeeded: the first
  // send can be refused (rate limit, outage) and the old unconditional
  // "We've emailed…" line then lied next to the error (incident 2026-11-17).
  const sentAtLeastOnce = state.phase === 'sent' || state.phase === 'verifying' || state.resendAvailableAt !== null;
  const intro = sentAtLeastOnce
    ? (introText ?? `We've emailed a 6-digit code to ${email}. It's valid for 10 minutes.`)
    : state.error === null || state.phase === 'sending'
      ? `Sending a 6-digit code to ${email}…`
      : `We couldn't send a code to ${email}.`;
  const error = state.error ?? afterVerifyError;

  function handleCodeChange(value: string) {
    // Accept paste of a 6-digit code (may include spaces).
    const digitsOnly = value.replace(/\D/g, '').slice(0, 6);
    setCode(digitsOnly);
  }

  const canSubmit = code.length === 6 && state.phase !== 'verifying' && state.phase !== 'sending';

  // The cursor is in the code field whenever the field appears, so the person
  // can type the code straight away (Neil, 2026-12-12). That includes after
  // "Try again", when the field replaces the could-not-send message.
  // "Could not send" needs an actual failure. Before the first request has
  // even started there is no error yet, and treating that instant as a
  // failure flashed the wrong page (and its buttons) for one render.
  const sendFailed = !sentAtLeastOnce && state.phase !== 'sending' && state.error !== null;
  const showsCodeField = !sendFailed;
  useEffect(() => {
    if (showsCodeField) codeInput.current?.focus();
  }, [showsCodeField]);

  // The first send failed, so there is no code to type: say so and offer to
  // try again, in place of a code field that cannot be used (Neil, 2026-12-12).
  if (!showsCodeField) {
    return (
      <div className="stack">
        {heading && <h2>Your code wasn&apos;t sent</h2>}
        <div className="alert alert-error" role="alert">
          {intro} {state.error}
        </div>
        <button type="button" className="button button-primary" onClick={() => void sendCode(email)}>
          Try again
        </button>
        <button type="button" className="button-link" onClick={onUseDifferentEmail}>
          {useDifferentEmailLabel}
        </button>
      </div>
    );
  }

  return (
    <div className="stack">
      {heading && <h2>{heading}</h2>}
      <p>{intro}</p>
      {error && (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      )}
      <div className="field">
        <label htmlFor="login-code">6-digit code</label>
        <input
          id="login-code"
          ref={codeInput}
          className="code-input"
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]*"
          maxLength={6}
          value={code}
          onChange={(e) => handleCodeChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && canSubmit) void handleVerify();
          }}
        />
      </div>
      <button
        type="button"
        className="button button-primary"
        disabled={!canSubmit}
        onClick={() => void handleVerify()}
      >
        {state.phase === 'verifying' ? verifyingLabel : verifyLabel}
      </button>
      <button
        type="button"
        className="button-link"
        disabled={secondsRemaining > 0 || state.phase === 'sending'}
        onClick={() => void sendCode(email)}
      >
        {secondsRemaining > 0 ? `Send a new code (${secondsRemaining}s)` : 'Send a new code'}
      </button>
      <button type="button" className="button-link" onClick={onUseDifferentEmail}>
        {useDifferentEmailLabel}
      </button>
    </div>
  );
}
