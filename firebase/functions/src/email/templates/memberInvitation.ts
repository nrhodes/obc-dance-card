/**
 * Emails to someone invited to join a club (plan §21 B15.1): the invitation,
 * "you're in", and the closing note to someone who accepted but was not
 * confirmed. No links, ever (plan §8.1 "Phishing conditioning"): the person
 * is told the club's address in words and types it themselves.
 *
 * The invitation is the one email here sent to someone who has not asked for
 * anything (Unsolicited Electronic Messages Act 2007): it names who sent it,
 * goes once per person per club with no reminders, and says how to stop
 * further ones.
 */
import { PRODUCT_NAME } from '@obc/shared';
import { esc } from './esc.js';
import type { EmailContent } from './loginCode.js';

function build(subject: string, paragraphs: string[]): EmailContent {
  return {
    subject: subject.replace(/[\r\n]+/g, ' ').trim(),
    text: paragraphs.join('\n\n'),
    html: paragraphs.map((p) => `<p>${esc(p)}</p>`).join('\n'),
  };
}

/** `2027-01-12` → "Tuesday 12 January". A date-only value, so no time zone is involved. */
export function longDate(isoDate: string): string {
  const date = new Date(`${isoDate}T00:00:00Z`);
  const part = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat('en-NZ', { ...options, timeZone: 'UTC' }).format(date);
  return `${part({ weekday: 'long' })} ${part({ day: 'numeric' })} ${part({ month: 'long' })}`;
}

export interface MemberInvitationEmailInput {
  clubName: string;
  /** The club's address for the site, without a scheme: "example.nz/c/club". */
  webAddress: string;
  inviterName: string;
  /** NZ-local `YYYY-MM-DD` of the session the inviter booked them for, if they did. */
  bookedDate?: string;
}

export function memberInvitationEmail(input: MemberInvitationEmailInput): EmailContent {
  const { clubName, webAddress, inviterName, bookedDate } = input;
  return build(`${inviterName} has invited you to join ${clubName} on ${PRODUCT_NAME}`, [
    `${inviterName} has invited you to join ${clubName} on ${PRODUCT_NAME}, where the club's members book sessions and find partners.`,
    ...(bookedDate ? [`${inviterName} has put you down as their partner on ${longDate(bookedDate)}.`] : []),
    `To accept, go to ${webAddress} in your web browser and enter this email address where it says "Sign in". We'll send you a code to type in. We never send a link to click.`,
    `If you are not a member of ${clubName}, or don't want this, ignore this email: nothing happens, and you won't be reminded. To stop all invitations to this address, go to the same page, enter the code, and choose "Don't email me again".`,
  ]);
}

export function memberJoinedEmail(input: { clubName: string; webAddress: string }): EmailContent {
  const { clubName, webAddress } = input;
  return build(`You're in: ${clubName} on ${PRODUCT_NAME}`, [
    `${clubName} has confirmed your membership on ${PRODUCT_NAME}.`,
    `Go to ${webAddress} in your web browser and sign in with this email address. We'll send you a code to type in. We never send a link to click.`,
  ]);
}

/** To someone who accepted: the club declined, or nobody confirmed them in time. */
export function memberInvitationClosedEmail(input: { clubName: string }): EmailContent {
  const { clubName } = input;
  return build(`Your invitation to ${clubName} on ${PRODUCT_NAME}`, [
    `${clubName} did not confirm your membership, so your invitation to ${PRODUCT_NAME} is closed.`,
    'If you think this is a mistake, please talk to the club.',
  ]);
}
