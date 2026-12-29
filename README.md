# AI-Powered Real Estate CRM & Unified Communication Platform

A multi-tenant Real Estate CRM proof of concept built with **React, Vite, TypeScript, Tailwind CSS, Node.js, Express, PostgreSQL, Prisma**, and provider integrations for **Twilio WhatsApp/SMS, Exotel voice, Gmail API**, with **Google Gemini AI** planned for the AI intelligence module.

> **Assessment boundary:** This is an isolated technical-assessment prototype. Use synthetic CRM data and consenting test participants. Do not connect it to a live business system or use real customer data. Provider tests must stay within trial limits; do not make paid calls, recharge accounts, or upgrade plans without explicit approval.

---

## 1. Current Project Status

This README is a handoff and status document for the project. It records the work completed and the known state as of **30 December 2026**. Treat the status labels carefully:

- **Implemented** means code exists.
- **Automated-tested** means the relevant automated tests passed at the last recorded run.
- **Live-verified** means a real test-provider event was observed and persisted.
- **Pending / unverified** means do not claim the feature works end-to-end yet.

### At a glance

| Area | Current status | Notes |
|---|---|---|
| Backend foundation, auth and tenant isolation | Implemented / tested | JWT, manager/agent roles, organization scoping |
| Leads and lead lifecycle | Implemented / tested | CRUD, assignment, stages, notes, duplicate checks, timeline |
| Properties and matching | Implemented / tested | Inventory, search, lead-property links, matching |
| Tasks backend | Implemented / tested | CRUD, assignment, completion, upcoming/overdue filters |
| Site visits backend | Implemented / tested | Schedule, reschedule, cancel, feedback, follow-up task |
| Twilio WhatsApp | Live-verified | Actual inbound/outbound Sandbox messages and status callbacks persisted |
| Twilio SMS | Implemented / automated-tested | Actual inbound SMS verification remains pending |
| Exotel CTI / recording | Implemented / automated-tested | Live connected call, inbound call and recording playback not verified |
| Gmail OAuth | Live-verified | Google OAuth connected to the test mailbox |
| Gmail outbound communication | Automated-tested | Send and lead-linked history are covered using mocked Gmail responses. Live send confirmation is pending |
| Communication Inbox frontend | Implemented | WhatsApp and imported email conversations displayed; final UX should still be checked |
| Gmail inbound & lead cleanup | Completed & verified | 81 irrelevant inbound comms/activities + 48 Gmail-imported leads cleaned; 16 genuine/mock leads preserved (`GMAIL_CLEANUP_EXECUTION_REPORT.md`, `GMAIL_LEAD_CLEANUP_EXECUTION_REPORT.md`) |
| Tasks frontend | Implemented | Dashboard counts, filters, details, creation, assignment, edit, completion and manager-only deletion |
| Site Visits frontend | Implemented | Live counts, filtered visit table, scheduling, reassignment, notes, outcomes and history |
| Gemini AI Intelligence (Backend + UI) | Implemented / automated-tested | All 7 AI endpoints + `AIInsight` approval workflow + `AIInsightsPage` & `LeadAIPanel` UI + Inbox AI Draft (`60/60` backend tests; live Gemini call awaits `GEMINI_API_KEY` in `backend/.env`) |
| Settings frontend | Placeholder only | Organization/workspace settings screen not implemented |
| Dashboard | Foundation exists | Some live CRM data shown; full assignment analytics and filters remain to be completed/verified |
| Customer 360 | Partial / verify | Lead context and communication foundation exist; complete three-column experience and AI insights need audit |
| Final docs, diagrams and demo | Pending | See delivery checklist below |

---

## 2. Technology Stack

### Frontend
- React + Vite + TypeScript
- Tailwind CSS
- React Router
- Recharts and Lucide icons where used
- Centralized API client with JWT session handling and refresh flow

### Backend
- Node.js + Express + TypeScript
- Prisma ORM
- PostgreSQL 16
- JWT access/refresh tokens and bcrypt
- Zod validation, Helmet, CORS, rate limiting, Pino logging

### Integrations
- Twilio WhatsApp Sandbox
- Twilio SMS
- Exotel programmable voice / CTI
- Gmail API OAuth 2.0
- Google Gemini API is planned for the AI module; do not describe AI features as live until verified.

---

## 3. Project Structure

```text
Assignment/
├── docker-compose.yml
├── README.md
├── frontend/
│   ├── src/
│   │   ├── pages/
│   │   ├── services/api/
│   │   ├── types/
│   │   └── utils/
│   └── .env.example
└── backend/
    ├── prisma/
    │   ├── schema.prisma
    │   ├── migrations/
    │   └── seed.ts
    ├── src/
    │   ├── config/
    │   ├── controllers/
    │   ├── integrations/
    │   ├── middlewares/
    │   ├── repositories/
    │   ├── routes/
    │   ├── services/
    │   ├── types/
    │   ├── utils/
    │   ├── validators/
    │   ├── app.ts
    │   └── server.ts
    └── tests/integration/
```

The backend follows a layered modular-monolith pattern:

`routes → middleware → controllers → services → repositories → Prisma/PostgreSQL`

---

## 4. Local Development Setup

### Prerequisites
- Node.js and npm
- Docker Desktop
- PostgreSQL container from `docker-compose.yml`
- ngrok for public webhook callbacks during local provider testing

### Start database

From the project root:

```powershell
docker compose up -d
```

The PostgreSQL container is named `realestate_crm_db` and exposes port `5432`.

**Important data-safety rule:** Do not run `docker compose down -v`, do not delete the `pgdata` volume, and do not run the seed script again unless the project owner explicitly approves it. The current database contains development and live integration test records.

### Backend setup

```powershell
cd D:\Assignment\backend
npm install
```

Configure `backend/.env` using `.env.example`. Keep all credentials local and never paste secrets into chat or commit them.

Useful commands:

```powershell
npm run dev
npm run typecheck
npm test
npm run build
npx prisma studio
```

Backend API base URL:

```text
http://localhost:5000/api/v1
```

### Frontend setup

```powershell
cd D:\Assignment\frontend
npm install
npm run dev
```

Frontend URL:

```text
http://localhost:5173
```

### Webhook tunnel

```powershell
ngrok http 5000
```

When ngrok creates a new forwarding URL, update the corresponding provider webhook URLs. The previous tunnel URL is not guaranteed to remain valid.

### Seeded demo accounts

Password used by seeded demo users:

```text
Password@123
```

- Horizon Estates: `manager@horizon.test`, `agent.a@horizon.test`, `agent.b@horizon.test`
- Apex Realty Group: `manager@apex.test`, `agent.a@apex.test`

Use the correct organization when testing tenant isolation. Do not assume seed counts are current; inspect the database if exact counts are needed.

---

## 5. Backend Features Implemented

### Authentication and multi-tenancy
- Registration, login, refresh, logout and current-user endpoints.
- JWT access/refresh flow and bcrypt password hashing.
- `MANAGER` and `AGENT` roles.
- Backend-enforced organization/tenant isolation.
- Cross-organization records are not accessible through changing frontend IDs.

### Lead management
- Lead create, list, read, update and manager-only delete.
- Search, filters, pagination and sorting.
- Lead assignment and lifecycle stage updates.
- Lost-stage reason validation and stage history.
- Notes, activities and chronological timeline.
- Phone normalization and duplicate detection within an organization.

### Property management
- Property create, list, read, update and manager-only delete.
- Search/filter inventory.
- Match available properties to leads by location, property type and budget.
- Link/shortlist and unlink properties for leads.

### Tasks
Existing backend APIs include:

- `POST /api/v1/tasks` (manager only)
- `GET /api/v1/tasks` (including upcoming/overdue filters)
- `GET /api/v1/tasks/assignees` (manager only)
- `GET /api/v1/tasks/:id`
- `PATCH /api/v1/tasks/:id`
- `PATCH /api/v1/tasks/:id/complete`
- `PATCH /api/v1/tasks/:id/assign` (manager only)
- `DELETE /api/v1/tasks/:id` (manager only)

The **Tasks** page uses these APIs. Managers see all workspace tasks and can create, assign, edit, complete, or delete them. Agents can see, edit, and complete tasks assigned to them. The summary counts match the user's task access. Pending includes overdue tasks, and cancelled tasks count toward the total.

### Site visits
Existing backend APIs include:

- `POST /api/v1/site-visits` (manager only)
- `GET /api/v1/site-visits` (list, search and filter; optional summary using local-day boundaries)
- `GET /api/v1/site-visits/:id` (detail with visit-specific history for managers)
- `PATCH /api/v1/site-visits/:id` (notes and outcome; managers can also reschedule or reassign)
- `PATCH /api/v1/site-visits/:id/cancel` (manager only)

Creating a visit logs a timeline activity and can create a follow-up task. Managers see all organization visits. Agents see their assigned visits and can add notes or record an outcome. The dashboard counts scheduled and rescheduled visits together, displays dates in the browser's local time zone, and includes all statuses in today's total. Visit-specific detail history is available for actions logged with a visit ID.

---

## 6. Communication Integrations

### 6.1 Twilio WhatsApp Sandbox — live-verified

Implemented endpoints:

- `POST /api/v1/communications/whatsapp/send`
- `GET /api/v1/communications/whatsapp/:leadId`
- `POST /api/v1/webhooks/whatsapp/inbound`
- `POST /api/v1/webhooks/whatsapp/status`

Verified:
- Actual outbound and inbound Sandbox messages.
- Provider message IDs and status callbacks persisted.
- A real inbound test reply was stored in PostgreSQL.
- A successful outbound message was observed as read.
- Twilio signature validation and webhook idempotency are enabled.

Important:
- Sandbox participants must join the Sandbox.
- WhatsApp session/template windows and provider restrictions apply.
- Do not send to synthetic seed phone numbers. Use only a consenting, verified test participant.
- A previous failed message returned Twilio error `63016` because the customer-service window had expired; a new user-initiated message reopened the window for subsequent testing.

### 6.2 Twilio SMS — implemented, live inbound pending

Implemented endpoints:

- `POST /api/v1/communications/sms/send`
- `GET /api/v1/communications/sms/:leadId`
- `POST /api/v1/webhooks/sms/inbound`
- `POST /api/v1/webhooks/sms/status`

Includes signature validation, status callbacks, failed-attempt audit persistence and webhook idempotency.

Do not claim two-way SMS is live-verified until an actual inbound SMS is received and persisted. India trial, sender ID, DLT and recipient restrictions may apply.

### 6.3 Exotel voice / CTI — implemented, live verification incomplete

Implemented endpoints:

- `POST /api/v1/calls`
- `GET /api/v1/calls/:id`
- `GET /api/v1/calls/lead/:leadId`
- `GET /api/v1/calls/:id/recording`
- `POST /api/v1/webhooks/exotel/status`
- `POST /api/v1/webhooks/exotel/inbound`
- `GET /api/v1/webhooks/exotel/inbound`
- `POST /api/v1/webhooks/exotel/recording`

Implementation includes:
- Exotel Calls/connect adapter with Basic Auth.
- Call status callbacks and idempotent event persistence.
- Call metadata, status, duration and recording metadata.
- Recording notice/consent configuration.
- Backend-proxied recording playback; do not expose provider recording URLs to the browser.

Live status:
- An outbound attempt was made but ended busy; a successful connected call and recording have **not** been verified.
- Inbound call test and actual recording playback remain pending.
- Trial credit is limited. Do not spend additional credits without explicit approval.
- Test only consenting participants and use the required recording notice.

### 6.4 Gmail API — outbound email in the Inbox

OAuth setup:
- Google OAuth Web application configured.
- Redirect URI used:

```text
http://localhost:5000/api/v1/communications/email/oauth/callback
```

- Authorized JavaScript origin used:

```text
http://localhost:5173
```

- Google Auth Platform publishing status is `Testing`; the test Gmail account was added as a test user.
- OAuth callback displayed **Gmail connected** for the connected test mailbox.
- Gmail tokens are encrypted at rest using AES-256-GCM and a local `GMAIL_TOKEN_ENCRYPTION_KEY`. Never expose tokens or encryption keys.

Implemented endpoints:

- `GET /api/v1/communications/email/oauth/start`
- `GET /api/v1/communications/email/oauth/callback`
- `GET /api/v1/communications/email/status`
- `POST /api/v1/communications/email/send`

From **Inbox**, select a conversation or select **Email a lead**. Search for an existing lead, confirm or enter the recipient, fill in the subject and message, and select **Send**. A successful Gmail response is stored under the selected lead, with the provider message and thread IDs. The lead's email history is read from CRM records.

Gmail is outbound only. Existing connection credentials and CRM records are retained. The lead list and the Inbox lead picker hide previously marked Gmail import artifacts while retaining manually created leads and legitimate customer history. There is no Gmail cleanup interface. New OAuth authorizations request permission to send email and identify the connected address. Use **Reconnect Gmail** if the existing account authorization has expired.

---

## 7. Communication Inbox and Frontend Status

The frontend includes the CRM shell, navigation, login/session handling, lead/property foundation and a Unified Communication Inbox.

Current inbox capabilities include:
- Channel filters for All, WhatsApp, SMS, Email, Calls and Activities.
- Conversation list and selected conversation view.
- WhatsApp messages with timestamps and provider statuses.
- Sent Gmail messages and previously visible historical email.
- Linked lead context and Customer 360 navigation.
- Email composer UI and provider availability indicator.
- Gmail connected status displayed in the context sidebar.

Conversation-list sorting and duplicate Activity/Communication suppression have been implemented and regression-tested previously. The inbox is intended to show actual communication messages in the conversation area while keeping CRM activities available in the Activities filter and Customer 360 timeline.

Still verify:
- A controlled live Gmail send and verification of the selected lead's sent history.
- Composer validation and safe send behaviour.
- Responsive layout and error/loading states.
- Whether the final UI meets the assignment's inbox requirements (unread count, hot leads, follow-up indicator, filters and safe retry).

### Placeholder frontend pages

As of the latest screenshots, these pages display a “Foundation ready” placeholder rather than a functional module:

- **AI Insights**
- **Settings**

AI Insights is not yet a completed Gemini-powered feature. Settings is not yet a completed workspace administration module.

---

## 8. Dashboard and Customer 360

### Dashboard
A frontend dashboard foundation exists and uses some live lead, task, overdue-task and site-visit API data. Do not use hardcoded sample metrics.

Still to implement/verify against the assessment:
- Total leads and high-priority leads.
- First-response time using the assignment's calculation rule.
- Site visits, conversion rate and overdue follow-ups.
- Funnel by stage.
- Leads by source and location.
- Actual communication volumes grouped by date and channel.
- Agent-level activity and performance.
- Upcoming/overdue tasks and recent interactions.
- AI insights based on actual stored records.
- Date range, owner and project/location filters.

### Customer 360
A lead-linked context panel and communication history foundation exist. Audit against the assignment's required three-column experience:
- Left: contact, stage, score, source, requirements, owner, tags and quick actions.
- Centre: chronological communications, calls/recordings, notes, tasks and filters/tabs.
- Right: AI summary, next action, editable follow-up and matching available properties.

Do not claim full Customer 360 completion until all mandatory interactions are verified.

---

## 9. AI Intelligence — Implemented (Awaiting Live `GEMINI_API_KEY` Test)

Implemented in `backend/src/ai/`, `backend/src/services/ai.service.ts`, `backend/src/routes/ai.routes.ts`, `frontend/src/pages/AIInsightsPage.tsx`, `frontend/src/components/ai/LeadAIPanel.tsx`, and `frontend/src/pages/CommunicationInboxPage.tsx` (documented in `PHASE_4_IMPLEMENTATION_REPORT.md` and `PHASE_4_AI_UI_IMPROVEMENT_REPORT.md`):

1. **Conversation Summary** (`POST /api/v1/ai/leads/:leadId/summary`) — Grounded in real CRM communications/activities with referenced event IDs.
2. **Structured Requirement Extraction** (`POST /api/v1/ai/leads/:leadId/extract-requirements`) — Zod-validated JSON distinguishing `EXPLICIT` vs `INFERRED` vs `UNKNOWN`; requires explicit `APPLY` approval before updating `Lead`.
3. **Heuristic Lead Score (0–100)** (`POST /api/v1/ai/leads/:leadId/score`) — Deterministic signal breakdown + missing-info penalties; explicitly labeled heuristic readiness, *not* a conversion probability.
4. **Next Best Action** (`POST /api/v1/ai/leads/:leadId/next-action`) — Advisory action, priority, rationale, signals, and related record IDs.
5. **AI Suggested Replies** (`POST /api/v1/ai/leads/:leadId/suggest-reply`) — Channel-aware (`WHATSAPP`, `SMS`, `EMAIL`) editable drafts in `en`, `hi`, and `hinglish`; never auto-sends.
6. **Suggested Follow-up Task** (`POST /api/v1/ai/leads/:leadId/suggest-task`) — Flags ambiguous dates (`isDateAmbiguous`) and creates `Task` only upon `APPLY` with confirmed `dueAt`.
7. **Inventory-Grounded Property Match** (`POST /api/v1/ai/leads/:leadId/match-properties`) — Ranks only `AVAILABLE` tenant properties and filters out any non-existent IDs.
8. **Insight Queue & Approval** (`GET /api/v1/ai/insights`, `POST /api/v1/ai/insights/:id/review`) — Persisted in `AIInsight` with `PENDING_REVIEW`, `APPROVED`, `REJECTED`, `APPLIED` states.

Security & quality:
- `@google/genai` runs backend-only with `GEMINI_API_KEY` in `backend/.env`, `504` timeout, `429` rate-limit, and `502` malformed-output handling.
- Untrusted CRM messages are isolated inside `<UNTRUSTED_CRM_DATA>` tags to defend against prompt injection.
- **Pending**: Add a valid `GEMINI_API_KEY` to `backend/.env` and run a live Gemini verification on synthetic leads (e.g. Kabir Malhotra).

---

## 10. Database and Data Safety

- PostgreSQL 16 runs in Docker.
- Prisma manages schema and migrations.
- A Gmail integration migration was applied on 29 December 2026. It added `GmailConnection` and supporting communication fields/indexes.
- Existing Gmail access/refresh tokens are encrypted in the database.
- The current database contains seeded demo data and integration test records.

**Never do the following without explicit owner approval:**
- `docker compose down -v`
- Delete the Docker `pgdata` volume.
- Run `npm run prisma:seed` (the seed script may delete/recreate data).
- Reset or drop the database.
- Delete existing imported email/communication records.
- Change tenant scoping or disable webhook signature validation.

To inspect data safely:

```powershell
cd D:\Assignment\backend
npx prisma studio
```

Use read-only inspection unless a specific data change is approved.

A database backup was created before the Gmail migration under `D:\Assignment\backups\`. Do not commit backup files to Git.

---

## 11. Automated Verification History

### Latest Verified Run (30 December 2026 — Post-Phase 4 AI & UI/UX Improvements)
- **Backend (`backend/`)**:
  - `npm run typecheck` (`tsc --noEmit`): **PASS** (0 errors)
  - `npm run build` (`tsc`): **PASS** (0 errors)
  - `npm test` (`jest --runInBand`): **12/12 suites passed, 60/60 tests passed** (includes 9 new AI integration tests in `tests/integration/ai.test.ts` with mocked `geminiClient.generateStructuredJson`, plus all 51 existing tests across `auth`, `leads`, `properties`, `tasks`, `siteVisits`, `whatsapp`, `sms`, `exotel`, `gmail`, `communicationInbox`, and `health`).
- **Frontend (`frontend/`)**:
  - `npm run typecheck` (`tsc -b --pretty false`): **PASS** (0 errors)
  - `npm run build` (`tsc -b && vite build`): **PASS** (`dist/` built in 6.13s, 1616 modules transformed).

### Database Cleanup Verified (30 December 2026)
- `GMAIL_CLEANUP_EXECUTION_REPORT.md`: Deleted 81 irrelevant inbound Gmail `Communication` rows and 81 `Email received` `Activity` rows in `apex-realty`.
- `GMAIL_LEAD_CLEANUP_EXECUTION_REPORT.md`: Deleted 48 Gmail-imported `Lead` rows, 25 ambiguous inbound `Communication` rows, 73 `Activity` rows, and 48 `StageHistory` rows in `apex-realty`. Preserved **16** genuine/mock leads (`6` Apex Realty + `10` Horizon Estates), **2** outbound CRM emails, **2** `GmailConnection` rows, **9** properties, **3** tasks, **2** site visits, **11** WhatsApp messages, and **1** SMS.

---

## 12. Next Work — Prioritized Handoff Checklist

### Priority 1 — Live Gemini & Gmail Verification
- [x] Keep Gmail as an outbound channel in the Communication Inbox and complete Gmail-imported lead cleanup (`16` genuine/mock leads preserved).
- [ ] Add `GEMINI_API_KEY` to `backend/.env` and run live Gemini verification on synthetic leads (e.g. Kabir Malhotra).
- [ ] Send one controlled test email after approval and confirm its saved history against the selected lead.

### Priority 2 — Tasks, Site Visits & AI Module
- [x] Tasks frontend: list, search, filter, create, edit, assign, complete, and delete by role.
- [x] Site Visits frontend: list, filter, summary counts, schedule, reschedule, assign, cancel, and complete by role.
- [x] Gemini AI backend & UI: all 7 capabilities, `AIInsight` approval workflow, `AIInsightsPage`, Customer 360 `LeadAIPanel`, and Inbox `AI Draft` implemented and automated-tested (`60/60` backend tests).

### Priority 3 — Dashboard, Customer 360 Audit & Settings
- [ ] Complete and audit Dashboard analytics APIs & UI using real DB records (avg first-response time, conversion rate, funnel, source/location charts, daily communication trends, agent performance, AI neglected-lead insights, date/owner/location filters).
- [ ] Audit Customer 360 (`LeadDetailPage`) against all Section 3 three-column interaction requirements (audio playback, timeline filters/tabs, editable follow-up, booked/lost conversion).
- [ ] Implement `/settings` page (workspace/organization settings and RBAC user management).

### Priority 4 — Remaining Live Communication Tests
- [ ] Verify actual inbound SMS with a consenting test number (document India trial/DLT limits if blocked).
- [ ] Verify Exotel connected outbound call, inbound call, missed call, and consented backend-proxied recording playback if trial access permits (do not spend/upgrade without approval).

### Priority 5 — Final Submission Package
- [ ] Ensure at least 10 synthetic leads and 8 synthetic properties (currently 16 leads, 9 properties).
- [ ] Architecture diagram and editable ER diagram.
- [ ] API and webhook specification, Postman collection, provider setup & trial evidence/cost summary.
- [ ] `.env.example` check (placeholders only) and AI development journal (4–6 meaningful examples).
- [ ] Mandatory acceptance checklist (`PASSED` / `BLOCKED` with evidence) and 5-minute product demo.

---

## 13. Working Rules for Any New Coding Agent

1. **Inspect before editing.** Read the relevant source, route, service, schema, tests and current `git diff`.
2. **Preserve existing work.** Review the diff before changing communication history or provider behavior.
3. **Do not reset the database.** No seed rerun, volume deletion, schema reset or destructive migration.
4. **Do not expose secrets.** Never print `.env`, OAuth tokens, refresh tokens, encryption keys, Twilio credentials or Exotel credentials.
5. **No unapproved external sends.** Do not send WhatsApp, SMS, calls or emails during coding/tests unless the user explicitly approves a specific live test.
6. **Use actual provider evidence.** Never fabricate message delivery, call progress, recording availability, email read status or AI results.
7. **Preserve tenant isolation.** All reads/writes and provider events must be scoped to the correct organization.
8. **Preserve webhook security and idempotency.** Never disable signature/authentication checks just to make a callback pass.
9. **Prefer small, testable changes.** Reuse existing APIs and components; avoid rebuilding already implemented backend features.
10. **Report honestly.** State changed files, tests actually run, live actions actually performed, blockers and anything still unverified.
11. **Protect personal email privacy.** Gmail is outbound only. Preserve CRM history and use the connected account only for lead-linked sends.
12. **Keep the assignment in scope.** Prioritize the required customer journey and working integrations over decorative UI features.

---

## 14. Assessment Acceptance Reference

The final demo should follow one synthetic lead from enquiry to communication and follow-up:

- Lead intake, matching and duplicate prevention.
- Actual WhatsApp send/receive and provider status.
- Actual SMS send/receive and provider status.
- Real CTI calls, missed-call logging, call IDs/duration and consented recording playback.
- Actual email send and reply capture with subject/body/timestamps and lead linkage.
- Property matching, site visit, reminder and task lifecycle.
- Actual validated AI summary, extraction, score, suggested reply, next action and task suggestion.
- Dashboard reconciliation with stored records.
- Tenant isolation and webhook replay/idempotency.

The assignment rubric gives the largest combined weight to AI-assisted development, AI solution engineering and live communication/CTI evidence. Report provider trial restrictions separately from engineering gaps; never fabricate evidence.
