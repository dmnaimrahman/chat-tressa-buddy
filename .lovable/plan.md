
# MsgFlow — Phase 1 Build Plan

A Facebook Messenger Bulk Campaign Manager. This phase delivers the core surface end-to-end with **real Facebook Graph API sending**. Schedule view, OTN Manager, Message Logs page, Settings UI, and the first-time wizard come in a follow-up phase (the data + functions backing them are still built now).

## What's in this phase

**Pages**
1. Login (`/auth`) — email + password, single admin
2. Dashboard (`/`) — 4 stat cards, active campaign card, lead-status donut, recent campaigns table
3. Customers (`/customers`) — filter sidebar, table, bulk actions, detail drawer, CSV import
4. Campaigns (`/campaigns`) — list + 4-step Builder modal
5. Campaign Detail (`/campaigns/:id`) — stats, progress, recipient table with realtime updates, pause/resume/cancel

**Backend**
- Full schema (all 5 tables) with RLS — authenticated users only
- Edge functions: `fb-webhook`, `build-campaign-recipients`, `campaign-runner`
- pg_cron job invoking `campaign-runner` every 5 minutes
- Realtime enabled on `campaign_recipients` and `campaigns`
- Seeded with ~50 sample customers across all lead statuses

**Deferred to next phase** (clearly scoped, not built now): Schedule calendar page, OTN Manager page, Message Logs page UI, Settings page UI, first-time setup wizard, notification bell, CSV import column-mapping modal polish.

## Tech & design

- React + Vite + Tailwind + shadcn/ui, Inter font
- Sidebar layout (dark slate `#0F172A`), primary `#1877F2`, status colors per spec
- Recharts for donut + bar charts
- All times displayed in Asia/Dhaka (UTC+6) via `date-fns-tz`
- Sonner toasts, confirmation dialogs on destructive actions, skeleton loaders

## Database schema

All tables exactly as specified:
- `customers` — with `window_expires_at` auto-maintained by webhook
- `campaigns` — adds `delay_ms` (int default 80) for per-message delay
- `campaign_recipients` — `UNIQUE(campaign_id, customer_id)` enforces dedup
- `message_logs`
- `app_config` — kept for `fb_page_id`, `webhook_verify_token`, `sandbox_mode`. **Tokens/secrets are NOT stored here** — they live as Lovable Cloud secrets (see below).

RLS: every table requires `auth.uid() IS NOT NULL`. No public access. Service-role used inside edge functions for webhook upserts.

## Secrets (Lovable Cloud)

You'll be prompted to add:
- `FB_PAGE_TOKEN` — Page Access Token
- `FB_APP_SECRET` — for webhook signature verification
- `FB_PAGE_ID`
- `WEBHOOK_VERIFY_TOKEN` — any random string you'll paste into Meta Developer Console

Edge functions read these via `Deno.env.get(...)`. Nothing sensitive in the DB or frontend.

## Edge functions

**`fb-webhook`** (`verify_jwt = false`, public)
- `GET`: returns `hub.challenge` if `hub.verify_token === WEBHOOK_VERIFY_TOKEN`
- `POST`: HMAC-SHA256 verifies `X-Hub-Signature-256` against `FB_APP_SECRET`. Iterates `entry[].messaging[]`:
  - `message` event → upsert `customers` by `fb_psid`, set `last_interaction = now()`, `window_expires_at = now() + 24h`, insert inbound `message_logs`
  - `messaging_optins` → set `opted_in_otn = true`, save `otn_token`
- Always returns `200` immediately

**`build-campaign-recipients`** (auth required)
- Loads campaign, applies `segment_config` filters (lead_statuses, time_range/custom dates), excludes customers who received any campaign in the last `exclude_received_days`
- Bulk inserts with `ON CONFLICT (campaign_id, customer_id) DO NOTHING`
- Updates `total_recipients`, sets status to `running` (or `scheduled` if future)

**`campaign-runner`** (invoked by pg_cron)
- For each `running` campaign past `scheduled_at` with batch interval elapsed:
  - Pulls up to `batch_size` pending recipients
  - Per recipient: compliance check (`24h_window` → window valid; `otn` → opted in & has token), then POST to `https://graph.facebook.com/v19.0/me/messages` with the body shape per `msg_type` (RESPONSE / NON_PROMOTIONAL_SUBSCRIPTION / MESSAGE_TAG)
  - Honors `sandbox_mode` from `app_config` (skips real HTTP)
  - Error 613 → pause campaign; 190 → pause; others → mark recipient failed
  - Sleeps `delay_ms` between sends
  - Updates counters, sets `last_batch_at`, marks `completed` when no pending remain
- Logs every outbound to `message_logs`

## Campaign Builder (4-step modal)

Step 1: name, message textarea (2000 char counter), msg_type radio with policy explanations + warning banner for tag types, live Messenger-style preview bubble.

Step 2: lead_status checkboxes with live counts, time_range presets + custom date range, exclude-recently-messaged input. Live "X match • Y will be skipped" using a debounced count query. For `24h_window` shows active-vs-expired split; for `otn` shows opted-in count. Mini bar chart of segment breakdown.

Step 3: Send Now / Schedule (Dhaka TZ), batch size slider 50–500, interval dropdown, delay_ms select, estimated completion calculation.

Step 4: full summary, auto-evaluated compliance checklist, **Launch** disabled until all checks pass. Launch calls `build-campaign-recipients`, then the cron picks it up. Save as Draft always available.

## Campaign Detail realtime

Subscribes to `postgres_changes` on `campaign_recipients` filtered by `campaign_id` so the progress bar, counters, and recipient rows update without refresh. Pause/Resume/Cancel update `campaigns.status`.

## Customers page

- Server-side filter + paginated query (50/page, "Load more")
- Filter sidebar with live counts per lead_status (single aggregate query)
- Row → slide-in Sheet drawer: editable lead_status, auto-saving notes (debounced), tag chips, message timeline (joined from `message_logs`), campaigns received list
- Bulk: change status, add/remove tag, export CSV (client-side blob)
- Import CSV: simple file picker, parses with PapaParse, inserts in chunks (full column-mapping UI deferred)

## Sample data seed

A migration inserts ~50 customers spanning all 8 lead statuses, varied `last_interaction` (some with active 24h windows, some expired), some `opted_in_otn = true`, sample tags. No real PSIDs — clearly fake values prefixed `demo_`.

## Cron

Enables `pg_cron` + `pg_net`, schedules `campaign-runner` every 5 minutes via `net.http_post` to the function URL with the anon key, inserted via the data tool (not migration) so it's not re-run on remix.

## Known limitations of Phase 1

- No Schedule, OTN, Logs, Settings pages or Setup Wizard yet (data + edge functions are ready for them)
- No notification bell
- CSV import is single-step (no column mapping preview)
- Single admin only — sign up disabled after first user (enforced via simple DB check)

## Technical notes

- `verify_jwt = false` only on `fb-webhook`. Other functions validate the caller's JWT via `getClaims()`.
- All FB API calls are server-side. Frontend never sees tokens.
- Time math (window expiry, interval gating) done in SQL with `now()` to avoid clock drift.
- Realtime publication adds `campaigns` and `campaign_recipients`.

After you approve, I'll request the 4 secrets and start building.
