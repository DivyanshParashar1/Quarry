import type { EmailDraftGate } from '@quarry/plugin-sdk';
import { checkComposeText } from '../compose.js';
import { normalizeCompanyName } from '../normalize.js';

// The review gate every outreach mail passes before a person sees it: a port of the
// email-reviewer agent's checks (length, politeness, one clear motive and ask). Pure code;
// the LLM rewrite that follows a failure lives in `writer.ts`.

export const MIN_WORDS = 110;
export const MAX_WORDS = 170;
const HARD_MAX_WORDS = 185;
const MAX_SUBJECT_WORDS = 12;

/** Phrases that read as demanding, presumptuous, pushy or needy in a cold email. */
const IMPOLITE: RegExp[] = [
  /\byou (should|must|need to)\b/i,
  /\bi expect\b/i,
  /\bi demand\b/i,
  /\basap\b/i,
  /\bget back to me\b/i,
  /\breply (soon|asap|quickly)\b/i,
  /\bwhy (haven't|didn't) you\b/i,
  /\bi deserve\b/i,
  /\bobviously\b/i,
  /\bclearly you\b/i,
  /\bguarantee\b/i,
  /\bplease please\b/i,
  /\bdesperate\b/i,
  /\bbeg\b/i,
  /\bi'm the best\b/i,
  /\bno-brainer\b/i,
  /\bdon't miss\b/i,
  /\bfollowing up again\b/i,
];

/** Filler the reviewer's voice rules forbid. */
const FILLER: RegExp[] = [/\bi love what you('| a)re building\b/i, /\bi hope this (email|message) finds you well\b/i, /—/, /\p{Extended_Pictographic}/u];

/** A concrete ask: a short call, being considered, a pointer to the right person. */
const ASK = /\b\d+\s*min|\bchat\b|\bcall\b|\bpointer\b|\bright person\b|\bconsider(ed)? for\b|\binterview\b|\bconversation\b|\brefer/i;
const GREETING = /^\s*(hi|hello|dear|hey)\b/i;

export const wordCount = (text: string): number => text.split(/\s+/).filter(Boolean).length;

export interface GateInput {
  to: string;
  subject: string;
  body: string;
  /** The company the mail is for: the opening must say why it is writing to them. */
  companyName: string;
  attachmentCount: number;
}

/** Everything wrong with the mail, in plain words; `passed` when nothing is. */
export function checkDraft(m: GateInput): EmailDraftGate {
  const problems: string[] = [];
  const words = wordCount(m.body);
  if (words < MIN_WORDS) problems.push(`too short: ${words} words (need ${MIN_WORDS}-${MAX_WORDS})`);
  else if (words > HARD_MAX_WORDS) problems.push(`too long: ${words} words (need ${MIN_WORDS}-${MAX_WORDS})`);
  else if (words > MAX_WORDS) problems.push(`long: ${words} words (need ${MIN_WORDS}-${MAX_WORDS})`);
  if (!m.subject.trim()) problems.push('the subject is empty');
  else if (wordCount(m.subject) > MAX_SUBJECT_WORDS) problems.push(`the subject is over ${MAX_SUBJECT_WORDS} words`);

  if (!GREETING.test(m.body)) problems.push('no greeting with the person\'s name');
  if (!/\bthank/i.test(m.body)) problems.push('no thank-you');
  const rude = IMPOLITE.find((re) => re.test(m.body));
  if (rude) problems.push(`tone: "${rude.exec(m.body)![0]}" reads demanding`);
  const filler = FILLER.find((re) => re.test(m.body));
  if (filler) problems.push(`filler: "${filler.exec(m.body)![0]}" (no flattery, em dashes or emojis)`);

  const asks = (m.body.match(/\?/g) ?? []).length;
  if (asks !== 1) problems.push(`${asks} question marks: end with exactly one clear ask`);
  if (!ASK.test(m.body)) problems.push('no clear ask (a short call, being considered, or the right person)');
  const opening = normalizeCompanyName(m.body.trim().split(/\n\s*\n/).slice(0, 2).join(' '));
  if (!opening.includes(normalizeCompanyName(m.companyName))) problems.push(`the opening does not say why ${m.companyName}`);

  const { blocking, warnings } = checkComposeText({ to: m.to, subject: m.subject, body: m.body, attachmentCount: m.attachmentCount });
  problems.push(...blocking, ...warnings);
  return { passed: problems.length === 0, problems };
}
