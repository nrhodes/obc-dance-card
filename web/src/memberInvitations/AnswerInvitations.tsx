/**
 * Answering an invitation to join a club (plan §21 B15.1), reached from the
 * sign-in page when the code proves an address that has been invited. One
 * card per club. The person has no account at this point: a short-lived
 * `ticket` from the code answers for them, and an account exists only once
 * they have accepted AND the club has approved, in either order.
 *
 * What they tell the club here (phone, grade, NZ Bridge number) goes to the
 * club's administrators only, never to the member who invited them.
 */
import { useState } from 'react';
import { MEMBER_GRADES, type MemberGrade, type MemberInvitationOffer } from '@obc/shared';
import { respondToMemberInvitation } from '../api';
import { toAppError, type AppError } from '../firebase';
import type { InvitedResult } from '../auth/EmailCodeStep';

const GRADE_LABELS: Record<MemberGrade, string> = {
  Open: 'Open',
  Intermediate: 'Intermediate',
  Junior: 'Junior',
  Unknown: 'Not sure',
};

type CardState = 'toAnswer' | 'waiting' | 'joined' | 'declined';

function mapRespondError(err: AppError): string {
  switch (err.code) {
    // Worded by the server for the person: ran out, already answered, took too long.
    case 'failed-precondition':
    case 'permission-denied':
      return err.message;
    case 'invalid-argument':
      return 'Check your name, phone number and NZ Bridge number and try again.';
    case 'resource-exhausted':
      return 'Too many tries. Please wait a while and try again.';
    case 'not-found':
      return 'That invitation is no longer open.';
    default:
      return 'Something went wrong. Please try again.';
  }
}

function listNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? 'A member';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

function InvitationCard({
  offer,
  ticket,
  state,
  onAnswered,
}: {
  offer: MemberInvitationOffer;
  ticket: string | undefined;
  state: CardState;
  onAnswered: (state: CardState, token?: string) => void;
}) {
  const key = `${offer.clubId}-${offer.invitationId}`;
  const [firstName, setFirstName] = useState(offer.firstName);
  const [lastName, setLastName] = useState(offer.lastName);
  const [phone, setPhone] = useState('');
  const [grade, setGrade] = useState<MemberGrade | null>(null);
  const [nzbNumber, setNzbNumber] = useState('');
  const [declining, setDeclining] = useState(false);
  const [stopEmails, setStopEmails] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function respond(accept: boolean) {
    setBusy(true);
    setError(null);
    try {
      const result = await respondToMemberInvitation({
        clubId: offer.clubId,
        invitationId: offer.invitationId,
        ...(ticket ? { ticket } : {}),
        accept,
        ...(accept
          ? {
              firstName: firstName.trim(),
              lastName: lastName.trim(),
              grade: grade!,
              phone: phone.trim(),
              ...(nzbNumber ? { nzbNumber } : {}),
            }
          : stopEmails
            ? { stopEmails: true }
            : {}),
      });
      onAnswered(result.outcome === 'joined' ? 'joined' : result.outcome === 'waiting' ? 'waiting' : 'declined', result.token);
    } catch (err) {
      setError(mapRespondError(toAppError(err)));
    } finally {
      setBusy(false);
    }
  }

  if (state === 'waiting') {
    return (
      <section className="invitation-card" aria-label={offer.clubName}>
        <h3>{offer.clubName}</h3>
        <p role="status">
          Thank you—you&apos;ve accepted. An administrator at {offer.clubName} confirms each new member; we&apos;ll email
          you as soon as they have, and then you can sign in here.
        </p>
      </section>
    );
  }
  if (state === 'joined') {
    return (
      <section className="invitation-card" aria-label={offer.clubName}>
        <h3>{offer.clubName}</h3>
        <p role="status">You&apos;re in. Welcome to {offer.clubName}.</p>
      </section>
    );
  }
  if (state === 'declined') {
    return (
      <section className="invitation-card" aria-label={offer.clubName}>
        <h3>{offer.clubName}</h3>
        <p role="status">Thanks for letting us know. You won&apos;t be added to {offer.clubName}.</p>
      </section>
    );
  }

  const canAccept =
    firstName.trim().length > 0 && lastName.trim().length > 0 && phone.trim().length > 0 && grade !== null && !busy;

  return (
    <section className="invitation-card" aria-label={offer.clubName}>
      <h3>{offer.clubName}</h3>
      <p>
        {listNames(offer.inviterNames)} invited you to join {offer.clubName} here. If you are a member of the club, check
        your details and accept.
      </p>
      {error && (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      )}
      <div className="field">
        <label htmlFor={`${key}-first`}>First name</label>
        <input id={`${key}-first`} type="text" maxLength={80} autoComplete="given-name" value={firstName} onChange={(e) => setFirstName(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor={`${key}-last`}>Last name</label>
        <input id={`${key}-last`} type="text" maxLength={80} autoComplete="family-name" value={lastName} onChange={(e) => setLastName(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor={`${key}-phone`}>Phone</label>
        <input
          id={`${key}-phone`}
          type="tel"
          autoComplete="tel"
          maxLength={40}
          aria-describedby={`${key}-phone-hint`}
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
        />
        <p className="muted" id={`${key}-phone-hint`}>
          The club checks this against its own list of members.
        </p>
      </div>
      <fieldset className="fieldset-plain">
        <legend>Your grade</legend>
        {MEMBER_GRADES.map((g) => (
          <label key={g} className="checkbox-field">
            <input type="radio" name={`${key}-grade`} checked={grade === g} onChange={() => setGrade(g)} />
            {GRADE_LABELS[g]}
          </label>
        ))}
      </fieldset>
      <div className="field">
        <label htmlFor={`${key}-nzb`}>NZ Bridge number (optional)</label>
        <input
          id={`${key}-nzb`}
          type="text"
          inputMode="numeric"
          maxLength={10}
          value={nzbNumber}
          onChange={(e) => setNzbNumber(e.target.value.replace(/\D/g, ''))}
        />
      </div>
      <p className="muted">
        Other members will see your name, grade, phone and email address in the club&apos;s members list. Your NZ Bridge
        number goes only to the club&apos;s administrators.
      </p>
      <div className="stack">
        <button type="button" className="button button-primary" disabled={!canAccept} onClick={() => void respond(true)}>
          {busy && !declining ? 'Accepting…' : 'Accept'}
        </button>
        {!declining && (
          <button type="button" className="button button-secondary" disabled={busy} onClick={() => setDeclining(true)}>
            I&apos;m not a member
          </button>
        )}
      </div>
      {declining && (
        <div className="stack" style={{ marginTop: 'var(--space-2)' }}>
          <p>Tell {offer.clubName} this invitation isn&apos;t for you?</p>
          <label className="checkbox-field">
            <input type="checkbox" checked={stopEmails} onChange={(e) => setStopEmails(e.target.checked)} />
            Don&apos;t email me invitations again
          </label>
          <button type="button" className="button button-primary" disabled={busy} onClick={() => void respond(false)}>
            {busy ? 'Sending…' : 'Yes, I’m not a member'}
          </button>
          <button type="button" className="button-link" disabled={busy} onClick={() => setDeclining(false)}>
            Go back
          </button>
        </div>
      )}
    </section>
  );
}

export interface AnswerInvitationsProps {
  invited: InvitedResult;
  /** Signs in with a token: theirs already (a member of another club) or from joining just now. */
  onSignIn: (token: string) => void | Promise<void>;
  onStartAgain: () => void;
}

export function AnswerInvitations({ invited, onSignIn, onStartAgain }: AnswerInvitationsProps) {
  const [states, setStates] = useState<CardState[]>(() =>
    invited.invitations.map((o) => (o.state === 'waitingForClub' ? 'waiting' : 'toAnswer')),
  );
  const [token, setToken] = useState<string | undefined>(invited.token);
  const [signingIn, setSigningIn] = useState(false);
  const [signInError, setSignInError] = useState<string | null>(null);

  async function signIn(withToken: string) {
    setSigningIn(true);
    setSignInError(null);
    try {
      await onSignIn(withToken);
    } catch {
      setSignInError('Signing in didn’t finish. If you use an ad or privacy blocker, allow this site and try again.');
      setSigningIn(false);
    }
  }

  function handleAnswered(index: number, state: CardState, newToken?: string) {
    const next = states.map((s, i) => (i === index ? state : s));
    setStates(next);
    const useToken = newToken ?? token;
    if (newToken) setToken(newToken);
    // Nothing left to answer and an account to sign in to: go straight in.
    if (useToken && !next.includes('toAnswer') && state === 'joined') void signIn(useToken);
  }

  return (
    <div className="stack">
      <h2>{invited.invitations.length === 1 ? 'Your invitation' : 'Your invitations'}</h2>
      {invited.invitations.map((offer, i) => (
        <InvitationCard
          key={`${offer.clubId}-${offer.invitationId}`}
          offer={offer}
          ticket={invited.ticket}
          state={states[i]!}
          onAnswered={(state, newToken) => handleAnswered(i, state, newToken)}
        />
      ))}
      {signInError && (
        <div className="alert alert-error" role="alert">
          {signInError}
        </div>
      )}
      {token ? (
        <button type="button" className="button button-primary" disabled={signingIn} onClick={() => void signIn(token)}>
          {signingIn ? 'Signing in…' : 'Continue to sign in'}
        </button>
      ) : (
        <button type="button" className="button-link" onClick={onStartAgain}>
          Back to sign in
        </button>
      )}
    </div>
  );
}
