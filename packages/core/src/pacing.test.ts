import { describe, expect, it } from 'vitest';
import { dailyCap, domainOf, isoWeekday, localDate, localTimeToUtc, planSendSlots, splitBySender, tzOffsetMinutes, type ExistingSend, type PacingPolicy } from './pacing.js';

const TZ = 'Asia/Kolkata';

/** The config defaults the user approved on 2026-11-17. */
const policy: PacingPolicy = {
  timezone: TZ,
  windowLocal: ['09:30', '18:30'],
  days: [1, 2, 3, 4, 5],
  maxPerDay: 30,
  maxPerHour: 5,
  gapMinutes: [8, 24],
  perDomainPerDay: 3,
  perDomainGapMinutes: 45,
  gridMinutes: 5,
  warmupPerDay: [],
  leadMinutes: 10,
  maxDaysAhead: 7,
};

/** Deterministic RNG so a failure is reproducible. */
function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const mails = (n: number, domain = 'example.com') => Array.from({ length: n }, (_, i) => ({ to: `p${i}@${domain}` }));
/** Local HH:MM of a slot, in the policy's zone. */
const hhmm = (at: Date) => new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(at);
/** 2026-11-16 is a Monday; 08:00 local is before the window opens. */
const monday8am = localTimeToUtc('2026-11-16', '08:00', TZ);

describe('timezone helpers', () => {
  it('reads the offset out of Intl rather than a dependency', () => {
    expect(tzOffsetMinutes(monday8am, TZ)).toBe(330); // IST = UTC+5:30
    expect(tzOffsetMinutes(monday8am, 'UTC')).toBe(0);
  });

  it('round-trips a local wall-clock time', () => {
    const at = localTimeToUtc('2026-11-16', '09:30', TZ);
    expect(at.toISOString()).toBe('2026-11-16T04:00:00.000Z');
    expect(localDate(at, TZ)).toBe('2026-11-16');
    expect(hhmm(at)).toBe('09:30');
  });

  it('numbers weekdays ISO-style and reads a domain', () => {
    expect(isoWeekday('2026-11-16')).toBe(1);
    expect(isoWeekday('2026-11-22')).toBe(7);
    expect(domainOf('A.Person@Stripe.COM')).toBe('stripe.com');
    expect(domainOf('not-an-address')).toBe('');
  });
});

describe('planSendSlots — the hard boundary', () => {
  it('never schedules outside the window, and lands on the 5-minute grid', () => {
    for (const seed of [1, 7, 99, 12345]) {
      const plan = planSendSlots({ mails: mails(12, 'a.com'), now: monday8am, policy, random: seeded(seed) });
      expect(plan.unplaced).toBe(0);
      for (const s of plan.slots) {
        const t = hhmm(s.at!);
        expect(t >= '09:30' && t <= '18:30').toBe(true);
        expect(s.at!.getTime() % (5 * 60_000)).toBe(0);
      }
    }
  });

  it('keeps every gap inside the random band', () => {
    const plan = planSendSlots({ mails: mails(10, 'a.com'), now: monday8am, policy: { ...policy, perDomainPerDay: 99, perDomainGapMinutes: 0 }, random: seeded(3) });
    const times = plan.slots.map((s) => s.at!.getTime()).sort((a, b) => a - b);
    for (let i = 1; i < times.length; i++) {
      const gap = (times[i]! - times[i - 1]!) / 60_000;
      expect(gap).toBeGreaterThanOrEqual(8);
      expect(gap).toBeLessThanOrEqual(24 + 5); // +1 grid step from rounding up
    }
  });

  it('respects the lead time — nothing goes out in the next few minutes', () => {
    const during = localTimeToUtc('2026-11-16', '14:00', TZ);
    const plan = planSendSlots({ mails: mails(3, 'a.com'), now: during, policy, random: seeded(5) });
    for (const s of plan.slots) expect(s.at!.getTime()).toBeGreaterThanOrEqual(during.getTime() + 10 * 60_000);
  });

  it('skips the weekend', () => {
    const friday = localTimeToUtc('2026-11-20', '17:45', TZ);
    const plan = planSendSlots({ mails: mails(8, 'a.com'), now: friday, policy, random: seeded(11) });
    const days = [...new Set(plan.slots.filter((s) => s.at).map((s) => localDate(s.at!, TZ)))];
    expect(days).not.toContain('2026-11-21'); // Saturday
    expect(days).not.toContain('2026-11-22'); // Sunday
    expect(days).toContain('2026-11-23'); // rolls to Monday
  });
});

describe('planSendSlots — the ceilings', () => {
  it('never puts more than maxPerHour in any rolling hour', () => {
    const plan = planSendSlots({ mails: mails(20, 'a.com'), now: monday8am, policy: { ...policy, perDomainPerDay: 99, perDomainGapMinutes: 0 }, random: seeded(21) });
    const times = plan.slots.filter((s) => s.at).map((s) => s.at!.getTime());
    // Every rolling 60-minute window, anchored at each slot, not just centred.
    for (const start of times) {
      const inHour = times.filter((o) => o >= start && o < start + 60 * 60_000).length;
      expect(inHour).toBeLessThanOrEqual(5);
    }
  });

  it('caps one company domain per day and spaces those mails out', () => {
    // Five roles at one company: 3 go today, the rest roll to the next weekday.
    const plan = planSendSlots({ mails: mails(5, 'stripe.com'), now: monday8am, policy, random: seeded(4) });
    expect(plan.unplaced).toBe(0);
    const byDay = new Map<string, Date[]>();
    for (const s of plan.slots) {
      const d = localDate(s.at!, TZ);
      byDay.set(d, [...(byDay.get(d) ?? []), s.at!]);
    }
    expect([...byDay.keys()].sort()).toEqual(['2026-11-16', '2026-11-17']);
    for (const [, times] of byDay) {
      expect(times.length).toBeLessThanOrEqual(3);
      const sorted = times.map((t) => t.getTime()).sort((a, b) => a - b);
      for (let i = 1; i < sorted.length; i++) expect((sorted[i]! - sorted[i - 1]!) / 60_000).toBeGreaterThanOrEqual(45);
    }
  });

  it('counts what is already sent or scheduled against the same ceilings', () => {
    const existing = [0, 1, 2].map((i) => ({ at: localTimeToUtc('2026-11-16', `1${i}:00`, TZ), to: `x${i}@stripe.com` }));
    const plan = planSendSlots({ mails: mails(1, 'stripe.com'), now: monday8am, policy, existing, random: seeded(8) });
    // stripe.com is used up for Monday, so this one waits for Tuesday.
    expect(localDate(plan.slots[0]!.at!, TZ)).toBe('2026-11-17');
  });

  it('keeps the minimum gap from mail another batch already queued', () => {
    // An earlier batch holds 09:30 and 09:45; a new batch must not land on (or within 8 min of) either.
    const existing = ['09:30', '09:45'].map((t, i) => ({ at: localTimeToUtc('2026-11-16', t, TZ), to: `x${i}@other${i}.com` }));
    for (let seed = 1; seed <= 20; seed++) {
      const plan = planSendSlots({ mails: mails(6, 'fresh.com').map((m, i) => ({ to: `p${i}@d${i}.com` })), now: monday8am, policy, existing, random: seeded(seed) });
      const all = [...existing.map((e) => e.at.getTime()), ...plan.slots.map((s) => s.at!.getTime())].sort((a, b) => a - b);
      for (let i = 1; i < all.length; i++) expect((all[i]! - all[i - 1]!) / 60_000).toBeGreaterThanOrEqual(8);
    }
  });

  it('applies the warm-up ramp to the first sending days', () => {
    const warm: PacingPolicy = { ...policy, warmupPerDay: [2, 3], perDomainPerDay: 99, perDomainGapMinutes: 0 };
    expect(dailyCap(warm, 0)).toBe(2);
    expect(dailyCap(warm, 1)).toBe(3);
    expect(dailyCap(warm, 2)).toBe(30); // ramp done, full cap
    const plan = planSendSlots({ mails: mails(6, 'a.com'), now: monday8am, policy: warm, sendingDaysSoFar: 0, random: seeded(2) });
    const perDay = new Map<string, number>();
    for (const s of plan.slots.filter((x) => x.at)) {
      const d = localDate(s.at!, TZ);
      perDay.set(d, (perDay.get(d) ?? 0) + 1);
    }
    expect(perDay.get('2026-11-16')).toBe(2);
    expect(perDay.get('2026-11-17')).toBe(3);
  });

  it('refuses the overflow instead of cramming it in', () => {
    const tight: PacingPolicy = { ...policy, maxDaysAhead: 0, perDomainPerDay: 99, perDomainGapMinutes: 0 };
    const plan = planSendSlots({ mails: mails(40, 'a.com'), now: monday8am, policy: tight, random: seeded(6) });
    expect(plan.unplaced).toBeGreaterThan(0);
    const unplaced = plan.slots.filter((s) => s.at === null);
    expect(unplaced[0]!.reason).toBeTruthy();
    // Nothing that *was* placed broke the window.
    for (const s of plan.slots.filter((x) => x.at)) expect(hhmm(s.at!) <= '18:30').toBe(true);
  });
});

describe('planSendSlots — same-company mails are not on a regular interval', () => {
  it('does not place every same-domain mail exactly perDomainGapMinutes apart', () => {
    // The domain gap is a minimum, not a metronome: across seeds the intervals
    // between mails to one company must vary, not sit on 45 min every time.
    const gaps = new Set<number>();
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const plan = planSendSlots({ mails: mails(3, 'stripe.com'), now: monday8am, policy: { ...policy, perDomainPerDay: 3 }, random: seeded(seed) });
      const t = plan.slots.filter((s) => s.at).map((s) => s.at!.getTime()).sort((a, b) => a - b);
      for (let i = 1; i < t.length; i++) {
        const g = (t[i]! - t[i - 1]!) / 60_000;
        expect(g).toBeGreaterThanOrEqual(45); // the minimum still holds
        gaps.add(g);
      }
    }
    expect(gaps.size).toBeGreaterThan(1);
  });
});

describe('several sending accounts', () => {
  const day = (at: Date | null) => (at ? localDate(at, TZ) : null);
  const plan = (existing: ExistingSend[], sender: string, mailsFor: { to: string }[], p: PacingPolicy = policy) =>
    planSendSlots({ mails: mailsFor, now: monday8am, policy: p, ...splitBySender(existing, sender, 'one@gmail.com'), random: seeded(3) });
  /** What account one already has queued today, as `existing` rows. */
  const booked = (from: string | null, slots: Array<{ at: Date | null; to: string }>): ExistingSend[] => slots.map((s) => ({ at: s.at!, to: s.to, from }));

  it('each account gets its own maxPerDay (and hourly / gap ceilings)', () => {
    const small = { ...policy, maxPerDay: 4 };
    const many = Array.from({ length: 4 }, (_, i) => ({ to: `p${i}@d${i}.com` }));
    const first = plan([], 'one@gmail.com', many, small);
    expect(first.slots.every((s) => day(s.at) === '2026-11-16')).toBe(true);
    const existing = booked('one@gmail.com', first.slots);
    // Account one is full today: its next mail rolls to Tuesday.
    expect(day(plan(existing, 'one@gmail.com', [{ to: 'x@other.com' }], small).slots[0]!.at)).toBe('2026-11-17');
    // Account two has its own four today, and may even share account one's times.
    const second = plan(existing, 'two@gmail.com', Array.from({ length: 4 }, (_, i) => ({ to: `q${i}@e${i}.com` })), small);
    expect(second.slots.every((s) => day(s.at) === '2026-11-16')).toBe(true);
  });

  it('a company domain is still capped at perDomainPerDay across accounts', () => {
    const first = plan([], 'one@gmail.com', [{ to: 'a@acme.com' }, { to: 'b@acme.com' }]);
    const existing = booked('one@gmail.com', first.slots);
    const second = plan(existing, 'two@gmail.com', [{ to: 'c@acme.com' }, { to: 'd@acme.com' }]);
    // 2 from account one + 1 from account two today; the 4th rolls over.
    expect(second.slots.map((s) => day(s.at))).toEqual(['2026-11-16', '2026-11-17']);
    // And ≥45 min from account one's acme mails.
    const acmeToday = [...first.slots, second.slots[0]!].map((s) => s.at!.getTime()).sort((a, b) => a - b);
    for (let i = 1; i < acmeToday.length; i++) expect(acmeToday[i]! - acmeToday[i - 1]!).toBeGreaterThanOrEqual(45 * 60_000);
  });

  it('a row with no recorded sender (before multi-account) counts as the default account', () => {
    const small = { ...policy, maxPerDay: 2 };
    const legacy = booked(null, plan([], 'one@gmail.com', [{ to: 'a@x.com' }, { to: 'b@y.com' }], small).slots);
    expect(splitBySender(legacy, 'one@gmail.com', 'one@gmail.com').existing).toHaveLength(2);
    expect(splitBySender(legacy, 'two@gmail.com', 'one@gmail.com').existingOtherSenders).toHaveLength(2);
    expect(day(plan(legacy, 'ONE@gmail.com', [{ to: 'c@z.com' }], small).slots[0]!.at)).toBe('2026-11-17');
    expect(day(plan(legacy, 'two@gmail.com', [{ to: 'c@z.com' }], small).slots[0]!.at)).toBe('2026-11-16');
    // No sender known (no Gmail): everything counts, as before.
    expect(splitBySender(legacy, null, null).existing).toHaveLength(2);
  });
});
