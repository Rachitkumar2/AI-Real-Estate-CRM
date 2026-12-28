# AI-Powered Real Estate CRM & Unified Communication Platform

A multi-tenant Real Estate CRM and Unified Communication Platform built with **Node.js, Express, TypeScript, PostgreSQL, Prisma, Twilio (WhatsApp & SMS), Exotel (India CTI), Gmail API, Google Gemini AI**, and **React + Vite**.

> **Note:** Built as a technical assessment proof of concept using synthetic data, trial provider accounts, and consenting test participants.

---

## Project Structure

```text
Assignment/
├── docker-compose.yml        # PostgreSQL 16 container
├── README.md                 # Project overview, setup, and progress tracker
├── frontend/                 # React + Vite + TypeScript + Tailwind CRM foundation
│   ├── src/                  # App shell, authentication, dashboard, and shared UI
│   └── .env.example          # Frontend API base URL configuration
└── backend/                  # Node.js + Express + TypeScript + Prisma API
    ├── prisma/               # schema.prisma (15 entities), migrations, seed.ts
    ├── src/
    │   ├── config/           # env (Zod), logger (Pino), prisma client
    │   ├── controllers/      # HTTP request/response handlers
    │   ├── integrations/     # Provider adapters (whatsapp, sms, telephony, email)
    │   ├── middlewares/      # auth (JWT + RBAC), validate (Zod), errorHandler, twilioWebhook
    │   ├── repositories/     # Prisma data-access layer
    │   ├── routes/           # Versioned /api/v1 routers
    │   ├── services/         # Business logic & tenant isolation
    │   ├── types/            # Express Request type extensions
    │   ├── utils/            # AppError, phone E.164 normalization
    │   ├── validators/       # Zod request schemas
    │   ├── app.ts            # Express app configuration
    │   └── server.ts         # HTTP server & graceful shutdown
    └── tests/integration/    # Jest + Supertest suites against PostgreSQL
```

> **Frontend status:** Foundation implemented. CRM modules beyond the dashboard foundation remain planned for later phases.

---

## Local Setup

1. **Start PostgreSQL (via Docker)**:
   ```powershell
   docker compose up -d
   ```
2. **Configure environment variables**:
   ```powershell
   cd backend
   copy .env.example .env
   # Fill in JWT secrets, Twilio credentials, and WEBHOOK_BASE_URL (ngrok)
   ```
3. **Install dependencies, run migrations & seed synthetic data**:
   ```powershell
   npm install
   npx prisma migrate dev
   npm run prisma:seed
   ```
4. **Run TypeScript check & automated tests**:
   ```powershell
   npm run typecheck
   npm test
   ```
5. **Start the development server** (`http://localhost:5000/api/v1`):
   ```powershell
   npm run dev
   ```
6. **Expose local webhooks for live provider testing**:
   ```powershell
   ngrok http 5000
   ```

### Seeded Demo Accounts (`Password@123`)
- **Horizon Estates**: `manager@horizon.test` (`MANAGER`), `agent.a@horizon.test` (`AGENT`), `agent.b@horizon.test` (`AGENT`)
- **Apex Realty Group**: `manager@apex.test` (`MANAGER`), `agent.a@apex.test` (`AGENT`)

---

## Work Completed So Far

### Phase 1: Backend Architecture & Project Setup (Completed)
- Layered Modular Monolith (`routes -> middlewares -> controllers -> services -> repositories -> Prisma/PostgreSQL`).
- Security & core middleware: `helmet`, `cors`, `express-rate-limit`, `pino-http` logging with secret redaction, Zod request validation, centralized `AppError` handling, and `GET /api/v1/health`.

### Phase 2: Database Design, Migrations & Seed Data (Completed)
- PostgreSQL 16 via Docker + Prisma 6 schema with **15 entities**:
  `Organization`, `User`, `Lead`, `Property`, `LeadProperty`, `Communication`, `Call`, `CallRecording`, `Task`, `SiteVisit`, `StageHistory`, `WebhookEvent`, `AIInsight`, `MessageTemplate`, `Activity`.
- Applied initial migration (`20261227071048_init`) and seeded **2 isolated organizations**, **5 users**, **9 properties**, **12 leads** (English & Hindi/Hinglish), tasks, site visits, and communications.

### Phase 3: Authentication & Multi-Tenant Authorization (Completed)
- `POST /api/v1/auth/register` (creates Organization + Manager)
- `POST /api/v1/auth/login`, `POST /api/v1/auth/refresh` (token rotation), `POST /api/v1/auth/logout`, `GET /api/v1/auth/me`
- JWT access/refresh tokens, `bcrypt` hashing, `MANAGER` / `AGENT` RBAC, and strict `organizationId` tenant isolation.

### Phase 4: Lead Management APIs (Completed)
- `POST /api/v1/leads`, `GET /api/v1/leads` (search, filters, pagination, sorting), `GET /api/v1/leads/:id`, `PATCH /api/v1/leads/:id`, `DELETE /api/v1/leads/:id` (`MANAGER` only).
- `PATCH /api/v1/leads/:id/assign`, `PATCH /api/v1/leads/:id/stage` (enforces `lostReason` for `LOST`, logs `StageHistory`), `POST /api/v1/leads/:id/notes`, `GET /api/v1/leads/:id/activities`, `GET /api/v1/leads/:id/timeline`.
- E.164 phone normalization and duplicate detection within organization.

### Phase 5: Property Management & Matching APIs (Completed)
- `POST /api/v1/properties`, `GET /api/v1/properties`, `GET /api/v1/properties/:id`, `PATCH /api/v1/properties/:id`, `DELETE /api/v1/properties/:id` (`MANAGER` only).
- `GET /api/v1/properties/match/:leadId` (matches `AVAILABLE` inventory by location, property type, and budget with match score & reasons).
- `POST /api/v1/leads/:id/properties`, `GET /api/v1/leads/:id/properties`, `DELETE /api/v1/leads/:id/properties/:propertyId`.

### Phase 6: Tasks & Site Visit APIs (Completed)
- Tasks: `POST /api/v1/tasks`, `GET /api/v1/tasks` (`upcoming` / `overdue` filters), `GET /api/v1/tasks/:id`, `PATCH /api/v1/tasks/:id`, `PATCH /api/v1/tasks/:id/complete`, `PATCH /api/v1/tasks/:id/assign`, `DELETE /api/v1/tasks/:id` (`MANAGER` only).
- Site Visits: `POST /api/v1/site-visits` (auto-creates follow-up task + logs timeline activity), `GET /api/v1/site-visits`, `GET /api/v1/site-visits/:id`, `PATCH /api/v1/site-visits/:id` (reschedule & customer feedback), `PATCH /api/v1/site-visits/:id/cancel`.

### Phase 7: Unified Communication Backend (In Progress — 3 Providers Implemented)
- **Provider 1 — Twilio WhatsApp Sandbox (Completed & Live-Verified)**:
  - `POST /api/v1/communications/whatsapp/send`, `GET /api/v1/communications/whatsapp/:leadId`
  - `POST /api/v1/webhooks/whatsapp/inbound`, `POST /api/v1/webhooks/whatsapp/status`
  - `X-Twilio-Signature` HMAC-SHA1 verification, `WebhookEvent` idempotency, and live end-to-end outbound (`READ`) + inbound (`RECEIVED`) persistence verified in PostgreSQL.
- **Provider 2 — Twilio SMS (Implemented & Automated Tests Passing; Pending Live Trial Verification)**:
  - `POST /api/v1/communications/sms/send`, `GET /api/v1/communications/sms/:leadId`
  - `POST /api/v1/webhooks/sms/inbound`, `POST /api/v1/webhooks/sms/status`
  - Includes failed-attempt audit persistence, `X-Twilio-Signature` verification, and `WebhookEvent` idempotency.

- **Provider 3 — Exotel Voice Calling (Implemented; Pending Live Trial Verification)**:
  - `POST /api/v1/calls` for authenticated outbound click-to-call.
  - `GET /api/v1/calls/:id`, `GET /api/v1/calls/lead/:leadId`, and `GET /api/v1/calls/:id/recording`.
  - `POST /api/v1/webhooks/exotel/status`, `POST /api/v1/webhooks/exotel/inbound`, and `GET /api/v1/webhooks/exotel/inbound`.
  - Uses Exotel's documented `Calls/connect` endpoint with HTTP Basic Auth, form-encoded parameters, `StatusCallback`, `Record`, and `StartPlaybackValueNew` for the recording notice.
  - Persists calls, status transitions, duration, failed attempts, recording metadata, activities, and raw callback events.
  - Enforces organization tenant isolation, recording consent, a configured recording notice URL, webhook Basic Auth, payload validation, and idempotency.
  - Recording playback is backend-proxied and does not expose the provider URL to the client.

---

## Current Verification Status

- `npm run typecheck` (`tsc --noEmit`): **Passed** (0 errors)
- `npm test` (`jest --runInBand`): **9/9 suites passed, 39/39 tests passed**
  - `health.test.ts` (2/2)
  - `auth.test.ts` (3/3)
  - `leads.test.ts` (6/6)
  - `properties.test.ts` (5/5)
  - `tasks.test.ts` (5/5)
  - `siteVisits.test.ts` (4/4)
  - `whatsapp.test.ts` (5/5 + live Twilio Sandbox verified in PostgreSQL)
  - `sms.test.ts` (4/4)
  - `exotel.test.ts` (5/5; adapter mocked for automated persistence/security tests, no live Exotel call claimed)
- `git diff --check`: **Passed**
- No Prisma schema changes or migrations were required for the Exotel implementation.
- Frontend `npm run typecheck`: **Passed**
- Frontend `npm run build`: **Passed**
- Local backend health probe: **HTTP 200**
- Local manager/agent authentication probe: **Passed** (`MANAGER` and `AGENT` roles confirmed without printing tokens)

---

## Remaining Work

- [x] **Phase 7 — Twilio WhatsApp, Twilio SMS, and Exotel voice integration code**:
  - **Exotel CTI + Call Recording live verification**: Configure the Exotel call flow/ExoPhone, callback Basic Auth, recording notice audio, and perform consenting outbound/inbound trial calls.
- [ ] **Phase 7 (Remaining Providers and Platform Integrations)**:
  - **Gmail API**: OAuth2 setup, outbound email with attachments, thread/message ID persistence, inbound reply sync.
  - **Real-Time Updates**: Socket.IO events for live inbox & timeline updates.
- [ ] **Phase 8 — AI Intelligence Module (Google Gemini API)**:
  - Conversation summary, structured requirement extraction (with agent approval), heuristic lead scoring (0–100), next best action, context-aware reply drafts (English + Hindi/Hinglish), suggested tasks, and inventory-grounded property matching.
- [ ] **Phase 9 — Dashboard & Analytics APIs**:
  - Overview KPIs (total leads, high-priority, avg first-response time, site visits, conversion rate, overdue follow-ups), funnel, leads by source/location, communication trends, agent performance, and AI insights.
- [x] **Phase 10 — Frontend Foundation (React + Vite + TypeScript + Tailwind)**:
  - New `frontend/` application with centralized API client, environment-based backend URL, JWT session handling, refresh flow, login, logout, protected routes, and manager/agent navigation.
  - Responsive CRM shell with sidebar, top navigation, dashboard cards, lead funnel, upcoming tasks, site visits, and honest unavailable states for unsupported aggregate data.
  - Dashboard uses live lead, task, overdue-task, and site-visit APIs; no fabricated metrics or provider events are shown.
- [ ] **Phase 10 (Remaining Frontend Modules)**:
  - **Screen 1**: Sales & Engagement Dashboard
  - **Screen 2**: Lead Detail / Customer 360 (3-column layout)
  - **Screen 3**: Unified Communication Console (inbox, multi-channel composer, CTI call log + audio playback, context sidebar)
- [ ] **Phase 11 — End-to-End Testing & Validation**:
  - Full Postman collection, live trial tests across all channels, AI validation, dashboard reconciliation, and security checks.
- [ ] **Phase 12 — Final Deliverables**:
  - Architecture & ER diagrams, API/webhook/provider setup docs, AI prompts documentation, AI development journal, mandatory acceptance checklist, and 5-minute demo walkthrough.
