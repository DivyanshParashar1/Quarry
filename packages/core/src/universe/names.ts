// Phase 26: company names. Registered names are upper-case legal names ("GOOGLE INDIA PRIVATE
// LIMITED"); lists use brands ("Google"). These helpers turn one into something comparable
// with the other.

const LEGAL_SUFFIX_RE =
  /\b(private|pvt|limited|ltd|llp|l l p|opc|one person company|incorporated|inc|plc|gmbh|ag|s a|sa|bv|b v|nv|pte|pty|llc|l l c|co)\b/g;

/** Words that describe a company rather than name it. Dropped from match keys only. */
const DESCRIPTORS = new Set([
  'india', 'indian', 'technologies', 'technology', 'tech', 'software', 'softwares', 'services', 'service', 'solutions',
  'solution', 'systems', 'system', 'labs', 'lab', 'digital', 'global', 'consulting', 'consultancy', 'consultants',
  'infotech', 'infosystems', 'corporation', 'corp', 'company', 'group', 'the', 'and', 'ventures',
  'innovations', 'networks', 'internet', 'online', 'enterprises', 'enterprise', 'international', 'holdings',
  'centre', 'center', 'development', 'products', 'platforms', 'it', 'com', 'ai', 'analytics',
]);

/** First words that say nothing about the brand ("The", "Shree", "New"). */
const GENERIC_FIRST = new Set([
  'the', 'shri', 'shree', 'sri', 'sree', 'm', 's', 'new', 'india', 'indian', 'bharat', 'global', 'national',
  'international', 'united', 'universal', 'first', 'royal', 'super', 'star', 'great', 'om', 'jai', 'maa',
]);

const ACRONYMS = new Set(['ibm', 'sap', 'hcl', 'tcs', 'ey', 'kpmg', 'pwc', 'hp', 'hsbc', 'ubs', 'bny', 'jp', 'lti', 'ltimindtree', 'nxp', 'amd', 'arm', 'abb', 'ge', 'bp', 'dbs', 'ocbc', 'ai', 'it', 'ltd', 'llp', 'usa', 'uk', 'nec', 'ntt', 'lg', 'bmw', 'zf', 'ptc', 'sas']);

/** lower-case, ascii, words separated by single spaces ("Amazon.com, Inc." → "amazon com inc"). */
export function normName(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Legal name minus legal-form words and a trailing "India" ("GOOGLE INDIA PRIVATE LIMITED" → "google"). */
export function cleanName(legal: string): string {
  let s = normName(legal).replace(LEGAL_SUFFIX_RE, ' ').replace(/\s+/g, ' ').trim();
  s = s.replace(/(\s+india)+$/, '').trim();
  return s || normName(legal);
}

/** Brand-level comparison key: descriptors dropped ("Razorpay Software Pvt Ltd" and "Razorpay" → "razorpay"). */
export function matchKey(name: string): string {
  const words = cleanName(name).split(' ').filter((w) => w && !DESCRIPTORS.has(w));
  return words.join(' ') || cleanName(name);
}

/** First brand word of a name, or null when it is generic or too short to identify a company. */
export function leadingToken(name: string): string | null {
  const words = cleanName(name).split(' ').filter(Boolean);
  while (words.length && GENERIC_FIRST.has(words[0]!)) words.shift();
  const t = words[0];
  return t && t.length >= 3 && !/^\d+$/.test(t) ? t : null;
}

function titleWord(w: string): string {
  if (ACRONYMS.has(w) || (w.length <= 3 && !/[aeiou]/.test(w))) return w.toUpperCase();
  return w.charAt(0).toUpperCase() + w.slice(1);
}

/** Readable name from a legal name ("MICROSOFT CORPORATION (INDIA) PRIVATE LIMITED" → "Microsoft Corporation"). */
export function displayName(legal: string): string {
  const original = legal.trim();
  // Keep mixed-case names as written (lists, Wikidata); only re-case ALL-CAPS registry names.
  if (original !== original.toUpperCase()) {
    const stripped = original
      .replace(/\s*\((india|opc)\)\s*/gi, ' ')
      .replace(/[,.]?\s*\b(private|pvt\.?|limited|ltd\.?|llp|opc)\b\.?/gi, ' ')
      .replace(/\s+/g, ' ')
      .replace(/\s+india$/i, '')
      .trim();
    return stripped || original;
  }
  return cleanName(original).split(' ').map(titleWord).join(' ');
}

const CITY_ALIASES: Record<string, string> = {
  bangalore: 'Bengaluru', bengaluru: 'Bengaluru', 'bangalore urban': 'Bengaluru', 'bengaluru urban': 'Bengaluru',
  'bangalore rural': 'Bengaluru', banglore: 'Bengaluru', gurgaon: 'Gurugram', gurugram: 'Gurugram', bombay: 'Mumbai',
  mumbai: 'Mumbai', 'mumbai suburban': 'Mumbai', 'new delhi': 'Delhi', delhi: 'Delhi', 'south delhi': 'Delhi',
  'north delhi': 'Delhi', 'west delhi': 'Delhi', 'east delhi': 'Delhi', 'south west delhi': 'Delhi', 'central delhi': 'Delhi',
  madras: 'Chennai', chennai: 'Chennai', calcutta: 'Kolkata', kolkata: 'Kolkata', poona: 'Pune', pune: 'Pune',
  trivandrum: 'Thiruvananthapuram', thiruvananthapuram: 'Thiruvananthapuram', cochin: 'Kochi', kochi: 'Kochi',
  ernakulam: 'Kochi', mysore: 'Mysuru', mysuru: 'Mysuru', mangalore: 'Mangaluru', mangaluru: 'Mangaluru',
  baroda: 'Vadodara', vadodara: 'Vadodara', 'gautam buddha nagar': 'Noida', 'gautam budh nagar': 'Noida', noida: 'Noida',
  'greater noida': 'Greater Noida', secunderabad: 'Hyderabad', hyderabad: 'Hyderabad', 'ranga reddy': 'Hyderabad',
  rangareddy: 'Hyderabad', 'rangareddi': 'Hyderabad', 'medchal malkajgiri': 'Hyderabad', vizag: 'Visakhapatnam',
  visakhapatnam: 'Visakhapatnam', calicut: 'Kozhikode', kozhikode: 'Kozhikode', 'sas nagar': 'Mohali', mohali: 'Mohali',
  'navi mumbai': 'Navi Mumbai', thane: 'Thane', ahmedabad: 'Ahmedabad', 'gandhinagar': 'Gandhinagar',
  // Suburbs and tech parks that registry addresses and job posts use as the city.
  andheri: 'Mumbai', powai: 'Mumbai', vikhroli: 'Mumbai', goregaon: 'Mumbai', malad: 'Mumbai', worli: 'Mumbai',
  'bandra kurla complex': 'Mumbai', bkc: 'Mumbai', whitefield: 'Bengaluru', 'electronic city': 'Bengaluru',
  koramangala: 'Bengaluru', gachibowli: 'Hyderabad', 'hitec city': 'Hyderabad', madhapur: 'Hyderabad',
  hinjewadi: 'Pune', kharadi: 'Pune', 'magarpatta': 'Pune', okhla: 'Delhi',
};

/** Canonical Indian city for a registry address city ("BANGALORE URBAN" → "Bengaluru"); null when empty. */
export function canonicalCity(raw: string | null | undefined): string | null {
  const s = normName(raw ?? '')
    .replace(/\b\d{6}\b/g, ' ')
    .replace(/\b(district|dist|city|taluk|tehsil|mandal|east|west|north|south)\b$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return null;
  if (CITY_ALIASES[s]) return CITY_ALIASES[s]!;
  for (const [k, v] of Object.entries(CITY_ALIASES)) if (s.startsWith(`${k} `) || s.endsWith(` ${k}`)) return v;
  return s.split(' ').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}
