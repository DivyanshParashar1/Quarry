# Outreach import

Bring your own outreach list (any spreadsheet, any column names or order), map its columns by hand, see every row's status, and import it. No LLM is involved in the import and nothing is sent. Drafting is the next step (`outreach-drafting.md`); sending goes through the paced scheduler (`compose.md`).

## Flow

1. **Upload** `POST /api/outreach-import/upload` (multipart, `.xlsx` / `.xlsm` / `.csv` / `.tsv`, 10 MB). `.xls` is refused with a "Save As .xlsx" message. The file is kept in `data/imports/<id>/` (gitignored). The header row is found among the first rows (the contact import's `detectHeader`).
   Returns `{ importId, sheets: [{ name, headerRow, columns: [{ key, header, sample[] }], rowCount, preview: [{ rowNo, values: { <key>: text } }], suggestedMapping }] }`. `key` (`c0`, `c1`, …) is stable for the file; `preview` is the first 50 data rows; `rowNo` is the row in the file. `suggestedMapping` comes from header synonyms ("e-mail", "mail id", "organisation", "designation", …) and is `null` when company or email can't be placed.
2. **Map** `PUT /api/outreach-import/:id/mapping` with `{ sheet, mapping: { companyName, contactEmail, contactName?, role?, website?, notes?: key[] } }`. Company and email are required; a column can serve one field; `notes` takes several columns and becomes `Header: value` lines. A wrong key or sheet is a 400.
3. **Review** `GET /api/outreach-import/:id/rows` returns `{ sheet, mapping, counts, companies: [{ companyName, rows }] }`; each row is `{ rowNo, companyName, contactEmail, contactName, role, website, notes, status, contacted }`.

   | status | meaning |
   |---|---|
   | `ok` | will be imported |
   | `missing_company` | no company name (rows with no company form a nameless group, listed first) |
   | `missing_email` / `invalid_email` | the cell is empty / has no valid address |
   | `duplicate_in_file` | the address already appears in an earlier row |
   | `already_contacted` | `sent_emails` (sent, scheduled or queued; not dry runs, bounces or cancellations) or an outreach thread has a mail to this address. `contacted: { at, from }` is the **first** mail; `from` is its sending address (the default account for older rows without one) |

4. **Commit** `POST /api/outreach-import/:id/commit` with `{ rowNos?, includeAlreadyContacted? }` → `{ companiesCreated, companiesMatched, contactsCreated, contactsUpdated, skipped: [{ rowNo, reason }] }`. Only `ok` rows are written; `already_contacted` ones only with `includeAlreadyContacted`. Companies match an existing one by normalised name (`Acme` = `Acme Inc.`), then by website domain; otherwise they are created (`discovered_via = outreach_import`). Contacts match by email, anywhere. Existing data is only completed: a blank role, notes or domain is filled, nothing is replaced, a bounced or do-not-contact status stays. A same-name contact at the company with a different address is reported in `skipped`, not overwritten. A row without a contact name gets one from the address (`asha.rao@` → Asha Rao). Everything touched is tagged: `contacts.import_id` and the company tag `import:<id>`. Committing again is safe (idempotent per address).

## Drafting sessions

`POST /api/outreach-sessions` with `{ importId, companyIds, sendingAccount }` (alias like `user2` or an address). The account must be a connected Gmail account (else 400) and is stored as its address: **one account per session**. Every contact of the chosen companies that this import touched is checked against the sent-mail history: someone first emailed from another account is returned as `409 { error: 'account_conflict', conflicts: [{ contactId, contactName, email, companyId, companyName, firstEmailedFrom, firstEmailedAt }] }` and **no session is created**; pick `firstEmailedFrom` or drop those companies. Success is `201` with `{ id, importId, sendingAccount, companyIds, status: 'draft', createdAt }`. `GET /api/outreach-sessions/:id` reads one.

Status is `draft → drafting → ready` (`review` and `done` are unused). `POST /api/outreach-sessions/:id/draft` starts drafting: `startDrafting(db, sessionId)` in `packages/core/src/outreach-import/session.ts` moves `draft → drafting` (409 otherwise) and gives every company a progress row, and a background job writes the emails. See `outreach-drafting.md`. `GET /api/outreach-sessions/:id` also lists each company's progress.

## CLI

```
quarry outreach import <file> --map companyName=<col>,contactEmail=<col>[,contactName=<col>,role=<col>,website=<col>,notes=<col>+<col>] [--sheet <name>] [--dry-run]
```

A column is its header (any case) or its key. Without `--map` it lists the columns. It prints every row grouped by company with its status, then writes the `ok` rows (`--dry-run` stops before that). A file with several sheets needs `--sheet`. The CLI doesn't keep the file, and (no Gmail there) shows `already_contacted` without the sending account for older rows.

## Code

`packages/core/src/outreach-import/`: `mapping` (schema, suggestions, `--map` parsing), `sheet` (columns, preview), `rows` (normalising and status, pure), `store` (the `data/imports` folder), `service` (history lookup, commit), `session`. Repo functions: `packages/db/src/outreach-import-repo.ts`. Routes: `apps/server/src/routes-outreach-import.ts`.
