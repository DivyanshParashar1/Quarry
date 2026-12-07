/**
 * Send pacing — when each scheduled mail actually goes out.
 *
 * Gmail's 500/day is a technical limit, not the one that matters. What gets a
 * personal account filtered is the *shape* of its sending: many mails inside a
 * minute, a burst at 03:00, four mails to one company's domain back to back, or
 * a jump from no cold mail at all to thirty a day. So every scheduled send gets
 * a slot inside a hard local-time window, on a random gap from the one before,
 * under per-hour / per-day / per-domain ceilings, with a warm-up ramp.
 *
 * Slots land on a `gridMinutes` grid because the user's Apps Script trigger
 * polls Gmail drafts every 5 minutes: a finer grid buys nothing, and the poll
 * itself adds 0–5 min of jitter on top, which helps.
 *
 * Pure and deterministic: no DB, no clock, injectable RNG. The caller passes in
 * what is already on the books (`existing`) and gets back one slot per mail.
 */

import type { AppConfig } from '@quarry/shared';

/** 1 = Monday … 7 = Sunday (ISO weekday numbering). */
export type IsoWeekday = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export interface PacingPolicy {
  /** IANA zone the window is expressed in, e.g. `Asia/Kolkata`. */
  timezone: string;
  /** Hard boundary, local `HH:MM`. Nothing is ever scheduled outside it. */
  windowLocal: [string, string];
  /** Allowed weekdays. */
  days: IsoWeekday[];
  /** Ceiling on mails per local day. */
  maxPerDay: number;
  /** Ceiling on mails in any rolling 60 minutes. */
  maxPerHour: number;
  /** Random gap between consecutive mails, in minutes [min, max]. */
  gapMinutes: [number, number];
  /** Ceiling on mails to one recipient domain per local day. */
  perDomainPerDay: number;
  /** Minimum gap between two mails to the same recipient domain, in minutes. */
  perDomainGapMinutes: number;
  /** Slots are rounded up to this many minutes. */
  gridMinutes: number;
  /**
   * Daily ceilings for the first sending days, lowest first; after the array
   * runs out, `maxPerDay` applies. Empty = no ramp.
   */
  warmupPerDay: number[];
  /** A slot is never less than this many minutes from now. */
  leadMinutes: number;
  /** How many days ahead a batch may spill before we give up. */
  maxDaysAhead: number;
}

export interface PlannedMail {
  /** Recipient address; only its domain is used. */
  to: string;
}

/** A mail already sent or already scheduled — it occupies capacity. */
export interface ExistingSend {
  at: Date;
  to: string;
  /** The Gmail account it went (or goes) out from; null for rows logged before multi-account. */
  from?: string | null;
}

export interface PacingSlot {
  to: string;
  /** Null when no slot fits inside `maxDaysAhead`. */
  at: Date | null;
  /** Why it could not be placed, when `at` is null. */
  reason?: string;
}

export interface PacingPlan {
  slots: PacingSlot[];
  /** Local dates (`YYYY-MM-DD`) the batch spread across. */
  days: string[];
  /** Set when at least one mail could not be placed. */
  unplaced: number;
}

const MINUTE = 60_000;

/**
 * Minutes to add to a UTC instant to get wall-clock time in `tz`.
 * `Intl` is the only timezone database available to us; no new dependency.
 */
export function tzOffsetMinutes(at: Date, tz: string): number {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const p: Record<string, number> = {};
  for (const { type, value } of f.formatToParts(at)) if (type !== 'literal') p[type] = Number(value);
  // `hour` comes back as 24 at midnight under hour12:false in some engines.
  const asUtc = Date.UTC(p.year!, p.month! - 1, p.day!, p.hour! % 24, p.minute!, p.second!);
  return Math.round((asUtc - at.getTime()) / MINUTE);
}

/** The local calendar date of `at` in `tz`, as `YYYY-MM-DD`. */
export function localDate(at: Date, tz: string): string {
  const shifted = new Date(at.getTime() + tzOffsetMinutes(at, tz) * MINUTE);
  return shifted.toISOString().slice(0, 10);
}

/** ISO weekday (1 = Mon) of a `YYYY-MM-DD` local date. */
export function isoWeekday(date: string): IsoWeekday {
  const [y, m, d] = date.split('-').map(Number);
  const dow = new Date(Date.UTC(y!, m! - 1, d!)).getUTCDay(); // 0 = Sun
  return (dow === 0 ? 7 : dow) as IsoWeekday;
}

/**
 * The UTC instant of local `date` at `HH:MM` in `tz`. Resolved in two passes
 * because the offset itself depends on the instant (DST boundaries).
 */
export function localTimeToUtc(date: string, hhmm: string, tz: string): Date {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mi] = hhmm.split(':').map(Number);
  const naive = Date.UTC(y!, m! - 1, d!, hh!, mi!);
  let guess = new Date(naive - tzOffsetMinutes(new Date(naive), tz) * MINUTE);
  guess = new Date(naive - tzOffsetMinutes(guess, tz) * MINUTE);
  return guess;
}

/** `YYYY-MM-DD` one day later. */
function nextDate(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y!, m! - 1, d!) + 86_400_000).toISOString().slice(0, 10);
}

function ceilToGrid(at: Date, gridMinutes: number): Date {
  const step = Math.max(1, gridMinutes) * MINUTE;
  return new Date(Math.ceil(at.getTime() / step) * step);
}

/** Lowercased domain of an address; `''` when it has no `@`. */
export function domainOf(address: string): string {
  const at = address.lastIndexOf('@');
  return at < 0 ? '' : address.slice(at + 1).trim().toLowerCase();
}

/** The ceiling for a day, given how many sending days came before it. */
export function dailyCap(policy: PacingPolicy, sendingDaysSoFar: number): number {
  const ramp = policy.warmupPerDay;
  if (sendingDaysSoFar >= ramp.length) return policy.maxPerDay;
  return Math.min(policy.maxPerDay, ramp[sendingDaysSoFar] ?? policy.maxPerDay);
}

/**
 * Assign a send slot to each mail.
 *
 * Mails keep their given order, so the first recipient gets the earliest slot.
 * `existing` (already sent or already scheduled from the same sending account)
 * counts against every ceiling, which is what stops two separately-scheduled
 * batches from colliding. `existingOtherSenders` (mail from the user's other
 * Gmail accounts) counts only against the recipient-domain rules: the sender's
 * own hourly / daily / gap ceilings are per account, but a company should never
 * see more than `perDomainPerDay` mails a day from the user, whichever account.
 */
export function planSendSlots(input: {
  mails: PlannedMail[];
  now: Date;
  policy: PacingPolicy;
  existing?: ExistingSend[];
  /** Mail from the user's other sending accounts: recipient-domain rules only. */
  existingOtherSenders?: ExistingSend[];
  /**
   * Distinct local days this account has already sent on, for the warm-up ramp.
   * Omit and it is derived from `existing`.
   */
  sendingDaysSoFar?: number;
  random?: () => number;
}): PacingPlan {
  const { mails, now, policy } = input;
  const rnd = input.random ?? Math.random;
  const tz = policy.timezone;
  const existing = (input.existing ?? []).map((e) => ({ at: e.at, domain: domainOf(e.to) }));
  const others = (input.existingOtherSenders ?? []).map((e) => ({ at: e.at, domain: domainOf(e.to) }));

  const priorDays = new Set(existing.map((e) => localDate(e.at, tz)));
  const sendingDaysSoFar = input.sendingDaysSoFar ?? priorDays.size;

  // Everything this sender has placed so far, existing plus what this call assigns.
  const taken: { at: Date; domain: string }[] = [...existing];
  // Plus the other accounts' mail, for the per-domain rules.
  const takenAll: { at: Date; domain: string }[] = [...existing, ...others];
  const slots: PacingSlot[] = [];
  const usedDays = new Set<string>();

  const countOnDay = (date: string) => taken.filter((t) => localDate(t.at, tz) === date).length;
  /**
   * Would adding `at` put more than `maxPerHour` into some rolling 60-minute
   * window? Checking only the window centred on the candidate is not enough:
   * a new slot also fills up the windows of the slots before it. Adding `at`
   * can only affect windows that contain it, and every member of such a window
   * is within 120 min of `at`, so that is all we need to look at.
   */
  const hourlyOk = (at: Date) => {
    const t0 = at.getTime();
    const near = taken.map((t) => t.at.getTime()).filter((t) => Math.abs(t - t0) <= 120 * MINUTE);
    near.push(t0);
    for (const start of near) {
      let n = 0;
      for (const t of near) if (t >= start && t < start + 60 * MINUTE) n++;
      if (n > policy.maxPerHour) return false;
    }
    return true;
  };
  const countDomainOnDay = (date: string, domain: string) =>
    takenAll.filter((t) => t.domain === domain && localDate(t.at, tz) === date).length;
  /**
   * Any mail at all (existing or placed in this call) closer than the minimum
   * gap. Without this, a second batch could land on the same 5-minute grid
   * point as an already-queued mail from another batch — only the hourly
   * ceiling was checked against `existing`.
   */
  const tooCloseToAny = (at: Date) =>
    taken.some((t) => Math.abs(t.at.getTime() - at.getTime()) < gapLo * MINUTE);
  const tooCloseToDomain = (at: Date, domain: string) =>
    domain !== '' &&
    takenAll.some((t) => t.domain === domain && Math.abs(t.at.getTime() - at.getTime()) < policy.perDomainGapMinutes * MINUTE);

  const [gapLo, gapHi] = policy.gapMinutes;
  const earliest = new Date(now.getTime() + policy.leadMinutes * MINUTE);
  let date = localDate(earliest, tz);
  const lastDate = localDate(new Date(earliest.getTime() + policy.maxDaysAhead * 86_400_000), tz);
  let cursor: Date | null = null; // last slot placed, for the random gap

  for (const mail of mails) {
    const domain = domainOf(mail.to);
    let placed: Date | null = null;
    let reason = 'no slot inside the sending window';

    while (placed === null && date <= lastDate) {
      if (!policy.days.includes(isoWeekday(date))) {
        date = nextDate(date);
        cursor = null;
        continue;
      }
      const open = localTimeToUtc(date, policy.windowLocal[0], tz);
      const close = localTimeToUtc(date, policy.windowLocal[1], tz);
      // Warm-up counts the sending days that come strictly before this one.
      const newDaysBefore = [...usedDays].filter((d) => !priorDays.has(d) && d < date).length;
      const cap = dailyCap(policy, sendingDaysSoFar + newDaysBefore);

      if (countOnDay(date) >= cap) {
        reason = `daily cap of ${cap} reached`;
        date = nextDate(date);
        cursor = null;
        continue;
      }

      // First slot of a day starts at the window edge; later ones a random gap on.
      const gap = (gapLo + rnd() * (gapHi - gapLo)) * MINUTE;
      let at = ceilToGrid(
        cursor && cursor.getTime() + gap > open.getTime() ? new Date(cursor.getTime() + gap) : open,
        policy.gridMinutes,
      );
      if (at < earliest) at = ceilToGrid(earliest, policy.gridMinutes);

      // Nudge forward on the grid while an hourly or same-domain rule bites.
      const unconstrained = at.getTime();
      let guard = 0;
      while (
        at <= close &&
        guard++ < 2000 &&
        (!hourlyOk(at) ||
          tooCloseToAny(at) ||
          tooCloseToDomain(at, domain) ||
          countDomainOnDay(date, domain) >= policy.perDomainPerDay)
      ) {
        if (countDomainOnDay(date, domain) >= policy.perDomainPerDay) {
          at = new Date(close.getTime() + MINUTE); // this domain is done for the day
          break;
        }
        at = new Date(at.getTime() + policy.gridMinutes * MINUTE);
      }

      // A slot the rules pushed sits exactly on the constraint boundary — for
      // one company, exactly `perDomainGapMinutes` after the previous mail, a
      // dead-regular interval, which is the very pattern we're avoiding. Push
      // it a random few grid steps further wherever that stays legal. Slots the
      // rules did not move already carry a random gap, so they are left alone.
      if (at <= close && at.getTime() !== unconstrained) {
        const steps = Math.floor(rnd() * ((gapHi - gapLo) / policy.gridMinutes + 1));
        for (let k = steps; k > 0; k--) {
          const cand = new Date(at.getTime() + k * policy.gridMinutes * MINUTE);
          if (cand <= close && hourlyOk(cand) && !tooCloseToAny(cand) && !tooCloseToDomain(cand, domain)) {
            at = cand;
            break;
          }
        }
      }

      if (at > close) {
        reason = countDomainOnDay(date, domain) >= policy.perDomainPerDay
          ? `${policy.perDomainPerDay} mails to ${domain} already scheduled for ${date}`
          : 'the sending window closed';
        date = nextDate(date);
        cursor = null;
        continue;
      }
      placed = at;
    }

    if (placed) {
      taken.push({ at: placed, domain });
      takenAll.push({ at: placed, domain });
      usedDays.add(localDate(placed, tz));
      cursor = placed;
      slots.push({ to: mail.to, at: placed });
    } else {
      slots.push({ to: mail.to, at: null, reason });
    }
  }

  return {
    slots,
    days: [...usedDays].sort(),
    unplaced: slots.filter((s) => s.at === null).length,
  };
}

/** Is `at` on an allowed day, inside the local window? */
export function inWindow(at: Date, policy: PacingPolicy): boolean {
  const date = localDate(at, policy.timezone);
  if (!policy.days.includes(isoWeekday(date))) return false;
  return at >= localTimeToUtc(date, policy.windowLocal[0], policy.timezone) && at <= localTimeToUtc(date, policy.windowLocal[1], policy.timezone);
}

/**
 * The next instant at or after `at` that falls inside the window. Used by the
 * fan-out loop to park itself until the window opens instead of sending at 02:00.
 */
export function nextWindowOpen(at: Date, policy: PacingPolicy): Date {
  let date = localDate(at, policy.timezone);
  for (let i = 0; i <= 14; i++) {
    if (policy.days.includes(isoWeekday(date))) {
      const open = localTimeToUtc(date, policy.windowLocal[0], policy.timezone);
      const close = localTimeToUtc(date, policy.windowLocal[1], policy.timezone);
      if (at <= open) return open;
      if (at <= close) return at;
    }
    date = nextDate(date);
  }
  return at;
}

/** A one-line, human-readable summary of a plan, for the UI and the CLI. */
export function describePlan(plan: PacingPlan, tz: string): string {
  const placed = plan.slots.filter((s) => s.at !== null);
  if (!placed.length) return 'nothing could be scheduled';
  const fmt = new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
  const times = placed.map((s) => fmt.format(s.at!)).join(', ');
  const tail = plan.unplaced ? ` (${plan.unplaced} could not be placed)` : '';
  return `${placed.length} mail${placed.length === 1 ? '' : 's'}: ${times}${tail}`;
}

/** The pacing policy out of app config, shaped for `planSendSlots`. */
export function pacingPolicyFrom(policy: AppConfig['outreach']): PacingPolicy {
  const p = policy.pacing;
  return {
    timezone: p.timezone,
    windowLocal: p.windowLocal,
    days: p.days as IsoWeekday[],
    maxPerDay: p.maxPerDay,
    maxPerHour: p.maxPerHour,
    gapMinutes: p.gapMinutes,
    perDomainPerDay: p.perDomainPerDay,
    perDomainGapMinutes: p.perDomainGapMinutes,
    gridMinutes: p.gridMinutes,
    warmupPerDay: p.warmupPerDay,
    leadMinutes: p.leadMinutes,
    maxDaysAhead: p.maxDaysAhead,
  };
}

/**
 * Split what is on the books by sending account: mail from `sender` (all
 * ceilings) vs. mail from the user's other accounts (recipient-domain rules
 * only). A row with no recorded sender predates multi-account and counts as
 * `defaultSender`'s. With no `sender` known, everything counts as the same
 * sender (the single-account behaviour).
 */
export function splitBySender(
  existing: ExistingSend[],
  sender: string | null | undefined,
  defaultSender: string | null | undefined,
): { existing: ExistingSend[]; existingOtherSenders: ExistingSend[] } {
  if (!sender) return { existing, existingOtherSenders: [] };
  const s = sender.trim().toLowerCase();
  const own: ExistingSend[] = [];
  const other: ExistingSend[] = [];
  for (const e of existing) {
    const from = (e.from ?? defaultSender ?? sender).trim().toLowerCase();
    (from === s ? own : other).push(e);
  }
  return { existing: own, existingOtherSenders: other };
}
