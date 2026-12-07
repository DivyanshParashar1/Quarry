// Phase 26: what an Indian company's registration number tells us.
//
// CIN = L|U (listed/unlisted) + 5-digit NIC industry code + state code + incorporation year
//       + class (PTC private, PLC public, FTC/FLC subsidiary of a foreign company, OPC, GOI, SGC, NPL, …)
//       + 6-digit serial.            e.g. U72900KA2003PTC033028 (Google India)
// LLPIN = AAA-1234 (no industry, state or year).
//
// The NIC code is the one the company declared at incorporation, so it is often stale or
// coarse (Zoho is filed under electricity). Use it as a signal, never as the truth.
// MCA moved new incorporations from NIC 2004 to NIC 2008 in 2023 (measured on the GLEIF
// data, 2026-11-16); older CINs use 2004 codes unless the division only exists in 2008.

export interface CinInfo {
  listed: boolean;
  nicCode: string;
  nicVersion: '2004' | '2008';
  industry: string | null;
  /** Software / IT services / data processing / software publishing. */
  itCode: boolean;
  /** R&D, electronics, telecom: employers of engineers, not always software. */
  techAdjacent: 'rnd' | 'electronics' | 'telecom' | null;
  state: string | null;
  year: number;
  cinClass: string;
  /** Subsidiary of a company incorporated outside India. */
  foreignSubsidiary: boolean;
}

const CIN_RE = /^([LU])(\d{5})([A-Z]{2})(\d{4})([A-Z]{3})(\d{6})$/;
export const LLPIN_RE = /^[A-Z]{3}-\d{4}$/;

export const STATE_CODES: Record<string, string> = {
  AN: 'Andaman and Nicobar Islands', AP: 'Andhra Pradesh', AR: 'Arunachal Pradesh', AS: 'Assam', BR: 'Bihar',
  CH: 'Chandigarh', CT: 'Chhattisgarh', CG: 'Chhattisgarh', DD: 'Daman and Diu', DL: 'Delhi', DN: 'Dadra and Nagar Haveli',
  GA: 'Goa', GJ: 'Gujarat', HP: 'Himachal Pradesh', HR: 'Haryana', JH: 'Jharkhand', JK: 'Jammu and Kashmir',
  KA: 'Karnataka', KL: 'Kerala', LA: 'Ladakh', LD: 'Lakshadweep', MH: 'Maharashtra', ML: 'Meghalaya', MN: 'Manipur',
  MP: 'Madhya Pradesh', MZ: 'Mizoram', NL: 'Nagaland', OR: 'Odisha', OD: 'Odisha', PB: 'Punjab', PY: 'Puducherry',
  RJ: 'Rajasthan', SK: 'Sikkim', TG: 'Telangana', TS: 'Telangana', TN: 'Tamil Nadu', TR: 'Tripura',
  UP: 'Uttar Pradesh', UR: 'Uttarakhand', UT: 'Uttarakhand', WB: 'West Bengal',
};

/** NIC 2004 divisions. */
const NIC2004: Record<string, string> = {
  '01': 'Agriculture', '02': 'Forestry', '05': 'Fishing', '10': 'Mining', '11': 'Oil & gas', '12': 'Mining',
  '13': 'Mining', '14': 'Mining', '15': 'Food & beverages', '16': 'Tobacco', '17': 'Textiles', '18': 'Apparel',
  '19': 'Leather', '20': 'Wood products', '21': 'Paper', '22': 'Publishing & printing', '23': 'Petroleum products',
  '24': 'Chemicals & pharmaceuticals', '25': 'Rubber & plastics', '26': 'Non-metallic minerals', '27': 'Metals',
  '28': 'Fabricated metal products', '29': 'Machinery', '30': 'Computers & office machines', '31': 'Electrical equipment',
  '32': 'Electronics & communication equipment', '33': 'Medical & precision instruments', '34': 'Automotive',
  '35': 'Transport equipment', '36': 'Furniture & other manufacturing', '37': 'Recycling', '40': 'Energy & utilities',
  '41': 'Water supply', '45': 'Construction', '50': 'Automotive trade', '51': 'Wholesale trade', '52': 'Retail',
  '55': 'Hotels & restaurants', '60': 'Transport & logistics', '61': 'Transport & logistics', '62': 'Aviation',
  '63': 'Transport & logistics', '64': 'Telecom & post', '65': 'Financial services', '66': 'Insurance',
  '67': 'Financial services', '70': 'Real estate', '71': 'Rental & leasing', '72': 'Software & IT services',
  '73': 'Research & development', '74': 'Business & professional services', '75': 'Government', '80': 'Education',
  '85': 'Healthcare', '90': 'Waste & sanitation', '91': 'Membership organisations', '92': 'Media & entertainment',
  '93': 'Other services', '95': 'Households', '99': 'International organisations',
};

/** NIC 2008 divisions. */
const NIC2008: Record<string, string> = {
  '01': 'Agriculture', '02': 'Forestry', '03': 'Fishing', '05': 'Mining', '06': 'Oil & gas', '07': 'Mining',
  '08': 'Mining', '09': 'Mining', '10': 'Food & beverages', '11': 'Food & beverages', '12': 'Tobacco', '13': 'Textiles',
  '14': 'Apparel', '15': 'Leather', '16': 'Wood products', '17': 'Paper', '18': 'Publishing & printing',
  '19': 'Petroleum products', '20': 'Chemicals & pharmaceuticals', '21': 'Chemicals & pharmaceuticals',
  '22': 'Rubber & plastics', '23': 'Non-metallic minerals', '24': 'Metals', '25': 'Fabricated metal products',
  '26': 'Electronics & computer hardware', '27': 'Electrical equipment', '28': 'Machinery', '29': 'Automotive',
  '30': 'Transport equipment', '31': 'Furniture & other manufacturing', '32': 'Furniture & other manufacturing',
  '33': 'Repair & installation', '35': 'Energy & utilities', '36': 'Water supply', '37': 'Waste & sanitation',
  '38': 'Waste & sanitation', '39': 'Waste & sanitation', '41': 'Construction', '42': 'Construction',
  '43': 'Construction', '45': 'Automotive trade', '46': 'Wholesale trade', '47': 'Retail', '49': 'Transport & logistics',
  '50': 'Transport & logistics', '51': 'Aviation', '52': 'Transport & logistics', '53': 'Transport & logistics',
  '55': 'Hotels & restaurants', '56': 'Hotels & restaurants', '58': 'Publishing & printing',
  '59': 'Media & entertainment', '60': 'Media & entertainment', '61': 'Telecom & post', '62': 'Software & IT services',
  '63': 'Information services', '64': 'Financial services', '65': 'Insurance', '66': 'Financial services',
  '68': 'Real estate', '69': 'Legal & accounting', '70': 'Business & professional services',
  '71': 'Engineering & architecture', '72': 'Research & development', '73': 'Advertising & marketing',
  '74': 'Business & professional services', '75': 'Healthcare', '77': 'Rental & leasing', '78': 'Staffing & HR services',
  '79': 'Travel', '80': 'Security services', '81': 'Facility services', '82': 'Business support & BPO',
  '84': 'Government', '85': 'Education', '86': 'Healthcare', '87': 'Healthcare', '88': 'Social work',
  '90': 'Media & entertainment', '91': 'Media & entertainment', '92': 'Gaming & betting', '93': 'Sports & recreation',
  '94': 'Membership organisations', '95': 'Repair & installation', '96': 'Other services', '97': 'Households',
  '99': 'International organisations',
};

/** Which NIC edition a CIN's code is in. */
export function nicVersionOf(nic: string, year: number): '2004' | '2008' {
  const div = nic.slice(0, 2);
  if (year >= 2023) return '2008';
  if (!(div in NIC2004)) return '2008';
  // Divisions whose 2008 sub-codes cannot be 2004 codes.
  if (div === '62' && /^62(0|09)/.test(nic)) return '2008'; // 2004 62 = air transport (621xx/622xx)
  if (div === '63' && /^63[19]/.test(nic)) return '2008'; // 2004 63 = transport support (630xx)
  if (div === '64' && !/^64[12]/.test(nic)) return '2008'; // 2004 64 = post (641) and telecom (642)
  if (div === '61' && /^61[39]/.test(nic)) return '2008'; // 2004 61 = water transport (611/612)
  if (div === '65' && /^65[23]/.test(nic)) return '2008'; // 2004 65 = 651/659 only
  if (div === '66' && /^66[1-3]/.test(nic)) return '2008'; // 2004 66 = 660 only
  return '2004';
}

export function nicInfo(nic: string, year: number): Pick<CinInfo, 'nicVersion' | 'industry' | 'itCode' | 'techAdjacent'> {
  const v = nicVersionOf(nic, year);
  const div = nic.slice(0, 2);
  const industry = (v === '2004' ? NIC2004 : NIC2008)[div] ?? null;
  let itCode = false;
  let techAdjacent: CinInfo['techAdjacent'] = null;
  if (v === '2004') {
    if (div === '72') itCode = true;
    else if (div === '73') techAdjacent = 'rnd';
    else if (div === '30' || div === '32') techAdjacent = 'electronics';
    else if (nic.startsWith('642')) techAdjacent = 'telecom';
  } else {
    if (div === '62' || nic.startsWith('631') || nic.startsWith('582')) itCode = true;
    else if (div === '72') techAdjacent = 'rnd';
    else if (div === '26') techAdjacent = 'electronics';
    else if (div === '61') techAdjacent = 'telecom';
  }
  return { nicVersion: v, industry, itCode, techAdjacent };
}

export function parseCin(raw: string | null | undefined): CinInfo | null {
  const m = CIN_RE.exec((raw ?? '').trim().toUpperCase());
  if (!m) return null;
  const [, lu, nic, st, yr, cls] = m as unknown as [string, string, string, string, string, string];
  const year = Number(yr);
  return {
    listed: lu === 'L',
    nicCode: nic,
    ...nicInfo(nic, year),
    state: STATE_CODES[st] ?? null,
    year,
    cinClass: cls,
    foreignSubsidiary: cls === 'FTC' || cls === 'FLC',
  };
}
