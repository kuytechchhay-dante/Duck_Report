# Duck Report Automate — deployable full-stack release

This is **not the browser-local demo**. The app uses Cloudflare Workers + D1 for a shared database, authenticated server endpoints, real Telegram bot messages, and Google Sheets API writes after approval. The same Khmer mobile UI is served by the Worker. No Google Apps Script is required.

**Status:** source code and automated tests are ready; you still need to deploy using your Cloudflare and Google accounts and enter your own secrets. The live Telegram group and Google Sheet have NOT been contacted by the author. Read the test-first checklist before using the real farm records.

## 1. Upload the project to GitHub

Unzip everything, create a **private** repository (recommended), and upload the entire project including `src/`, `public/`, `migrations/`, `scripts/`, `tests/`, `wrangler.toml`, `package.json`, `.gitignore`, and this README. Do not upload a Google JSON key, a secrets file, or access codes. The `.gitignore` excludes common secret files, but check before pushing.

GitHub is the source-code repository. **The live web app must run on Cloudflare Workers**, not GitHub Pages alone; Pages cannot execute the Worker API. The public HTML assumes same-origin API endpoints. You can later connect the repository to Cloudflare Workers Builds for automatic deployment after testing. The default workers.dev HTTPS URL does not require a paid custom domain.

## 2. Deploy the Worker and shared database

Install Node.js 22.13+ (prefer current LTS), open a terminal in the project directory, and run:

```bash
npm install
npm test
npx wrangler login
npx wrangler d1 create duck-report-db
```

Cloudflare shows a database UUID. Replace **only** `REPLACE_WITH_D1_DATABASE_ID` in `wrangler.toml` with that UUID. If Wrangler offers to update the binding automatically, check that the binding name remains `DB`.

```bash
npx wrangler d1 migrations apply duck-report-db --remote
npx wrangler deploy
```

Copy the HTTPS Worker URL printed by Wrangler. Keep the account on the free Workers/D1 plan. If an account already uses the same Worker/database name, use a distinct name and update the matching configuration; do not point at someone else's existing database. In a new private repo, the database ID is configuration, not a password.

## 3. Create the private sign-in codes

```bash
node scripts/generate-keys.mjs
npx wrangler secret bulk secrets-access.local.json
```

The generator creates **three different 256-bit random access codes** in a Git-ignored file, `secrets-access.local.json`. Open it privately, store codes in a password manager, and give one to each person. Do not share the owner or brother codes with staff. These are access credentials, not email-account identity verification.

| Secret name | Permission |
|---|---|
| `OWNER_KEY` | Owner: submit, correct, approve, reject, retry failed syncs or notifications |
| `BROTHER_KEY` | Brother: same administrator rights, separately tracked in history |
| `EMPLOYEE_KEY` | Employee: submit and correct pending/rejected reports, see history; no approval |

The employee can avoid typing the long code on an older Android: build a **private employee link** by appending `#access=` followed by only the employee code to the HTTPS Worker URL. Example structure (not a working credential): `https://YOUR-WORKER.workers.dev/#access=EMPLOYEE_CODE`. The app sends this once to the server, removes the fragment, and creates a secure cookie. Bookmark the base Worker URL after signing in. Admins sign in using their individual codes. Employee session lasts up to 30 days, admin sessions up to 12 hours. Anyone possessing an access code can use that person's privileges; never publish it. Rotate a leaked key via `npx wrangler secret put OWNER_KEY` (or corresponding name) with a new cryptographically random 64-character hexadecimal value. Old sessions for that key become invalid.

## 4. EXACTLY WHERE TO PUT YOUR TELEGRAM CHAT ID

After deploying, open **Cloudflare dashboard → Workers & Pages → duck-report-automate → Settings → Variables and Secrets → Add**. Choose **Secret** for each variable. Save / Deploy changes.

| Variable name (exact spelling) | Value |
|---|---|
| `TELEGRAM_CHAT_ID` | Your Telegram **group chat ID**, including the minus sign if present |
| `TELEGRAM_BOT_TOKEN` | Your BotFather bot token |

Use the bot and chat ID from your existing Telegram automation if appropriate, or use a separate test group initially. Ensure the bot is a member and can send messages. The token and chat ID are not embedded in HTML, browser storage, or the GitHub repo.

Terminal alternative (each command prompts privately for the value):

```bash
npx wrangler secret put TELEGRAM_CHAT_ID
npx wrangler secret put TELEGRAM_BOT_TOKEN
```

When someone submits, corrects, approves, or rejects a report, the server records the event and attempts to send a real Telegram message. If delivery fails, the report remains safely saved and the owner sees the delivery result. Known failed/not-configured/queued messages can be retried by an admin. Unknown/sending results must be checked in the group first to avoid duplicates. Do not reuse the actual group for invented test data unless you intentionally want those messages sent there.

## 5. Connect Google Sheets (test copy first)

1. In Google Sheets, make a **copy** of your current workbook (use File > Make a copy). Use this test copy first. On the test month's tab, choose a real calendar day with blank report inputs, or clear only the test-copy target inputs B, C, D, R, S, T and the broken-egg field on that day's row. Preserve the date, the column E calculation, and all other formulas.
2. In Google Cloud Console, create/select a project and enable **Google Sheets API**.
3. Under IAM & Admin > Service Accounts, create a dedicated service account. No project-wide admin role or domain-wide delegation is needed. Create a JSON key (if your account policy allows keys) and keep it private. Do not commit it or send it in chat.
4. Share **only the test copy** with the service account's `client_email` as Editor. The account needs no access to your entire Drive.
5. Set two more Cloudflare Worker secrets under the same **Variables and Secrets** section:
   - `GOOGLE_SHEET_ID` = the ID between `/d/` and `/edit` in the test sheet URL (not the full URL).
   - `GOOGLE_SERVICE_ACCOUNT_JSON` = the complete contents of the service-account JSON file.
   Terminal alternative: `npx wrangler secret put GOOGLE_SHEET_ID`; then `npx wrangler secret put GOOGLE_SERVICE_ACCOUNT_JSON < service-account.json`. Name your local file service-account.json so it is ignored by Git.
6. Sign in as employee, submit a test report, sign in as owner/brother in another browser, and approve it. Verify the test sheet and Telegram receipt. If approval is disabled, check the secrets, sharing, and API enablement.

### Verified monthly layout used by the writer (December 2026)

| Farm | Date rows | Input columns | Broken eggs |
|---|---|---|---|
| North / រោងខាងជើង | A3:A45 | B,C,D,R,S,T | AP |
| South / រោងខាងត្បូង | A51:A93 | B,C,D,R,S,T | AC |
| Rear / រោងខាងក្រោយ | A99:A141 | B,C,D,R,S,T | AP |

B = good egg production as tray arithmetic; C = normal sales as bundle/tray arithmetic; D = extra sale eggs; R = blue feed; S = red feed; T = De Hues feed. The actual physical egg count and notes are saved in D1, not substituted into the calculated stock in E. E, egg prices, costs, exchange rates, feed warehouse stock and other formulas are never written. The API reads the entire farm block and checks headers, date uniqueness, the existing E formula, previous date/balance, and current input cells. A missing month tab or changed header stops approval. Create/prepare future monthly sheets using your existing procedure; the app never creates or restructures them. The current template is verified for December 2026, not every historical or future layout.

If any target input already contains a different value, it stops rather than overwriting. If a cell already equals the approved value, it is preserved (including any existing formula). For a valid empty row, the seven input updates are sent in one Sheets batch. If the previous approved physical count or verified Sheets balance differs, the owner must enter a note before approval. A first-attempt confirmed pre-write error releases the report to pending for user correction. An ambiguous write leaves it locked in a recovery state; retry the same revision, not a new report. After successful sync, the report is marked APPROVED and the approval event is sent to Telegram.

**Concurrency note:** D1 prevents two admins or staff corrections from racing the same revision. Google Sheets remains an independent collaborative system: avoid editing target rows manually during approval, because Sheets has no cross-system transaction and an external edit between preflight and batch write can race. Review test results and keep backups.

## 6. Acceptance checklist before using real reports

- Employee link works on older Android, displays Cambodia dates, and cannot open admin actions.
- Owner and brother are independent credentials; use different browser profiles to test.
- Same farm/date duplicate is blocked, pending revision correction works, rejected reports may be resubmitted.
- Telegram receives a submission immediately, before approval; group sees revision changes and decision.
- Google Sheets does not change on submission; correct row and correct farm are written on approval. E stays a formula. Check all three farms and test a conflicting existing input.
- If Telegram or Sheets fail, check the saved audit/delivery state before retrying. The employee cannot approve via a forged HTTP request.
- Check Android UI yourself: automated tests exercise a simulated DOM, not a physical phone.

Once the test copy is confirmed, **do not carry the invented records to production**. Create a new D1 database + deploy a separate production Worker name, migrate its empty schema, generate a fresh set of access codes, enter actual group credentials and the original spreadsheet ID and share the original with the service account only if you authorize the writes. Use `REPORT_START_DATE` in wrangler.toml to choose the first allowed reporting day (default 2026-12-01). Redeploy after modifying this non-secret config. Do not expose a test worker configured with the live workbook.

## Files

- `public/index.html`, `styles.css`, `app.js`: mobile interface, no credentials or simulated approval.
- `src/worker.mjs`: API, D1 report revisions, owner approval and recovery.
- `src/auth.mjs`: server-signed session cookies with three access credentials.
- `src/sheets.mjs`: Google OAuth service-account token and guarded atomic sheet input writes.
- `src/telegram.mjs`: bot delivery and safe retries.
- `migrations/0001_initial.sql`: database schema.
- `scripts/generate-keys.mjs`: local access-key generator.
- `tests/`: local automated tests, using SQLite, a simulated DOM, and mocked Google/Telegram endpoints. These tests do not write external data.

Useful official docs:
- Cloudflare secrets: https://developers.cloudflare.com/workers/configuration/secrets/
- Static asset binding: https://developers.cloudflare.com/workers/static-assets/binding/
- D1 Worker API: https://developers.cloudflare.com/d1/worker-api/d1-database/
- Google service accounts: https://developers.google.com/identity/protocols/oauth2/service-account
- Google Sheets batch updates: https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/batchUpdate
