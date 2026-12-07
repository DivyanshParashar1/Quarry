import { describe, expect, it } from 'vitest';
import type { SentEmail } from '../api/sent';
import {
  clockTime,
  dayAndTime,
  emailTime,
  isSameDay,
  kindLabel,
  kindOf,
  matchesSentFilter,
  nextStep,
} from './sent';

const mail = (over: Partial<SentEmail> = {}): SentEmail => ({
  id: '1',
  status: 'sent',
  fromAddress: 'me@x.co',
  toAddress: 'a@b.co',
  toName: 'Ann',
  subject: 's',
  attachments: [],
  scheduledFor: null,
  sentAt: '2026-12-07T04:00:00Z',
  createdAt: '2026-12-07T03:00:00Z',
  contactName: 'Ann',
  companyName: 'Acme',
  threadState: null,
  repliedAt: null,
  ...over,
});

describe('status', () => {
  it('replied wins over sent', () => {
    expect(kindOf(mail({ threadState: 'replied' }))).toBe('replied');
    expect(kindOf(mail({ repliedAt: '2026-12-08T00:00:00Z' }))).toBe('replied');
    expect(kindLabel(kindOf(mail({ status: 'dry_run' })))).toBe('Dry run');
  });
  it('filters, with replied mails only under Replied', () => {
    const replied = mail({ threadState: 'replied' });
    expect(matchesSentFilter(replied, 'replied')).toBe(true);
    expect(matchesSentFilter(replied, 'sent')).toBe(false);
    expect(matchesSentFilter(mail(), 'sent')).toBe(true);
    expect(matchesSentFilter(mail({ status: 'bounced' }), 'bounced')).toBe(true);
    expect(matchesSentFilter(mail({ status: 'scheduled' }), 'all')).toBe(true);
  });
  it('says what happens next', () => {
    expect(nextStep(mail({ status: 'bounced' }))).toBe('Find a new address');
    expect(nextStep(mail({ threadState: 'replied' }))).toBe('Reply to them');
    expect(nextStep(mail())).toBe('None yet');
  });
});

describe('time', () => {
  it('prefers the send time, then the slot, then creation', () => {
    expect(emailTime(mail())).toBe('2026-12-07T04:00:00Z');
    expect(emailTime(mail({ sentAt: null, scheduledFor: '2026-12-08T05:00:00Z' }))).toBe(
      '2026-12-08T05:00:00Z',
    );
    expect(emailTime(mail({ sentAt: null }))).toBe('2026-12-07T03:00:00Z');
  });
  it('formats in the given zone', () => {
    expect(clockTime('2026-12-07T04:00:00Z', 'Asia/Kolkata')).toBe('09:30');
    expect(dayAndTime('2026-12-07T04:00:00Z', 'Asia/Kolkata')).toBe('Mon 09:30');
  });
  it('compares days in the zone, not in UTC', () => {
    const lateIst = '2026-12-07T20:00:00Z'; // 01:30 on the 8th in Kolkata
    expect(isSameDay(lateIst, new Date('2026-12-08T05:00:00Z'), 'Asia/Kolkata')).toBe(true);
    expect(isSameDay(lateIst, new Date('2026-12-07T05:00:00Z'), 'Asia/Kolkata')).toBe(false);
  });
});
