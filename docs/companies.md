# Company universe (Phase 26)

Quarry keeps one list of every company with an office in India that may employ software
engineers, whether or not it is hiring. Use it to pick companies for cold outreach and to see
which ones Quarry already follows.

## Where the companies come from

| List id | Source | What it adds |
|---|---|---|
| `gleif` | GLEIF golden copy (the global Legal Entity Identifier register, CC0, published daily) | Every active Indian **company** (CIN) and **LLP** (LLPIN) with an LEI: ~170k companies + ~22k LLPs. Industry code, state, founding year and class come from the CIN; parents (and their country) from GLEIF's relationship records. An LEI is mandatory for Indian firms with bank borrowing over ₹5 crore, so this is mostly established firms. |
| `yc` | yc-oss static API | YC companies located in India (any status except inactive): team size, batch, website, one-liner. |
| `wikipedia:unicorns` | Wikipedia, *List of unicorn startup companies* | Indian rows (current and exited). |
| `wikipedia:it` | Wikipedia, *List of Indian IT companies* | IT services firms with headcount and cities. |
| `gcc-journal` | gccjournal.in GCC directory (read by the LLM) | Global capability centres. |
| `vc:<name>` | VC portfolio pages (read by the LLM): peakxv, elevation, lightspeed, z47, kalaari, stellaris, 3one4, prime, inflexor, nexus | Funded startups, with the investor. Entries the page places outside India are skipped unless they match an Indian registered entity. |

Not used: data.gov.in / MCA master data (needs a personal API key; skipped for now), Startup India's
search API (not public), Wikidata (its query endpoint is disallowed by robots.txt), and the Accel,
Blume, Bessemer and Chiratae portfolio pages (rendered in the browser only).

Every page is fetched through the robots.txt-respecting, rate-limited page fetcher. No web search is used.

## Companies vs registered entities

A company (what you browse) has zero or more registered entities. Entities are grouped:

- entities whose first brand word is the same are one company when that word is distinctive
  (at most 10 registered names start with it): PhonePe Lending + PhonePe Finance → PhonePe;
- a common first word groups only when the entity's own parent starts with it
  (Amazon Development Centre, parent Amazon.com → Amazon);
- a parent with another name never pulls an entity in: Flipkart (parent Walmart) stays Flipkart.

A company you already had (from the seed CSV, discovery or a manual add) claims the group its name
points at, so registry entities join it instead of duplicating it. When a list names a company the
registry already has, the list's brand name replaces the registry-derived name ("Flipkart Internet" →
"Flipkart"). Fix a wrong grouping with `quarry companies link <CIN|LLPIN|LEI> <company|none>`; your
links survive every re-import.

Companies created by these imports are **untracked**: no automatic ATS check or discovery runs on them.

## Filters

| Field | Meaning |
|---|---|
| `tech` | `likely`: a software/IT industry code, a tech list (YC, VC, GCC, unicorns, Wikipedia IT), or Quarry has its job board / open jobs. `possible`: foreign-owned, an R&D/electronics/telecom code, or on a list but judged non-tech. `unknown`: nothing points either way. |
| `segments` | `mnc` (Indian entity of a foreign company: foreign-subsidiary CIN class or a foreign parent), `gcc` (on a GCC list or tagged gcc, or a captive centre: an IT/R&D-coded entity carrying its foreign parent's brand, like Google India or Target India), `big-tech` (a global big-tech group), `startup`, `funded`, `unicorn`, `listed` (CIN starts with L), `it-services` |
| `industry` | From a list when one says, else the registry's industry code (often stale: Zoho is filed under electricity) |
| `indiaCities`, `indiaStates` | Registered and head-office addresses, list cities, and cities of the company's India jobs in Quarry |
| `hqCountry`, `parentName` | Foreign parent's country/name, else IN |
| `foundedYear`, `employees`, `sizeBand`, `investors`, `fundingStage`, `lists` | From entities and lists |
| `priority` | Yours: high / normal / low |

These are recomputed after every import (`quarry universe facets` recomputes all).

## Commands

```
pnpm quarry universe import gleif            # downloads ~500 MB to data/universe (once per publish)
pnpm quarry universe import lists            # yc, Wikipedia, GCC directory, VC portfolios (LLM)
pnpm quarry universe import vc:peakxv --dry-run
pnpm quarry universe stats
pnpm quarry companies find --segment gcc --city Bengaluru --tech likely --limit 100
pnpm quarry companies find --investor "Peak XV" --founded-from 2018 --json
pnpm quarry companies show Razorpay
pnpm quarry companies priority Razorpay high
```

Dashboard: **Companies → All companies** (filters, counts per filter, detail with registered
entities and list provenance, priority). MCP: `find_companies` and `get_company` take the same filters.
