/**
 * How a club's emails are signed (plan §21 B14.7): a grassroots club's mail
 * is plainly the programme's; an official club's is the club's own.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PRODUCT_NAME, type Club } from '@obc/shared';

vi.mock('../lib/admin.js', () => ({ db: {} }));
vi.mock('../lib/secrets.js', () => ({
  EMAIL_PROVIDER_KEY: { value: () => '' },
  SMTP_PASS: { value: () => '' },
  SMTP_USER: { value: () => '' },
}));

const { clubEmail, grassrootsFooter } = await import('./clubSender.js');
const { formatSender, senderOf } = await import('./provider.js');

const content = { subject: 'Hello', text: 'First line.', html: '<p>First line.</p>' };
const club = (over: Partial<Club> = {}): Club => ({
  id: 'testclub',
  name: 'Test & District Bridge Club',
  shortName: 'TDBC',
  timezone: 'Pacific/Auckland',
  status: 'active',
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  ...over,
});

afterEach(() => {
  delete process.env.EMAIL_SENDING_DOMAIN;
  delete process.env.EMAIL_INBOUND_DOMAIN;
  delete process.env.EMAIL_FROM;
});

describe('clubEmail', () => {
  it('treats a club with no kind as grassroots: the programme’s name, and a footer saying it is not official', () => {
    const msg = clubEmail(club(), 'pat@example.org', content);
    expect(msg.to).toBe('pat@example.org');
    expect(msg.fromName).toBe(`${PRODUCT_NAME} (Test & District Bridge Club)`);
    const footer = grassrootsFooter('Test & District Bridge Club');
    expect(footer).toContain('Not an official club mailing.');
    expect(msg.text).toBe(`First line.\n\n-- \n${footer}`);
    expect(msg.html).toContain('<p>First line.</p>');
    expect(msg.html).toContain('Test &amp; District Bridge Club. Not an official club mailing.');
  });

  it('gives a grassroots club no addresses of its own until the domains are configured', () => {
    const msg = clubEmail(club({ contactEmail: 'office@club.example.org' }), 'pat@example.org', content);
    expect(msg.fromAddress).toBeUndefined();
    // Never the club's own address: replies must not land on a committee that has not approved this.
    expect(msg.replyTo).toBeUndefined();
  });

  it('sends a grassroots club’s mail from, and takes replies at, the programme’s addresses for that club', () => {
    process.env.EMAIL_SENDING_DOMAIN = 'mail.example.nz';
    process.env.EMAIL_INBOUND_DOMAIN = 'example.nz';
    const msg = clubEmail(club({ contactEmail: 'office@club.example.org' }), 'pat@example.org', content);
    expect(msg.fromAddress).toBe('testclub@mail.example.nz');
    expect(msg.replyTo).toBe('testclub-admin@example.nz');
  });

  it('signs an official club’s mail with the club’s name, replies to the club, and adds no footer', () => {
    process.env.EMAIL_SENDING_DOMAIN = 'mail.example.nz';
    process.env.EMAIL_INBOUND_DOMAIN = 'example.nz';
    const msg = clubEmail(club({ kind: 'official', contactEmail: 'office@club.example.org' }), 'pat@example.org', content);
    expect(msg.fromName).toBe('Test & District Bridge Club');
    expect(msg.fromAddress).toBe('testclub@mail.example.nz');
    expect(msg.replyTo).toBe('office@club.example.org');
    expect(msg.text).toBe(content.text);
    expect(msg.html).toBe(content.html);
  });
});

describe('senderOf', () => {
  it('uses EMAIL_FROM, with the message’s own name or address in place of either part', () => {
    process.env.EMAIL_FROM = '"Bridge Programme" <signin@mail.example.nz>';
    expect(senderOf({})).toEqual({ name: 'Bridge Programme', address: 'signin@mail.example.nz' });
    expect(senderOf({ fromName: 'A Club' })).toEqual({ name: 'A Club', address: 'signin@mail.example.nz' });
    expect(senderOf({ fromName: 'A Club', fromAddress: 'a@mail.example.nz' })).toEqual({
      name: 'A Club',
      address: 'a@mail.example.nz',
    });
    process.env.EMAIL_FROM = 'bare@mail.example.nz';
    expect(senderOf({})).toEqual({ address: 'bare@mail.example.nz' });
  });

  it('keeps a display name from ending its quotes or starting a header', () => {
    expect(formatSender({ name: 'The "Best" Club\r\nBcc: x@example.org', address: 'a@mail.example.nz' })).toBe(
      '"The Best Club Bcc: x@example.org" <a@mail.example.nz>',
    );
    expect(formatSender({ address: 'a@mail.example.nz' })).toBe('a@mail.example.nz');
  });
});
