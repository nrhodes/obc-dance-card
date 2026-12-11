/**
 * The Postmark provider (plan §21 B14.7): what goes over the wire, and what
 * is kept out of logs and errors when Postmark refuses.
 */
process.env.EMAIL_FROM = 'Bridge Programme <signin@mail.example.nz>';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/secrets.js', () => ({
  EMAIL_PROVIDER_KEY: { value: () => 'test-server-token' },
  SMTP_PASS: { value: () => '' },
  SMTP_USER: { value: () => '' },
}));
vi.mock('../lib/admin.js', () => ({ db: {} }));
const logged: Array<{ event: string; fields: Record<string, unknown> }> = [];
vi.mock('../lib/logger.js', () => ({
  logger: {
    info: (event: string, fields: Record<string, unknown>) => logged.push({ event, fields }),
    warn: (event: string, fields: Record<string, unknown>) => logged.push({ event, fields }),
    error: (event: string, fields: Record<string, unknown>) => logged.push({ event, fields }),
  },
}));

const { PostmarkEmailProvider, getEmailProvider } = await import('./provider.js');

const message = { to: 'pat@example.org', subject: 'Your sign-in code', text: 'Your sign-in code is: 123456', html: '<p>123456</p>' };
const fetchMock = vi.fn();

beforeEach(() => {
  logged.length = 0;
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.EMAIL_PROVIDER;
});

describe('PostmarkEmailProvider', () => {
  it('is what EMAIL_PROVIDER=postmark selects', () => {
    process.env.EMAIL_PROVIDER = 'postmark';
    expect(getEmailProvider()).toBeInstanceOf(PostmarkEmailProvider);
  });

  it('posts the message with the server token, from the configured sender, with tracking off', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ ErrorCode: 0, Message: 'OK' }), { status: 200 }));
    await new PostmarkEmailProvider().send(message);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.postmarkapp.com/email');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>)['X-Postmark-Server-Token']).toBe('test-server-token');
    expect(JSON.parse(init.body as string)).toEqual({
      From: '"Bridge Programme" <signin@mail.example.nz>',
      To: 'pat@example.org',
      Subject: 'Your sign-in code',
      TextBody: 'Your sign-in code is: 123456',
      HtmlBody: '<p>123456</p>',
      MessageStream: 'outbound',
      TrackOpens: false,
      TrackLinks: 'None',
    });
    expect(logged).toEqual([{ event: 'email_sent', fields: { provider: 'postmark', toDomain: 'example.org' } }]);
  });

  it('sends a club’s message under its own name and address, with replies going where it says', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ ErrorCode: 0, Message: 'OK' }), { status: 200 }));
    await new PostmarkEmailProvider().send({
      ...message,
      fromName: 'Bridge Programme (Test Club)',
      fromAddress: 'testclub@mail.example.nz',
      replyTo: 'testclub-admin@example.nz',
    });
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toMatchObject({
      From: '"Bridge Programme (Test Club)" <testclub@mail.example.nz>',
      ReplyTo: 'testclub-admin@example.nz',
    });
  });

  it('sends replies to account mail to EMAIL_REPLY_TO, and leaves a message’s own Reply-To alone', async () => {
    process.env.EMAIL_REPLY_TO = 'support@example.nz';
    try {
      fetchMock.mockImplementation(async () => new Response(JSON.stringify({ ErrorCode: 0 }), { status: 200 }));
      await new PostmarkEmailProvider().send(message);
      await new PostmarkEmailProvider().send({ ...message, replyTo: 'testclub-admin@example.nz' });
      const bodies = fetchMock.mock.calls.map(([, init]) => JSON.parse((init as RequestInit).body as string));
      expect(bodies[0].ReplyTo).toBe('support@example.nz');
      expect(bodies[1].ReplyTo).toBe('testclub-admin@example.nz');
    } finally {
      delete process.env.EMAIL_REPLY_TO;
    }
  });

  it('throws when Postmark refuses, and keeps the address, the code and Postmark\'s own wording out of it', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ ErrorCode: 406, Message: 'pat@example.org is inactive: 123456' }), { status: 422 }),
    );
    const err = await new PostmarkEmailProvider().send(message).then(
      () => null,
      (e: Error) => e,
    );
    expect(err?.message).toBe('Postmark refused the message (HTTP 422, code 406).');
    const everything = JSON.stringify(logged) + String(err?.message);
    expect(everything).not.toContain('pat@example.org');
    expect(everything).not.toContain('123456');
    expect(everything).not.toContain('test-server-token');
    expect(logged[0]).toEqual({
      event: 'email_send_failed',
      fields: { provider: 'postmark', status: 422, errorCode: 406, toDomain: 'example.org' },
    });
  });

  it('warm() makes one authenticated request that sends nothing', async () => {
    fetchMock.mockResolvedValue(new Response('{}', { status: 200 }));
    await new PostmarkEmailProvider().warm();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.postmarkapp.com/server');
    expect(init.method).toBe('GET');
    expect(init.body).toBeUndefined();
    expect((init.headers as Record<string, string>)['X-Postmark-Server-Token']).toBe('test-server-token');
  });
});
