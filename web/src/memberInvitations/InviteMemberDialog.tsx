/**
 * "Invite a member" (plan §21 B15.1). The member gives a first name, a last
 * name and an email address, and nothing else: it is someone else's data.
 * Opened from Members, and from a session's partner search, where it also
 * offers to book the person as the member's partner for that session.
 *
 * The answers a member can get are all about THIS club: sent, already a
 * member, already invited, or a refusal the server words itself.
 */
import { useState } from 'react';
import type { InviteMemberResult } from '@obc/shared';
import { inviteMember } from '../api';
import { toAppError, type AppError } from '../firebase';
import { Dialog } from '../components/Dialog';
import { useClub, useClubs } from '../club/useClub';

export interface InviteMemberDialogProps {
  /** Given when opened from a session: offer "Book them as my partner for this session". */
  session?: { year: number; sessionId: string; label: string };
  /** What the member had typed in the search that found nobody, to start the first name from. */
  initialName?: string;
  onClose: () => void;
}

function mapInviteError(err: AppError): string {
  switch (err.code) {
    // The server words these for a person to read (limits, the club's setting).
    case 'failed-precondition':
    case 'resource-exhausted':
      return err.message;
    case 'invalid-argument':
      return 'Check the name and email address and try again.';
    case 'permission-denied':
      return "You can't do that.";
    default:
      return 'Something went wrong. Please try again.';
  }
}

function resultMessage(result: InviteMemberResult, name: string): string {
  const booking = result.booking
    ? result.booking.booked
      ? ` ${name} is booked as your partner.`
      : ` They were not booked as your partner: ${result.booking.reason ?? 'the booking was refused.'}`
    : '';
  switch (result.outcome) {
    case 'sent':
      return `Invitation sent to ${name}.${booking}`;
    case 'addedToExisting':
      return `${name} has already been invited—we've added your name.${booking}`;
    case 'alreadyMember':
      return `${name} is already a member. Find them in Members.`;
    case 'reactivationRequested':
      return `${name} used to be a member. We've asked a club administrator to reactivate them.`;
  }
}

export function InviteMemberDialog({ session, initialName, onClose }: InviteMemberDialogProps) {
  const cp = useClub();
  const { clubs } = useClubs();
  const clubName = clubs.find((c) => c.id === cp.clubId)?.name ?? 'the club';
  const [typedFirst = '', ...typedRest] = (initialName ?? '').trim().split(/\s+/);
  const [firstName, setFirstName] = useState(typedFirst);
  const [lastName, setLastName] = useState(typedRest.join(' '));
  const [email, setEmail] = useState('');
  const [book, setBook] = useState(!!session);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const emailValid = /^\S+@\S+\.\S+$/.test(email.trim());
  const canSend = firstName.trim().length > 0 && lastName.trim().length > 0 && emailValid && !busy;

  async function handleSend() {
    setBusy(true);
    setError(null);
    try {
      const result = await inviteMember({
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        email: email.trim().toLowerCase(),
        ...(session && book ? { book: { year: session.year, sessionId: session.sessionId } } : {}),
      });
      setDone(resultMessage(result, `${firstName.trim()} ${lastName.trim()}`));
    } catch (err) {
      setError(mapInviteError(toAppError(err)));
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <Dialog title="Invite a member" onClose={onClose}>
        <p role="status">{done}</p>
        <div className="actions-row">
          <button type="button" className="button button-primary" onClick={onClose}>
            Done
          </button>
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog title="Invite a member" onClose={onClose}>
      {error && (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      )}
      <div className="field">
        <label htmlFor="invite-member-first">First name</label>
        <input id="invite-member-first" type="text" maxLength={80} value={firstName} onChange={(e) => setFirstName(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="invite-member-last">Last name</label>
        <input id="invite-member-last" type="text" maxLength={80} value={lastName} onChange={(e) => setLastName(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="invite-member-email">Email address</label>
        <input
          id="invite-member-email"
          type="email"
          autoComplete="off"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </div>
      {session && (
        <label className="checkbox-field">
          <input type="checkbox" checked={book} onChange={(e) => setBook(e.target.checked)} />
          Book them as my partner for {session.label}
        </label>
      )}
      <p className="muted">
        We&apos;ll email them an invitation to join {clubName} here. A club administrator confirms each new member. Only
        invite people who are members of the club.
      </p>
      <div className="actions-row">
        <button type="button" className="button button-primary" disabled={!canSend} onClick={() => void handleSend()}>
          {busy ? 'Sending…' : 'Send invite'}
        </button>
        <button type="button" className="button button-secondary" onClick={onClose} disabled={busy}>
          Cancel
        </button>
      </div>
    </Dialog>
  );
}
