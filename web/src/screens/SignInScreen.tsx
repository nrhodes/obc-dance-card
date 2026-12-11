/**
 * Sign in (plan §8.2, §14.1). Two paths, both starting from one email field:
 *   - "Email me a code" (primary) -> `EmailCodeStep` -> `signInWithCustomToken`
 *   - "I have a password" (secondary) reveals an inline password field ->
 *     `signInWithEmailAndPassword`
 *
 * Never renders a link that suggests clicking a link in an email — the code
 * copy always says "type this code", never "click".
 */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { signInWithCustomToken, signInWithEmailAndPassword } from 'firebase/auth';
import { auth, toAppError } from '../firebase';
import { EmailCodeStep, type InvitedResult } from '../auth/EmailCodeStep';
import { AnswerInvitations } from '../memberInvitations/AnswerInvitations';
import { mapPasswordSignInError } from '../auth/errors';
import { resetSiteDataAndReload } from '../auth/resetSiteData';
import { PRODUCT_NAME, type ClubFrontDoor, type ClubId } from '@obc/shared';
import { useFrontDoorClub } from '../club/useFrontDoorClub';

type Step = 'chooser' | 'code' | 'invited';

/**
 * Says what this is before asking anyone to sign in (Neil, 2026-12-10): the
 * product's name, the club when the address, a link or this device says
 * which, and a line about what the site is for.
 */
function FrontDoorHeader({ club }: { club: ClubFrontDoor | null }) {
  return (
    <header className="front-door">
      {club ? (
        <>
          <p className="front-door-product">{PRODUCT_NAME}</p>
          <h1>{club.name}</h1>
          <p>
            The online programme for {club.name}: book the sessions you want to play, find a partner, and keep your
            bridge calendar in one place.
          </p>
        </>
      ) : (
        <>
          <h1>{PRODUCT_NAME}</h1>
          <p>
            The online programme for bridge clubs: book the sessions you want to play, find a partner, and keep your
            bridge calendar in one place.
          </p>
        </>
      )}
    </header>
  );
}

/** `clubId` is given on a club's own sign-in page (`/c/{clubId}`); the general page has none. */
export function SignInScreen({ clubId }: { clubId?: ClubId } = {}) {
  const club = useFrontDoorClub(clubId);
  const [step, setStep] = useState<Step>('chooser');
  const [email, setEmail] = useState('');
  const [showPasswordField, setShowPasswordField] = useState(false);
  const [password, setPassword] = useState('');
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordSubmitting, setPasswordSubmitting] = useState(false);
  const [resetting, setResetting] = useState(false);
  // The address has invitations to join a club (plan §21 B15.1): answered
  // here, before any account exists.
  const [invited, setInvited] = useState<InvitedResult | null>(null);

  const emailValid = /^\S+@\S+\.\S+$/.test(email.trim());

  function handleRequestCode() {
    if (!emailValid) return;
    setStep('code');
  }

  async function handlePasswordSignIn() {
    if (!emailValid || password.length === 0) return;
    setPasswordSubmitting(true);
    setPasswordError(null);
    try {
      await signInWithEmailAndPassword(auth, email.trim().toLowerCase(), password);
      // AuthProvider picks up the new user; RedirectIfSignedIn on /signin
      // takes it from there.
    } catch (err) {
      setPasswordError(mapPasswordSignInError(toAppError(err)));
    } finally {
      setPasswordSubmitting(false);
    }
  }

  async function handleVerified(token: string) {
    await signInWithCustomToken(auth, token);
  }

  if (step === 'invited' && invited) {
    return (
      <div className="card">
        <FrontDoorHeader club={club} />
        <AnswerInvitations
          invited={invited}
          onSignIn={handleVerified}
          onStartAgain={() => {
            setInvited(null);
            setStep('chooser');
          }}
        />
        <p className="muted">
          <Link to="/privacy">Privacy</Link>
        </p>
      </div>
    );
  }

  if (step === 'code') {
    return (
      <div className="card">
        <FrontDoorHeader club={club} />
        <EmailCodeStep
          heading="Enter your code"
          email={email.trim().toLowerCase()}
          onVerified={handleVerified}
          onInvited={(result) => {
            setInvited(result);
            setStep('invited');
          }}
          onUseDifferentEmail={() => setStep('chooser')}
        />
        <p className="muted">
          <Link to="/privacy">Privacy</Link>
        </p>
      </div>
    );
  }

  return (
    <div className="card">
      <FrontDoorHeader club={club} />
      <h2>Sign in</h2>
      <p className="muted">Use the email address your club has for you.</p>
      <div className="field">
        <label htmlFor="signin-email">Email address</label>
        <input
          id="signin-email"
          type="email"
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          onKeyDown={(e) => {
            // Return does what the main button does (Neil, 2026-12-12). With
            // the password field open, Return there signs in instead.
            if (e.key === 'Enter') handleRequestCode();
          }}
        />
      </div>

      <div className="stack">
        <button
          type="button"
          className="button button-primary"
          disabled={!emailValid}
          onClick={handleRequestCode}
        >
          Email me a code
        </button>
        <button
          type="button"
          className="button button-secondary"
          onClick={() => setShowPasswordField((v) => !v)}
        >
          I have a password
        </button>
      </div>

      {showPasswordField && (
        <div className="stack" style={{ marginTop: 'var(--space-2)' }}>
          {passwordError && (
            <div className="alert alert-error" role="alert">
              {passwordError}
            </div>
          )}
          <div className="field">
            <label htmlFor="signin-password">Password</label>
            <input
              id="signin-password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handlePasswordSignIn();
              }}
            />
          </div>
          <button
            type="button"
            className="button button-primary"
            disabled={!emailValid || password.length === 0 || passwordSubmitting}
            onClick={() => void handlePasswordSignIn()}
          >
            {passwordSubmitting ? 'Signing in…' : 'Sign in'}
          </button>
        </div>
      )}
      <p className="muted">
        <Link to="/privacy">Privacy</Link>
      </p>
      <p className="muted">
        Having trouble signing in?{' '}
        <button
          type="button"
          className="button-link"
          disabled={resetting}
          onClick={() => {
            setResetting(true);
            void resetSiteDataAndReload();
          }}
        >
          {resetting ? 'Resetting…' : 'Reset this browser'}
        </button>{' '}
        clears what this site has saved here (nothing else). If you use an ad or privacy blocker, make sure it allows
        this site.
      </p>
    </div>
  );
}
