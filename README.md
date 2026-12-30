# AI Real Estate CRM

Local proof of concept for two fictional property workspaces. The application combines enquiry intake, lead management, properties, follow-up tasks, site visits, a communication inbox, and Gemini-assisted workflows. The stack is React, TypeScript, Vite, Express, PostgreSQL, and Prisma 6.19.3.

## Run locally

Use Node.js 20 or later, npm, and PostgreSQL 16 or Docker Desktop. Run commands from the indicated directory.

1. At the root, create a private `.env` with `POSTGRES_PASSWORD` if you need a new Docker database. Start PostgreSQL with `docker compose up -d postgres`. Keep an existing CRM database and its volume.
2. In `backend`, create `.env` from [the backend example](backend/.env.example) if it is missing. Set `DATABASE_URL` to your local CRM database, supply JWT secrets, and leave the reminder worker disabled until a provider test is approved.
3. In `backend`, run `npm ci`, `npm run prisma:generate`, and `npx prisma migrate deploy`. The final command applies existing SQL migrations to the configured **local database**. Start the API with `npm run dev` at `http://localhost:5000/api/v1`.
4. In `frontend`, run `npm ci` and `npm run dev`. Open `http://localhost:5173`. If either port changes, set the frontend's `VITE_API_BASE_URL` and backend's `CORS_ORIGIN` accordingly.

After pulling a schema change, rerun `npx prisma migrate deploy` from `backend` before opening the app. If the Inbox reports a missing `InboxReadCursor` table, check that Prisma and the running API use the same database, then apply the pending migration and refresh the Inbox.

For evaluation, the test preparation command below loads 12 synthetic leads and nine properties into an empty **test** database. To use that database for a local UI walkthrough, stop other local test runs, set `NODE_ENV=test`, then start the API from `backend` with `npx tsx src/server.ts`. Sessions are single-user-login per account. Use separate browser profiles for the two roles.

| Workspace | Manager | Agent |
| --- | --- | --- |
| Horizon Estates | `manager@horizon.test` | `agent.a@horizon.test` |
| Apex Realty | `manager@apex.test` | `agent.a@apex.test` |

The synthetic account password is `Password@123`. Provider credentials and the real database URL belong in ignored local files and stay out of recordings and screenshots.

### Isolated test database

Create `realestate_crm_test` once:

```powershell
docker exec realestate_crm_db createdb -U postgres realestate_crm_test
```

From `backend`, set `TEST_DATABASE_URL` in the shell or put it in ignored `.env.test.local`. Use the actual local database credentials in place of the example password.

```dotenv
TEST_DATABASE_URL=postgresql://postgres:local-password@127.0.0.1:5432/realestate_crm_test?schema=public
```

```powershell
npm run prisma:generate
npm run test:prepare
npm test -- publicEnquiry.test.ts
npm test -- siteVisitReminders.test.ts siteVisits.test.ts
npm test -- dashboard.test.ts
npm test -- leads.test.ts
npm test -- whatsapp.test.ts sms.test.ts gmail.test.ts exotel.test.ts communicationInbox.test.ts inboundRouting.test.ts
npm test
npm run typecheck
npm run build
```

Run `npm run typecheck` and `npm run build` separately in `frontend`. Test preparation validates the database name before applying migrations and seeds only an empty database. Jest forces test mode, uses the test URL explicitly, and does not load `backend/.env`. Provider tests install fixture credentials at runtime. The seed script refuses to seed a database that already has organizations.

On Windows, stop the local backend before regenerating Prisma if its query engine DLL is in use.

## Workflows

### Public enquiry

Add a server-owned mapping such as `PUBLIC_ENQUIRY_ROUTES={"horizon-viewings":"<local-organization-uuid>"}` to the backend configuration. The public browser link is `/enquire/horizon-viewings`. The short identifier selects an allowlisted workspace. The public metadata response contains its currency only.

The form accepts name, international phone, email, budget range, location, property type, optional property or project name, and message. The API trims inputs, normalizes the phone and email, validates consent and budgets, drops honeypot submissions, and limits POST attempts by connection IP. A forwarded header cannot change the rate-limit key. Repeated identical enquiries are idempotent. Contact matches create an unassigned `PUBLIC_ENQUIRY` lead flagged for review, with links to potential matches in Customer 360. Existing leads, owners, and consent records remain separate. The submitter's checkbox records permission to respond by phone or email about the enquiry.

### Site visit reminders

The worker starts only when `SITE_VISIT_REMINDERS_ENABLED=true`. The default lead time is 60 minutes and the default poll interval is 60 seconds. Configure these with `SITE_VISIT_REMINDER_MINUTES` and `SITE_VISIT_REMINDER_POLL_MS`. The worker creates one persisted reminder per scheduled visit time, claims it atomically, and rechecks the visit and consent before dispatch. Rescheduling or cancelling invalidates an unsent reminder for the old schedule.

The worker prefers WhatsApp with a current opt-in and either an open session or an approved `TWILIO_SITE_VISIT_CONTENT_SID`. Template variables 1, 2, and 3 are the property title, visit time in the workspace timezone, and location. SMS requires its own opt-in and a configured sender. Set `WEBHOOK_BASE_URL` to the approved HTTPS development tunnel so Twilio can send signed callbacks to the local API. Twilio's create response records the MessageSid and acceptance. Only a verified callback records delivery. Explicit rate-limit rejection is retried with backoff, up to three attempts. An interrupted send with an unknown outcome is blocked from automatic resend. A signed callback can reconcile that attempt. Visit cards show channel, status, timestamps, and failure reason. [Twilio template guide](https://www.twilio.com/docs/content/send-templates-created-with-the-content-template-builder) · [Status callbacks](https://www.twilio.com/docs/messaging/guides/track-outbound-message-status)

### Dashboard and lead management

Dashboard dates use UTC and include both selected calendar days. Leads are grouped by creation date. Visits use scheduled time, tasks use due time, and messages and calls use stored activity time. Owner, source, location, and linked property or visit filters narrow the applicable data. Date filtering the lead cohort does not remove a later first response from its KPI.

- **First response** is the earliest confirmed outbound message or connected call after lead creation, minus lead creation time. Confirmed messages need a provider ID and a sent, delivered, or read state. Calls need a provider ID and answered or completed state. Leads without qualifying activity are excluded from the average.
- **Conversion** is booked leads divided by the lead cohort. The funnel shows current stages. Source and location charts count leads in the selection.
- **Communications** count qualifying outbound messages and calls, plus recorded inbound WhatsApp, SMS, and calls. Historical inbound Gmail imports are outside the current inbox and analytics.
- **Follow-ups** count pending tasks with due times before the current time. Completed visits are attributed to the visit assignee. Contacted leads on the agent table use the first-response criteria.
- Dashboard lead and task links open underlying records or filtered lead lists. Channel links open the corresponding Inbox tab.

Managers reassign leads to active users in their workspace. Reassignment records the previous and new owner in the timeline. Agents can create leads for themselves. The lead list supports owner, source, location, stage, priority, and next-follow-up filters. WhatsApp, SMS, email, and call consent is individually auditable and timestamped. Legacy flags alone do not authorize sending. Contact changes withdraw consent for affected channels. Gmail sends to the email address recorded on the lead.

## API and webhooks

Base path is `/api/v1`. Protected requests use `Authorization: Bearer <access-token>`. The API normally returns `{ success, data }` or `{ success: false, error: { code, message } }`. Workspace scope comes from the authenticated session, allowlisted public link, or verified provider route.

| Method and path | Behavior |
| --- | --- |
| `GET /health`, `POST /auth/login`, `POST /auth/refresh`, `GET /auth/me` | Health and JWT session lifecycle |
| `GET /public/enquiries/:identifier` | Public metadata for a configured form |
| `POST /public/enquiries/:identifier` | Public submission. JSON fields are `fullName`, `phone`, `email`, `location`, `propertyType`, optional `property`, `minBudget`, `maxBudget`, `message`, `consent: true`, and optional honeypot `website`. Returns 202 for accepted submissions, 400 for invalid input, 404 for unknown links, and 429 when limited. |
| `GET /leads`, `POST /leads`, `GET/PATCH /leads/:id` | List, authenticated intake, and lead profile. List supports `ownerId`, `source`, `location`, `dueAfter`, `dueBefore`, and pagination. |
| `PATCH /leads/:id/assign`, `GET/PATCH /leads/:id/consent`, `GET /leads/:id/timeline` | Manager assignment with `ownerId`, consent booleans keyed by channel, and chronological audit events |
| `/properties`, `/tasks`, `/site-visits` | Property inventory, follow-up tasks, and visit scheduling. Visit list and detail include reminder data. |
| `GET /dashboard/analytics` | `startDate`, `endDate`, `ownerId`, `source`, `location`, and `propertyId` filters |
| `GET /communications/inbox`, `GET /communications/lead/:leadId` | Channel-scoped inbox and lead history |
| `POST /communications/whatsapp/send`, `POST /communications/sms/send`, `POST /communications/email/send` | Consent-gated outbound communication |
| `GET /communications/email/oauth/start`, `GET /communications/email/oauth/callback`, `GET /communications/email/status` | Workspace Gmail OAuth and connection status. Register the exact redirect URI from `GMAIL_REDIRECT_URI`. |
| `POST /calls`, `GET /calls/:id`, `GET /calls/:id/recording` | Exotel call placement, status, and authorized recording proxy |
| `POST /ai/leads/:leadId/{summary,extract-requirements,score,next-action,suggest-reply,suggest-task,match-properties}` | Generate a structured, persisted insight for review |
| `GET /settings/users`, `PATCH /settings/workspace` | Manager workspace and team settings |

| Webhook under `/api/v1/webhooks` | Verification and routing |
| --- | --- |
| `POST /whatsapp/inbound`, `POST /sms/inbound` | Twilio form POST and `X-Twilio-Signature`. `INBOUND_PROVIDER_ROUTES` maps one provider account and destination to a workspace. Unknown and ambiguous routes are quarantined. MessageSid identifies replays. |
| `POST /whatsapp/status`, `POST /sms/status` | Twilio signature and matching AccountSid. Resolve MessageSid against the recorded outbound message. Duplicate and out-of-order status events cannot downgrade delivery. |
| `POST /reminders/:id/status` | Per-message callback URL. Verify signature, account, MessageSid and the persisted dispatch before recording delivery. |
| `GET/POST /exotel/inbound`, `POST /exotel/status`, `POST /exotel/recording` | Exotel callbacks use the configured Basic Auth credentials. Inbound routing also verifies provider account and destination. Recordings are streamed via authorized CRM endpoints. |

For a provider test, point the tunnel to the backend only. Set `WEBHOOK_BASE_URL` to the exact public HTTPS origin used by Twilio when signing callbacks. Use the account and destination mapping format in [the backend example](backend/.env.example). Gmail OAuth uses a local callback and its own application credentials.

## Architecture

Edit the Mermaid blocks here to update the diagrams. The [Prisma schema](backend/prisma/schema.prisma) is the source of truth for fields, indexes, and deletion behavior.

```mermaid
flowchart LR
  Browser["React and Vite"] -->|JWT or public link| API["Express API"]
  API -->|Tenant scoped queries| DB[("PostgreSQL via Prisma")]
  API --> Providers["Twilio, Gmail, Exotel"]
  API -->|Structured prompts| AI["Gemini"]
  Worker["Optional reminder worker"] -->|Claims and consent| DB
  Worker -->|WhatsApp or SMS| Providers
  Providers -->|Authenticated callbacks| Webhooks["Express webhook routes"]
  Webhooks -->|Routing and deduplication| DB
```

### Entity relationships

```mermaid
erDiagram
  Organization ||--o{ User : contains
  Organization ||--o{ Lead : owns
  Organization ||--o{ Property : lists
  Organization ||--o| GmailConnection : authorizes
  Organization o|--o{ WebhookEvent : receives
  Organization ||--o{ MessageTemplate : provides
  User o|--o{ Lead : owns
  User o|--o{ Task : handles
  User o|--o{ SiteVisit : attends
  Lead ||--o{ LeadProperty : shortlists
  Property ||--o{ LeadProperty : shortlisted_in
  Lead ||--o{ SiteVisit : schedules
  Property ||--o{ SiteVisit : hosts
  SiteVisit ||--o{ SiteVisitReminder : generates
  Lead o|--o{ Communication : exchanges
  Lead o|--o{ Call : connects
  Call ||--o| CallRecording : records
  Lead ||--o{ Task : requires
  Lead ||--o{ ConsentHistory : records
  Lead ||--o{ StageHistory : progresses
  Lead ||--o{ Activity : logs
  Lead ||--o{ AIInsight : informs
```

### Additive local migrations

| Migration | Change |
| --- | --- |
| `20261230141000_add_public_enquiry` | Public enquiry source and unique replay key |
| `20261230150000_reminders_consent` | Reminder and consent history tables, call consent, and conservative defaults for new leads |
| `20261230160000_reminder_delivery_timestamps` | Explicit reminder send and failure timestamps |

## Provider costs and evidence boundaries

This run used automated checks only. It incurred no provider charges. The prior repository notes report a live WhatsApp Sandbox send, reply and read receipt, Gmail OAuth connection, and an Exotel attempt that returned busy. Those observations are historical. Account balance, eligibility, and new delivery were not verified for this run.

| Provider | Trial, limitations and cost reference |
| --- | --- |
| Twilio WhatsApp | Participants must join the Sandbox. Business-initiated sends outside the customer-service window require an approved template. Standard Twilio handling is listed at US$0.005 per message, plus applicable Meta template fees. Approved media/template flows depend on the trial account. [Sandbox](https://www.twilio.com/docs/whatsapp/sandbox) · [Pricing](https://www.twilio.com/en-us/whatsapp/pricing) |
| Twilio SMS | Verify the sender, recipient, country permissions, and inbound number capability. Twilio lists US$0.0832 per outbound segment to India, with possible additional fees. Their India sender behavior prevents replying to the substituted sender ID. [Pricing](https://www.twilio.com/en-us/sms/pricing/in) · [India reply limits](https://support.twilio.com/hc/en-us/articles/223134167-Limitations-sending-SMS-messages-to-Indian-mobile-devices) |
| Exotel | Confirm trial credits, supported inbound route, consent notice, and recording access in the approved account. The pricing page shows seven days and ₹500 of usage. The trial docs describe a different allowance. Confirm the actual account entitlement before use. [Pricing](https://exotel.com/pricing/business-phone-system/) · [Trial guide](https://docs.exotel.com/business-phone-system/create-a-trial-account) |
| Gmail API | Use an OAuth test mailbox with Gmail send and identity scopes. Reply ingestion is outside the current outbound integration. Quotas and billing depend on the Google project and usage tier. [Google quotas](https://developers.google.com/workspace/gmail/api/guides/quotas) |
| Gemini | Use a synthetic dataset. Model eligibility and cost depend on the selected tier and token usage. Google describes product-improvement use of free-tier content. [Gemini pricing](https://aistudio.google.com/docs/pricing) |

## Evaluation and acceptance

The supplied Word brief is the evaluation reference. Local implementation and automated verification follow the current workspace request. Live trial exchanges, a shared repository or archive, and a recorded demo require separate submission steps.

| Requirement | Acceptance evidence |
| --- | --- |
| Public enquiry and duplicate review | PostgreSQL integration checks for normalized capture, allowed workspace, invalid input, ambiguous contacts, replay, honeypot, and rate limiting |
| Site visit and reminders | PostgreSQL integration checks for consent, concurrent claim, cancellation, reschedule, signed delivery, retry, and worker interruption recovery |
| Dashboard and security | PostgreSQL integration checks for confirmed outbound KPI inputs, role isolation, cohort filters, totals, and related work records |
| Lead ownership and consent | PostgreSQL integration checks for manager-only assignment, cross-tenant rejection, timeline history, legacy consent blocking, and contact changes |
| WhatsApp and SMS | Automated adapter and signed callback coverage. A fresh provider send/reply, approved media template, and two-way SMS remain unverified. Manual WhatsApp template selection in the Inbox does not select a provider-approved Content SID. |
| Exotel and recording | Automated outbound call, authenticated inbound, replay and playback authorization coverage. The inbound call path logs calls and ignores unsolicited recording links. Capturing inbound recording notice and consent, plus successful live calls and recordings, remain open. |
| Gmail | Automated OAuth and outbound sends. Fresh mailbox delivery remains unverified. Inbound replies are an assignment gap. |
| Gemini | Automated structured responses and error handling. A live Gemini invocation remains unverified for this run. |
| Submission package | Local setup, API/webhook guide, editable diagrams, journal and timed demo script are available here. Provider evidence and a recorded demo remain pending. |

### Automated evidence

The complete backend run passed **115 tests in 18 suites** with Prisma 6.19.3 and the dedicated `realestate_crm_test` database. Both test startup and test preparation rejected a development database name. The backend and frontend typechecks and builds passed.

| Backend area | Passed |
| --- | ---: |
| Public enquiry | 4 |
| Visit reminders and visit management | 7 + 6 |
| Dashboard | 7 |
| Lead management | 9 |
| WhatsApp, SMS, Gmail, Exotel, Inbox, inbound routing | 5 + 4 + 5 + 8 + 7 + 9 |
| Authentication, health, tasks, properties, settings and Gemini | 44 |
| **Total** | **115** |

The local Chrome regression scripts for Inbox, New Message, and Customer 360 passed with mocked provider requests. Two additional checks used the local Express API and PostgreSQL. The Inbox regression verified channel and lead scoping. The Chrome smoke test covered anonymous enquiry submission, a dashboard source filter, the Leads drill-down, and the resulting Customer 360 profile. The full Jest run emits machine-readable results in `tmp/backend-jest-results.json` when run with `--json --outputFile=../tmp/backend-jest-results.json` from `backend`.

### Implementation files

The existing workspace changes were retained. The files updated for this completion pass are grouped below.

| Area | Paths |
| --- | --- |
| Local setup and data | `backend/.env.example`, `backend/package.json`, `backend/jest.config.js`, `backend/scripts/prepare-test-db.cjs`, `backend/prisma/schema.prisma`, `backend/prisma/seed.ts`, `backend/prisma/migrations/20261230160000_reminder_delivery_timestamps/migration.sql`, `backend/tests/setup.cjs` |
| API configuration and entry points | Under `backend/src`: `config/env.ts`, `config/prisma.ts`, `server.ts`, `controllers/dashboard.controller.ts`, `controllers/lead.controller.ts`, `routes/lead.routes.ts`, `routes/publicEnquiry.routes.ts`, `routes/webhook.routes.ts` |
| CRM services and data access | Under `backend/src`: `repositories/dashboard.repository.ts`, `repositories/lead.repository.ts`, `services/dashboard.service.ts`, `services/lead.service.ts`, `services/publicEnquiry.service.ts`, `services/siteVisit.service.ts`, `services/siteVisitReminder.service.ts`, `validators/lead.validator.ts`, `validators/publicEnquiry.validator.ts` |
| Communication | Under `backend/src`: `integrations/types.ts`, `integrations/sms/twilioSms.adapter.ts`, `integrations/whatsapp/twilioWhatsapp.adapter.ts`, `services/gmail.service.ts`, `services/sms.service.ts`, `services/twilioInbound.service.ts`, `services/whatsapp.service.ts` |
| UI | Under `frontend/src`: `components/communications/InboxComposer.tsx`, `components/leads/LeadManagementControls.tsx`, `components/leads/LeadTimeline.tsx`, `pages/DashboardPage.tsx`, `pages/LeadDetailPage.tsx`, `pages/LeadsPage.tsx`, `pages/PublicEnquiryPage.tsx`, `pages/SiteVisitsPage.tsx`, `pages/TasksPage.tsx`, `services/api/client.ts`, `types/api.ts` |
| Regressions | Under `backend/tests/integration`: `dashboard.test.ts`, `exotel.test.ts`, `gmail.test.ts`, `leads.test.ts`, `publicEnquiry.test.ts`, `siteVisitReminders.test.ts`, `sms.test.ts`, `whatsapp.test.ts`. Under `frontend/tests`: `communicationInbox.browser.test.cjs`, `customer360.browser.test.cjs`. |
| Documentation | `README.md` |

### AI development journal

| Task prompt | Result retained | Manual validation or correction |
| --- | --- | --- |
| Require a separate PostgreSQL test database with no development fallback | Explicit test datasource, isolated environment, additive migration setup, and synthetic fixtures | Applied migrations to the test database. Replaced fixture regeneration that deleted records with a seed that refuses a populated database. |
| Persist one visit reminder per scheduled time and confirm via signed Twilio status | Conditional claims, correlated MessageSid, cancellation, retry and restart recovery | Changed provider acceptance to a separate state from confirmed delivery. Replayed signed callbacks and simulated an interrupted worker. |
| Compute first response from confirmed outbound activity | Provider IDs and successful outbound statuses drive the KPI | Tested queued, failed, inbound, cached and unconfirmed records against expected cohort averages. |
| Preserve consent and communication behavior | Manager-only reassignment, channel audit events and recipient checks | Replaced legacy true-flag test fixtures with explicit consent histories. Corrected synthetic contacts used by the browser checks. |

### Five-minute demo sequence

| Time | Show |
| --- | --- |
| 0:00–0:45 | Open a public enquiry link and submit a synthetic buyer. Repeat the submission and show the normalized, unassigned lead. |
| 0:45–1:30 | Open Customer 360, review matching records, reassign the lead as manager, and record channel consent. Show the timeline and owner filter. |
| 1:30–2:25 | Open the Inbox by channel and show test messages and callback states. Open the calls tab, then show authorized recording playback using the test fixture if live recording evidence is unavailable. |
| 2:25–3:20 | Shortlist a property, book or reschedule a visit, and show the reminder record. Explain how acceptance and signed delivery are recorded. |
| 3:20–4:15 | Follow an overdue task from the dashboard, filter by owner and date, and compare first-response and visit figures with the selected records. |
| 4:15–5:00 | Open an AI insight and show the test evidence, provider gaps, and workspace separation before handing over the assessment package. |
