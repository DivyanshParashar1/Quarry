import { describe, expect, it } from 'vitest';
import { bounceInfo, classifyGmailMessage } from './bounce.js';

const msg = (headers: Record<string, string>, snippet = '') => ({ headers, snippet });
const GMAIL_DSN = {
  from: 'Mail Delivery Subsystem <mailer-daemon@googlemail.com>',
  subject: 'Delivery Status Notification (Failure)',
};

describe('bounce classification (DSN headers)', () => {
  it('classifies like the Gmail tracker', () => {
    expect(classifyGmailMessage(msg(GMAIL_DSN))).toBe('bounce');
    expect(
      classifyGmailMessage(
        msg({ from: 'x@acme.com', subject: 'hi', 'x-failed-recipients': 'a@acme.com' }),
      ),
    ).toBe('bounce');
    expect(
      classifyGmailMessage(msg({ from: 'Jane <jane@acme.com>', subject: 'Re: delivery failed?' })),
    ).toBe('reply');
    expect(
      classifyGmailMessage(msg({ from: 'Jane <jane@acme.com>', subject: 'Automatic reply: hi' })),
    ).toBe('auto_reply');
  });

  it('Gmail "Address not found": failed recipients from X-Failed-Recipients, short reason', () => {
    const info = bounceInfo(
      msg(
        { ...GMAIL_DSN, 'x-failed-recipients': 'Talent@Acme.com' },
        "Address not found Your message wasn't delivered to talent@acme.com because the address couldn't be found",
      ),
    );
    expect(info).toEqual({ failedRecipients: ['talent@acme.com'], reason: 'Address not found' });
  });

  it('"Message not delivered" and several failed recipients', () => {
    const info = bounceInfo(
      msg(
        { ...GMAIL_DSN, 'x-failed-recipients': 'a@x.com, <b@y.com>' },
        'Message not delivered There was a problem delivering your message',
      ),
    );
    expect(info).toEqual({
      failedRecipients: ['a@x.com', 'b@y.com'],
      reason: 'Message not delivered',
    });
  });

  it('a remote postmaster NDR without X-Failed-Recipients is still a bounce, with no recipients to match on', () => {
    expect(
      bounceInfo(
        msg(
          { from: 'postmaster@acme.com', subject: 'Undeliverable: Engineering intern' },
          'Delivery has failed to these recipients',
        ),
      ),
    ).toEqual({
      failedRecipients: [],
      reason: 'Message not delivered',
    });
  });

  it('delay notices, replies and auto-replies are not bounces', () => {
    expect(
      bounceInfo(
        msg(
          { ...GMAIL_DSN, subject: 'Delivery Status Notification (Delay)' },
          'Delivery incomplete There was a temporary problem delivering your message',
        ),
      ),
    ).toBeNull();
    expect(
      bounceInfo(msg({ from: 'Jane <jane@acme.com>', subject: 'Re: hi' }, 'Thanks, I got it')),
    ).toBeNull();
    expect(bounceInfo(msg({ from: 'Jane <jane@acme.com>', subject: 'Out of office' }))).toBeNull();
  });
});
