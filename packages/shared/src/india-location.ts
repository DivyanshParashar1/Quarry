// Phase 25: Quarry is India-only. Decide whether a posting's locations put it in India.
//
//   india   — at least one location is in India (a city, state, "India", "IND", "Remote - India", …)
//   unclear — only remote / anywhere-style locations with no country (held for the user's review)
//   outside — everything else, including no location at all and placeless non-remote words like
//             "Hybrid", "In-Office", "Multiple Locations", "Distributed" (user decisions, 2026-11-16)

export type LocationScope = 'india' | 'unclear' | 'outside';

/** States and union territories. */
const STATES = [
  'andhra pradesh', 'arunachal pradesh', 'assam', 'bihar', 'chhattisgarh', 'goa', 'gujarat', 'haryana',
  'himachal pradesh', 'jharkhand', 'karnataka', 'kerala', 'madhya pradesh', 'maharashtra', 'manipur', 'meghalaya',
  'mizoram', 'nagaland', 'odisha', 'orissa', 'punjab', 'rajasthan', 'sikkim', 'tamil nadu', 'tamilnadu', 'telangana',
  'tripura', 'uttar pradesh', 'uttarakhand', 'uttaranchal', 'west bengal', 'andaman and nicobar', 'chandigarh',
  'dadra and nagar haveli', 'daman and diu', 'delhi', 'jammu and kashmir', 'jammu & kashmir', 'ladakh', 'lakshadweep',
  'puducherry', 'pondicherry',
];

/** Cities and their common spellings. Punjab is also a province of Pakistan; see PAKISTAN below. */
const CITIES = [
  'bengaluru', 'bangalore', 'banglore', 'mumbai', 'bombay', 'navi mumbai', 'thane', 'new delhi', 'delhi ncr', 'ncr',
  'gurugram', 'gurgaon', 'noida', 'greater noida', 'ghaziabad', 'faridabad', 'manesar', 'hyderabad', 'secunderabad',
  'chennai', 'madras', 'pune', 'kolkata', 'calcutta', 'ahmedabad', 'gandhinagar', 'gift city', 'vadodara', 'baroda',
  'surat', 'rajkot', 'kochi', 'cochin', 'ernakulam', 'thiruvananthapuram', 'trivandrum', 'kozhikode', 'calicut',
  'thrissur', 'technopark', 'infopark', 'jaipur', 'udaipur', 'jodhpur', 'mohali', 'panchkula', 'zirakpur', 'ludhiana',
  'amritsar', 'jalandhar', 'coimbatore', 'madurai', 'tiruchirappalli', 'trichy', 'vellore', 'hosur',
  'indore', 'bhopal', 'gwalior', 'jabalpur', 'nagpur', 'nashik', 'aurangabad', 'kolhapur', 'mysuru', 'mysore',
  'mangaluru', 'mangalore', 'hubli', 'hubballi', 'belagavi', 'belgaum', 'manipal', 'visakhapatnam', 'vizag',
  'vijayawada', 'guntur', 'tirupati', 'warangal', 'bhubaneswar', 'cuttack', 'lucknow', 'kanpur', 'varanasi',
  'prayagraj', 'allahabad', 'agra', 'meerut', 'dehradun', 'haridwar', 'roorkee', 'shimla', 'patna', 'ranchi',
  'jamshedpur', 'dhanbad', 'raipur', 'bhilai', 'guwahati', 'shillong', 'srinagar', 'jammu', 'goa', 'panaji',
  'margao', 'sonipat', 'kharagpur', 'durgapur', 'siliguri', 'whitefield', 'electronic city', 'hinjewadi',
  'hitec city', 'gachibowli', 'powai', 'andheri', 'vikhroli', 'okhla', 'sriperumbudur', 'tidel park',
];

/** "Hyderabad" is also a city in Sindh, Pakistan; "Punjab" a province. A Pakistani marker beats everything else. */
const PAKISTAN = /\b(pakistan|sindh|karachi|lahore|islamabad|rawalpindi)\b/;

/** Words that describe *how* or *where in general*, not a place. */
const GENERIC = new Set([
  'remote', 'remotely', 'friendly', 'first', 'only', 'anywhere', 'worldwide', 'global', 'globally', 'world',
  'travel', 'required', 'flexible', 'home', 'wfh', 'work', 'from', 'based', 'distributed', 'virtual', 'telecommute',
  'telecommuting', 'hybrid', 'office', 'onsite', 'site', 'and', 'the', 'location', 'locations',
  'any', 'apac', 'asia', 'asia pacific', 'pacific', 'time', 'zone', 'zones', 'timezone', 'timezones', 'ist',
  'full', 'fully', 'role', 'position', 'opportunity', 'multiple', 'select', 'various',
]);

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9&]+/g, ' ')
    .trim();

const phraseRe = (words: string[]) => new RegExp(`\\b(${words.map((w) => w.replace(/&/g, '\\&')).join('|')})\\b`);
const STATE_RE = phraseRe(STATES);
const CITY_RE = phraseRe(CITIES);
/** "India" as a word (not Indiana / Indianapolis) or the ISO-3 code. */
const COUNTRY_RE = /\b(india|bharat)\b/;
const COUNTRY_CODE_RE = /(^|[\s,/(-])IND($|[\s,/)-])/; // case-sensitive, checked on the raw string

/** True when one location string names a place in India. */
export function isIndiaLocation(location: string): boolean {
  if (COUNTRY_CODE_RE.test(location)) return true;
  const s = norm(location);
  if (!s) return false;
  if (PAKISTAN.test(s)) return false;
  if (COUNTRY_RE.test(s)) return true;
  return CITY_RE.test(s) || STATE_RE.test(s);
}

/** Only remote / anywhere-style words, nothing that names a place. */
function isGenericOnly(normalized: string): boolean {
  let s = ` ${normalized} `;
  for (const g of [...GENERIC].sort((a, b) => b.length - a.length)) s = s.replace(new RegExp(` ${g} `, 'g'), ' ').replace(new RegExp(` ${g} `, 'g'), ' ');
  return s.trim() === '';
}

/**
 * A location with no place in it, like "Remote", "Remote-Friendly (Travel-Required)", "Anywhere", "APAC".
 * An upper-case two-letter code is a place ("Remote - OR" is Oregon), except "IN", which may be India or Indiana.
 */
export function isPlacelessLocation(location: string): boolean {
  if (/\b(?!IN\b)[A-Z]{2}\b/.test(location)) return false;
  const s = norm(location).replace(/\bin\b/g, ' ').replace(/\bor\b/g, ' ').replace(/\bon\b/g, ' ').trim();
  return s !== '' && isGenericOnly(s);
}

/** Placeless words that could still mean "from India". APAC/Asia count: India is part of them. */
const REMOTE_WORD = /\b(remote|remotely|anywhere|worldwide|global|globally|wfh|telecommut\w*|apac|asia)\b/;

export function classifyLocationScope(locations: readonly string[], remotePolicy: string | null): LocationScope {
  const locs = locations.map((l) => l.trim()).filter(Boolean);
  if (locs.some(isIndiaLocation)) return 'india';
  if (!locs.length) return remotePolicy === 'remote' ? 'unclear' : 'outside';
  return locs.every(isPlacelessLocation) && locs.some((l) => REMOTE_WORD.test(norm(l))) ? 'unclear' : 'outside';
}

