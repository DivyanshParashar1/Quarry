import { readFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { silentLogger } from '../test-utils.js';
import type { PageFetcher } from '../discovery/page-fetcher.js';
import { nicVersionOf, parseCin } from './cin.js';
import { csvRecords } from './csv-stream.js';
import { deriveFacets, type CompanyFacts, type EntityFacts } from './facets.js';
import { readGleifIndia } from './gleif.js';
import { brandCandidateKeys, groupDisplayName, groupKeyFor, tokenFrequencies } from './grouping.js';
import { llmPageList, parseWikidata, parseWikiIndianIt, parseWikiUnicorns, parseYc } from './lists.js';
import { canonicalCity, cleanName, displayName, leadingToken, matchKey } from './names.js';
import { jobCity, registrationKey } from './import.js';

const fixture = (f: string) => fileURLToPath(new URL(`../fixtures/universe/${f}`, import.meta.url));

describe('parseCin (real CINs from the GLEIF India file)', () => {
  it('reads Google India: unlisted, IT code (NIC 2004), Karnataka, 2003, private', () => {
    expect(parseCin('U72900KA2003PTC033028')).toMatchObject({
      listed: false, nicCode: '72900', nicVersion: '2004', industry: 'Software & IT services', itCode: true,
      state: 'Karnataka', year: 2003, cinClass: 'PTC', foreignSubsidiary: false,
    });
  });
  it('flags subsidiaries of foreign companies and listed companies', () => {
    expect(parseCin('U72200KA2004FTC034233')).toMatchObject({ foreignSubsidiary: true, itCode: true }); // Amazon Development Centre
    expect(parseCin('L22210MH1995PLC084781')).toMatchObject({ listed: true, cinClass: 'PLC', itCode: false }); // TCS (filed under publishing)
  });
  it('reads NIC 2008 codes for 2023+ CINs and for codes that only exist in 2008', () => {
    expect(parseCin('U62099KA2024PTC188982')).toMatchObject({ nicVersion: '2008', itCode: true }); // Razorpay Payments
    expect(parseCin('U63119KA2016PTC174869')).toMatchObject({ nicVersion: '2008', itCode: true, industry: 'Information services' });
    expect(parseCin('U64990KA2021PTC151118')).toMatchObject({ nicVersion: '2008', industry: 'Financial services', itCode: false });
    expect(parseCin('U62100DL2005PTC123456')).toMatchObject({ nicVersion: '2004', industry: 'Aviation', itCode: false });
    expect(nicVersionOf('72200', 2010)).toBe('2004');
    expect(parseCin('U72200PN2024PTC204495')).toMatchObject({ itCode: false, techAdjacent: 'rnd' }); // 2008 72 = R&D
  });
  it('rejects GSTINs and LLPINs', () => {
    expect(parseCin('29AALFS4692P2Z1')).toBeNull();
    expect(parseCin('AAL-4543')).toBeNull();
  });
});

describe('names', () => {
  it('cleans legal names and builds brand keys', () => {
    expect(cleanName('GOOGLE INDIA PRIVATE LIMITED')).toBe('google');
    expect(cleanName('MICROSOFT CORPORATION (INDIA) PRIVATE LIMITED')).toBe('microsoft corporation');
    expect(matchKey('RAZORPAY SOFTWARE PRIVATE LIMITED')).toBe('razorpay');
    expect(matchKey('Razorpay')).toBe('razorpay');
    expect(matchKey('SORTING HAT TECHNOLOGIES PRIVATE LIMITED')).toBe('sorting hat');
    expect(matchKey('AMAZON.COM, INC.')).toBe('amazon');
  });
  it('finds the leading brand word, skipping generic first words', () => {
    expect(leadingToken('THE GOLDMAN SACHS GROUP, INC.')).toBe('goldman');
    expect(leadingToken('SHREE GANESH TRADERS')).toBe('ganesh');
    expect(leadingToken('3M INDIA LIMITED')).toBeNull(); // too short to identify
  });
  it('makes readable names', () => {
    expect(displayName('GOOGLE INDIA PRIVATE LIMITED')).toBe('Google');
    expect(displayName('TARGET CORPORATION INDIA PRIVATE LIMITED')).toBe('Target Corporation');
    expect(displayName('SAP LABS INDIA PRIVATE LIMITED')).toBe('SAP Labs');
    expect(displayName('Razorpay Software Pvt. Ltd.')).toBe('Razorpay Software');
  });
  it('canonicalises registry cities', () => {
    expect(canonicalCity('BANGALORE')).toBe('Bengaluru');
    expect(canonicalCity('Bengaluru Urban')).toBe('Bengaluru');
    expect(canonicalCity('GURGAON')).toBe('Gurugram');
    expect(canonicalCity('NEW DELHI')).toBe('Delhi');
    expect(canonicalCity('KANCHEEPURAM')).toBe('Kancheepuram');
    expect(canonicalCity('Andheri East')).toBe('Mumbai');
    expect(canonicalCity('WHITEFIELD')).toBe('Bengaluru');
    expect(canonicalCity('')).toBeNull();
  });
  it('takes the Indian city from a job location', () => {
    expect(jobCity('Bengaluru, Karnataka, India')).toBe('Bengaluru');
    expect(jobCity('Remote - India')).toBeNull();
    expect(jobCity('India')).toBeNull();
  });
});

describe('grouping (user decision: same leading brand word, or a parent that confirms it)', () => {
  const names = ['PHONEPE LENDING SERVICES PRIVATE LIMITED', 'PHONEPE FINANCE PRIVATE LIMITED', 'FLIPKART INTERNET PRIVATE LIMITED', ...Array.from({ length: 12 }, (_, i) => `AMAZON TRADERS ${i} PRIVATE LIMITED`), 'AMAZON DEVELOPMENT CENTRE (INDIA) PRIVATE LIMITED'];
  const freq = tokenFrequencies(names);

  it('groups a distinctive brand word', () => {
    expect(groupKeyFor({ name: names[0]!, parents: [] }, freq)).toBe('tok:phonepe');
    expect(groupKeyFor({ name: names[1]!, parents: [] }, freq)).toBe('tok:phonepe');
  });
  it('a common word groups only when the parent starts with it', () => {
    expect(groupKeyFor({ name: 'AMAZON DEVELOPMENT CENTRE (INDIA) PRIVATE LIMITED', parents: [{ name: 'AMAZON.COM, INC.', country: 'US' }] }, freq)).toBe('tok:amazon');
    expect(groupKeyFor({ name: 'AMAZON TRADERS 3 PRIVATE LIMITED', parents: [] }, freq)).toBe('name:amazon traders 3');
  });
  it('an Indian parent never confirms a common word (Tata Sons owns TCS and Tata 1mg)', () => {
    const f = tokenFrequencies(Array.from({ length: 20 }, (_, i) => `TATA THING ${i}`));
    expect(groupKeyFor({ name: 'TATA CONSULTANCY SERVICES LIMITED', parents: [{ name: 'TATA SONS PRIVATE LIMITED', country: 'IN' }] }, f)).toBe('name:tata consultancy services');
  });
  it('a parent with another name never pulls an entity in (Flipkart stays Flipkart under Walmart)', () => {
    expect(groupKeyFor({ name: 'FLIPKART INTERNET PRIVATE LIMITED', parents: [{ name: 'Walmart Inc.', country: 'US' }] }, freq)).toBe('tok:flipkart');
  });
  it('names the group after the entity that is the brand, else the brand word', () => {
    expect(groupDisplayName('tok:google', ['GOOGLE INDIA DIGITAL SERVICES PRIVATE LIMITED', 'GOOGLE INDIA PRIVATE LIMITED'])).toBe('Google');
    expect(groupDisplayName('tok:phonepe', ['PHONEPE LENDING SERVICES PRIVATE LIMITED', 'PHONEPE FINANCE PRIVATE LIMITED'])).toBe('Phonepe');
    expect(groupDisplayName('tok:tata', ['TATA INTERNATIONAL LIMITED', 'TATA AIG GENERAL INSURANCE COMPANY LIMITED'])).toBe('Tata');
    expect(groupDisplayName('name:x', ['CHARGEBEE TECHNOLOGIES PRIVATE LIMITED'])).toBe('Chargebee Technologies');
  });
  it('maps list brands to groups', () => {
    expect(brandCandidateKeys('Razorpay')).toEqual({ exact: 'name:razorpay', token: 'tok:razorpay', tokenNeedsEntityMatch: false });
    expect(brandCandidateKeys('Tata Consultancy Services').exact).toBe('name:tata consultancy services');
    expect(brandCandidateKeys('Goldman Sachs')).toEqual({ exact: 'name:goldman sachs', token: 'tok:goldman', tokenNeedsEntityMatch: true });
  });
});

describe('csvRecords', () => {
  it('handles quotes, embedded commas/newlines and chunk boundaries', async () => {
    const text = 'a,b,c\n"x, y","line1\nline2","he said ""hi"""\n1,,3\n';
    const chunks = text.match(/.{1,3}/gs)!; // split mid-field and mid-quote
    const rows: string[][] = [];
    for await (const r of csvRecords(Readable.from(chunks))) rows.push(r);
    expect(rows).toEqual([['a', 'b', 'c'], ['x, y', 'line1\nline2', 'he said "hi"'], ['1', '', '3']]);
  });
});

describe('readGleifIndia (recorded golden-copy slice, 2026-11-16)', () => {
  it('keeps active Indian companies and LLPs with their parents', async () => {
    const { entities, summary } = await readGleifIndia(fixture('gleif-lei2.csv.zip'), fixture('gleif-rr.csv.zip'));
    // 22 rows: 16 Indian (1 inactive, 1 registered by GSTIN), 6 parents/foreign
    expect(summary).toEqual({ scanned: 22, india: 16, kept: 14, skippedInactive: 1, skippedNoRegistration: 1 });
    const by = (n: string) => entities.find((e) => e.name === n)!;
    expect(by('GOOGLE INDIA PRIVATE LIMITED')).toMatchObject({
      kind: 'company', itCode: true, state: 'Karnataka', cities: ['Bengaluru'],
      parent: { name: 'GOOGLE INTERNATIONAL LLC', country: 'US' }, ultimateParent: { name: 'ALPHABET INC.', country: 'US' },
    });
    expect(by('ATLASSIAN INDIA LLP')).toMatchObject({ kind: 'llp', registrationId: 'AAL-4543', nicCode: null, ultimateParent: { name: 'ATLASSIAN CORPORATION' } });
    expect(by('AMAZON DEVELOPMENT CENTRE (INDIA) PRIVATE LIMITED')).toMatchObject({ cinClass: 'FTC', ultimateParent: { name: 'AMAZON.COM, INC.', country: 'US' } });
    expect(by('ZOHO CORPORATION PRIVATE LIMITED')).toMatchObject({ itCode: false, industry: 'Energy & utilities' }); // the registry's own (stale) code
    expect(entities.some((e) => e.name.startsWith('UBER INDIA RESEARCH'))).toBe(false); // inactive
  });
});

describe('list parsers (recorded pages)', () => {
  it('YC: India only (not Indianapolis), any status except inactive', () => {
    const b = parseYc(JSON.parse(readFileSync(fixture('yc-companies.json'), 'utf8')));
    expect(b.map((x) => x.name)).toEqual(['Clear', 'Meesho']);
    expect(b[0]).toMatchObject({ domain: 'clear.in', india: true, data: { employees: 900, foundedYear: 2014, cities: ['Bengaluru'], segments: ['startup', 'funded'], investor: 'Y Combinator' } });
  });
  it('Wikipedia unicorns: Indian rows of the current and exited tables', () => {
    const b = parseWikiUnicorns(readFileSync(fixture('wiki-unicorns.html'), 'utf8'));
    expect(b.map((x) => x.name)).toEqual(['Polygon Technology', 'Oyo', 'Dream11', 'Razorpay', 'Flipkart', 'Paytm', 'Zomato', 'Freshworks']);
    expect(b.find((x) => x.name === 'Razorpay')!.data).toMatchObject({ segments: ['startup', 'funded', 'unicorn'], industry: 'Financial technology' });
    expect(b.find((x) => x.name === 'Flipkart')!.data.segments).toEqual(['funded']);
  });
  it('Wikipedia Indian IT companies: rowspans expanded, cities merged, headcount parsed', () => {
    const b = parseWikiIndianIt(readFileSync(fixture('wiki-indian-it.html'), 'utf8'));
    expect(b.map((x) => x.name)).toEqual(['Tata Consultancy Services', '3i Infotech', 'Infosys', 'Wipro']);
    expect(b[0]!.data).toMatchObject({ employees: 607979, cities: ['Ahmedabad', 'Bengaluru', 'Bhubaneswar'], segments: ['it-services'] });
  });
  it('Wikidata: companies only (no nonprofits or universities), one entry per item, CIN + LinkedIn kept', () => {
    const b = parseWikidata(JSON.parse(readFileSync(fixture('wikidata-india.json'), 'utf8')));
    expect(b.map((x) => x.name).sort()).toEqual(['Cashfree Payments', 'Jio', 'Slice', 'Zoho Corporation']);
    expect(b.find((x) => x.name === 'Zoho Corporation')).toMatchObject({ registrationId: 'U72900TN2010PTC075961', india: true, data: { tech: true } });
    expect(b.every((x) => x.linkedinSlug)).toBe(true);
  });
  it('compares CINs without their industry digits', () => {
    expect(registrationKey('U72900TN2010PTC075961')).toBe(registrationKey('U40100TN2010PTC075961'));
    expect(registrationKey('aal-4543')).toBe('AAL-4543');
  });
  it('LLM page lists dedupe repeated lines and entries, and honour india-only directories', async () => {
    const html = '<html><body><div>Acme AI</div><p>Acme builds agents</p><div>Acme AI</div><p>Kopi Co sells coffee in Indonesia</p></body></html>';
    const pages: PageFetcher = { get: async (url) => ({ status: 200, url, chain: [url], body: html, contentType: 'text/html' }) };
    const prompts: string[] = [];
    const llm = {
      generate: async (req: { prompt: string }) => {
        prompts.push(req.prompt);
        return {
          data: {
            companies: [
              { name: 'Acme AI', domain: 'https://www.acme.ai/x', india: true, tech: true, sector: 'AI', description: 'Agents', city: 'Bangalore' },
              { name: 'Acme AI', domain: null, india: true, tech: true, sector: null, description: null, city: null },
              { name: 'Kopi Co', domain: null, india: false, tech: false, sector: 'Coffee', description: null, city: null },
            ],
          },
          usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
          provider: 'fake',
          model: 'fake',
        };
      },
    };
    const list = llmPageList({ id: 'vc:test', description: '', urls: ['https://vc.example/portfolio'], segments: ['startup', 'funded'], investor: 'Test VC' });
    const b = await list.collect({ pages, llm: llm as never, log: silentLogger });
    expect(prompts[0]!.match(/Acme AI/g)).toHaveLength(1);
    expect(b).toHaveLength(2);
    expect(b[0]).toMatchObject({ list: 'vc:test', name: 'Acme AI', domain: 'acme.ai', india: true, data: { investor: 'Test VC', cities: ['Bengaluru'], tech: true } });
    expect(b[1]).toMatchObject({ name: 'Kopi Co', india: false });
  });
});

describe('deriveFacets', () => {
  const ent = (e: Partial<EntityFacts>): EntityFacts => ({
    kind: 'company', cinClass: 'PTC', listed: false, itCode: false, techAdjacent: null, incorporationYear: 2010, state: 'Karnataka',
    cities: ['Bengaluru'], industry: null, parentName: null, parentCountry: null, ultimateParentName: null, ultimateParentCountry: null, ...e,
  });
  const facts = (c: Partial<CompanyFacts>): CompanyFacts => ({ name: 'X', tags: [], hasBoard: false, openJobs: 0, jobCities: [], entities: [], memberships: [], ...c });

  it('a big-tech India entity (Google): likely tech, mnc + gcc + big-tech, HQ from the foreign parent', () => {
    const f = deriveFacets(facts({ name: 'Google', entities: [ent({ itCode: true, industry: 'Software & IT services', parentName: 'GOOGLE INTERNATIONAL LLC', parentCountry: 'US', ultimateParentName: 'ALPHABET INC.', ultimateParentCountry: 'US', incorporationYear: 2003 })] }), 2026);
    expect(f).toMatchObject({ tech: 'likely', segments: ['big-tech', 'gcc', 'mnc'], hqCountry: 'US', parentName: 'ALPHABET INC.', foundedYear: 2003, lists: ['gleif'], industry: 'Software & IT services' });
  });
  it('a foreign-owned company with its own brand is mnc, not gcc (PhonePe under Walmart)', () => {
    const f = deriveFacets(facts({ name: 'Phonepe', entities: [ent({ itCode: true, parentName: 'Walmart Inc.', parentCountry: 'US' })] }), 2026);
    expect(f.segments).toEqual(['mnc']);
  });
  it('a foreign subsidiary with a non-IT code is only possibly tech', () => {
    const f = deriveFacets(facts({ entities: [ent({ cinClass: 'FTC', industry: 'Machinery' })] }), 2026);
    expect(f).toMatchObject({ tech: 'possible', techReasons: ['foreign-owned'], segments: ['mnc'], hqCountry: 'IN' });
  });
  it('a recent Indian IT-code company counts as a startup; an old one does not', () => {
    expect(deriveFacets(facts({ entities: [ent({ itCode: true, incorporationYear: 2021 })] }), 2026).segments).toEqual(['startup']);
    expect(deriveFacets(facts({ entities: [ent({ itCode: true, incorporationYear: 2001 })] }), 2026).segments).toEqual([]);
  });
  it('list memberships add segments, investors, employees and cities; a job board makes it likely', () => {
    const f = deriveFacets(
      facts({
        hasBoard: true,
        jobCities: ['Pune'],
        entities: [ent({ industry: 'Energy & utilities' })],
        memberships: [
          { list: 'yc', data: { segments: ['startup', 'funded'], investor: 'Y Combinator', employees: 120, industry: 'B2B', cities: ['Bengaluru'] } },
          { list: 'wikipedia:unicorns', data: { segments: ['startup', 'funded', 'unicorn'] } },
        ],
      }),
      2026,
    );
    expect(f).toMatchObject({
      tech: 'likely', segments: ['funded', 'startup', 'unicorn'], investors: ['Y Combinator'], employees: 120, sizeBand: '51-200',
      industry: 'B2B', indiaCities: ['Bengaluru', 'Pune'], lists: ['gleif', 'wikipedia:unicorns', 'yc'],
    });
    expect(f.techReasons).toEqual(['list:yc', 'list:wikipedia:unicorns', 'job-board']);
  });
  it('nothing known → unknown', () => {
    expect(deriveFacets(facts({ entities: [ent({ industry: 'Textiles' })] }), 2026)).toMatchObject({ tech: 'unknown', segments: [] });
  });
  it('a VC list entry the LLM judged non-tech is only possibly tech', () => {
    expect(deriveFacets(facts({ memberships: [{ list: 'vc:peakxv', data: { tech: false, segments: ['startup', 'funded'] } }] }), 2026)).toMatchObject({ tech: 'possible', techReasons: ['on-a-list'] });
  });
});
