/**
 * Email adapter (plan §11). Selected by `EMAIL_PROVIDER`:
 *  - `console` (default, emulator-friendly): logs the recipient's domain only,
 *    and prints the full message to stdout outside production.
 *  - `postmark` (plan §21 B14.7, production since the move off Gmail):
 *    Postmark's HTTP API with the project's own server token.
 *  - `smtp`: an SMTP relay via `nodemailer`. Was production until 2026-12
 *    through one personal Gmail account, whose app password Google revoked
 *    without notice and stopped every sign-in code. Kept as a fallback.
 *  - `sendgrid`: not implemented — stubbed to fail loudly rather than
 *    silently drop mail.
 */
import nodemailer, { type Transporter } from 'nodemailer';
import { randomUUID } from 'node:crypto';
import { db } from '../lib/admin.js';
import { logger } from '../lib/logger.js';
import { isDeployed } from '../lib/runtime.js';
import { EMAIL_PROVIDER_KEY, SMTP_PASS, SMTP_USER } from '../lib/secrets.js';

export { isDeployed };

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** The sender's display name, in place of the one in `EMAIL_FROM` (plan §21 B14.7). */
  fromName?: string;
  /** The sender's address, in place of the one in `EMAIL_FROM`. Must be on a domain the provider may send from. */
  fromAddress?: string;
  /** Where a reply goes. Without it a reply goes to the sender's address. */
  replyTo?: string;
}

/**
 * Who a message is from: `EMAIL_FROM` ("Name <address>" or a bare address),
 * with the message's own name and address in place of either part.
 */
export function senderOf(msg: Pick<EmailMessage, 'fromName' | 'fromAddress'>): { name?: string; address: string } {
  const configured = (process.env.EMAIL_FROM ?? '').trim();
  const parts = /^"?([^"<]*?)"?\s*<([^>]+)>$/.exec(configured);
  const name = msg.fromName ?? (parts ? parts[1]!.trim() : '');
  const address = msg.fromAddress ?? (parts ? parts[2]!.trim() : configured);
  return name ? { name, address } : { address };
}

/**
 * Where a reply goes: the message's own address, else `EMAIL_REPLY_TO` (for
 * account mail such as a sign-in code, whose sending address accepts nothing).
 */
export function replyToOf(msg: Pick<EmailMessage, 'replyTo'>): string | undefined {
  return msg.replyTo || process.env.EMAIL_REPLY_TO || undefined;
}

/** `"Name" <address>`. A display name is someone's text: nothing in it may end the quoted part or start a header. */
export function formatSender(sender: { name?: string; address: string }): string {
  if (!sender.name) return sender.address;
  return `"${sender.name.replace(/["\\\r\n]+/g, ' ').replace(/\s+/g, ' ').trim()}" <${sender.address}>`;
}

export interface EmailProvider {
  send(msg: EmailMessage): Promise<void>;
  /**
   * Do the expensive part of a send — for SMTP, connect + STARTTLS + AUTH +
   * QUIT — without sending anything. `requestLoginCode` calls this on the
   * unknown/inactive-email path so that path costs the same wall-clock time
   * as the real send on the known path (security review 2026-11-16, M2):
   * without it, a relay round-trip longer than the uniform floor made known
   * addresses answer in "SMTP time" and unknown ones in exactly the floor.
   * Must never throw to the caller's benefit — failures are swallowed and
   * logged by the caller.
   */
  warm(): Promise<void>;
}

/**
 * Local-only mailbox. When not deployed, the console provider also writes each
 * message to `emulatorOutbox/{id}` so the E2E suite and manual testers can read
 * a login code deterministically instead of scraping logs. The collection is
 * unreadable by clients (the rules' catch-all denies it); tests read it through
 * the emulator's owner-bypass REST API. Never written when deployed.
 */
export const EMULATOR_OUTBOX = 'emulatorOutbox';

/** Never log a full email address (plan §3 rule 7) — domain only. */
function emailDomain(address: string): string {
  const at = address.lastIndexOf('@');
  return at === -1 ? '(invalid)' : address.slice(at + 1);
}

class ConsoleEmailProvider implements EmailProvider {
  async warm(): Promise<void> {
    // Nothing to warm: a console "send" costs nothing either.
  }

  async send(msg: EmailMessage): Promise<void> {
    logger.info('email_sent', {
      provider: 'console',
      toDomain: emailDomain(msg.to),
      subjectLength: msg.subject.length,
    });
    if (!isDeployed()) {
      // Local/emulator/test convenience only. Keyed on the absence of the
      // Cloud Run `K_SERVICE` variable (always present on a deployed
      // function), not NODE_ENV, so a misconfigured deploy that leaves
      // EMAIL_PROVIDER=console can never print a login code into Cloud
      // Logging.
      console.log(
        `\n--- email (console provider) ---\nTo: ${msg.to}\nSubject: ${msg.subject}\n\n${msg.text}\n---------------------------------\n`,
      );
      await db.collection(EMULATOR_OUTBOX).doc(randomUUID()).set({
        kind: 'email',
        to: msg.to,
        from: formatSender(senderOf(msg)),
        ...(replyToOf(msg) ? { replyTo: replyToOf(msg) } : {}),
        subject: msg.subject,
        text: msg.text,
        createdAt: new Date().toISOString(),
      });
    }
  }
}

class SmtpEmailProvider implements EmailProvider {
  private transporter: Transporter | undefined;

  private getTransporter(): Transporter {
    if (!this.transporter) {
      this.transporter = nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port: Number(process.env.SMTP_PORT ?? 587),
        secure: false,
        requireTLS: true, // STARTTLS is mandatory, never opportunistic
        auth: {
          user: SMTP_USER.value(),
          pass: SMTP_PASS.value(),
        },
      });
    }
    return this.transporter;
  }

  /** The same connection, TLS and AUTH handshake `sendMail` performs, then QUIT — no DATA. */
  async warm(): Promise<void> {
    await this.getTransporter().verify();
  }

  async send(msg: EmailMessage): Promise<void> {
    await this.getTransporter().sendMail({
      from: senderOf(msg),
      ...(replyToOf(msg) ? { replyTo: replyToOf(msg) } : {}),
      to: msg.to,
      subject: msg.subject,
      text: msg.text,
      html: msg.html,
    });
    logger.info('email_sent', { provider: 'smtp', toDomain: emailDomain(msg.to) });
  }
}

const POSTMARK_API = 'https://api.postmarkapp.com';
/** A send that has not answered in this long has failed; a login code is useless later anyway. */
const POSTMARK_TIMEOUT_MS = 10_000;

/** What Postmark says when it refuses: a numeric code and a sentence. Neither carries the recipient. */
interface PostmarkError {
  ErrorCode?: number;
  Message?: string;
}

/**
 * Postmark's transactional API (https://postmarkapp.com/developer/api/email-api).
 * One HTTPS request per message, authenticated by the server token.
 *
 * Open and link tracking are switched off on every message: the emails carry
 * no links by design (plan §8.1), and nobody's reading habits are our business.
 */
export class PostmarkEmailProvider implements EmailProvider {
  private headers(): Record<string, string> {
    return {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-Postmark-Server-Token': EMAIL_PROVIDER_KEY.value(),
    };
  }

  /**
   * An authenticated request that sends nothing (`GET /server`): the same
   * TLS handshake and token check a send performs, so the unknown-address
   * path of `requestLoginCode` costs about what the known one does.
   */
  async warm(): Promise<void> {
    const res = await fetch(`${POSTMARK_API}/server`, {
      method: 'GET',
      headers: this.headers(),
      signal: AbortSignal.timeout(POSTMARK_TIMEOUT_MS),
    });
    await res.arrayBuffer();
  }

  async send(msg: EmailMessage): Promise<void> {
    const res = await fetch(`${POSTMARK_API}/email`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({
        From: formatSender(senderOf(msg)),
        ...(replyToOf(msg) ? { ReplyTo: replyToOf(msg) } : {}),
        To: msg.to,
        Subject: msg.subject,
        TextBody: msg.text,
        HtmlBody: msg.html,
        MessageStream: process.env.POSTMARK_MESSAGE_STREAM ?? 'outbound',
        TrackOpens: false,
        TrackLinks: 'None',
      }),
      signal: AbortSignal.timeout(POSTMARK_TIMEOUT_MS),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as PostmarkError;
      // Postmark's code says why (406 = the address is inactive after a
      // bounce or complaint; 10 = bad token). Its message can name the
      // recipient, so only the code is logged or thrown.
      logger.error('email_send_failed', {
        provider: 'postmark',
        status: res.status,
        errorCode: body.ErrorCode ?? null,
        toDomain: emailDomain(msg.to),
      });
      throw new Error(`Postmark refused the message (HTTP ${res.status}, code ${body.ErrorCode ?? 'unknown'}).`);
    }
    await res.arrayBuffer();
    logger.info('email_sent', { provider: 'postmark', toDomain: emailDomain(msg.to) });
  }
}

class NotImplementedEmailProvider implements EmailProvider {
  constructor(private readonly name: string) {}

  async warm(): Promise<void> {}

  send(): Promise<void> {
    throw new Error(`Email provider "${this.name}" is not implemented yet.`);
  }
}

export function getEmailProvider(): EmailProvider {
  const provider = process.env.EMAIL_PROVIDER ?? 'console';
  if (provider === 'console' && isDeployed()) {
    // Deployed with no real provider: every login code is silently dropped.
    logger.error('email_provider_console_outside_emulator', {});
  }
  switch (provider) {
    case 'smtp':
      return new SmtpEmailProvider();
    case 'console':
      return new ConsoleEmailProvider();
    case 'postmark':
      return new PostmarkEmailProvider();
    case 'sendgrid':
      return new NotImplementedEmailProvider(provider);
    default:
      logger.warn('unknown_email_provider', { provider });
      return new ConsoleEmailProvider();
  }
}
