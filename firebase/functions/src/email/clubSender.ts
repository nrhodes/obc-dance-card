/**
 * How an email sent on behalf of ONE club is signed (plan §21 B14.7).
 *
 * An `official` club has approved the programme: mail carries the club's own
 * name and replies go to the club. A `grassroots` club has not, so its
 * committee must never find mail that looks as though they sent it: the
 * sender is the programme with the club's name in brackets, replies go to the
 * programme's address for that club's administrators, and a footer says it is
 * not an official club mailing. A club with no kind recorded is grassroots.
 *
 * The addresses depend on two settings, both optional. Without
 * `EMAIL_SENDING_DOMAIN` the From address stays the one in `EMAIL_FROM`;
 * without `EMAIL_INBOUND_DOMAIN` a grassroots club's mail has no Reply-To.
 * The name and the footer never depend on either.
 *
 * Account mail (sign-in codes, digests, password notices) is about a person,
 * not a club, and does not come through here.
 */
import { PRODUCT_NAME, type Club } from '@obc/shared';
import { clubContactEmail } from '../lib/clubs.js';
import { esc } from './templates/esc.js';
import type { EmailContent } from './templates/loginCode.js';
import type { EmailMessage } from './provider.js';

export function isOfficial(club: Club): boolean {
  return club.kind === 'official';
}

/** The line under a grassroots club's emails. */
export function grassrootsFooter(clubName: string): string {
  return `Sent by ${PRODUCT_NAME} for members of ${clubName}. Not an official club mailing.`;
}

export function clubEmail(club: Club, to: string, content: EmailContent): EmailMessage {
  const sendingDomain = process.env.EMAIL_SENDING_DOMAIN || undefined;
  const inboundDomain = process.env.EMAIL_INBOUND_DOMAIN || undefined;
  const fromAddress = sendingDomain ? `${club.id}@${sendingDomain}` : undefined;

  if (isOfficial(club)) {
    return {
      to,
      subject: content.subject,
      text: content.text,
      html: content.html,
      fromName: club.name,
      fromAddress,
      replyTo: clubContactEmail(club),
    };
  }

  const footer = grassrootsFooter(club.name);
  return {
    to,
    subject: content.subject,
    text: `${content.text}\n\n-- \n${footer}`,
    html: `${content.html}\n<p style="color:#666;font-size:small">${esc(footer)}</p>`,
    fromName: `${PRODUCT_NAME} (${club.name})`,
    fromAddress,
    replyTo: inboundDomain ? `${club.id}-admin@${inboundDomain}` : undefined,
  };
}
