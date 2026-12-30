# EstateFlow – AI Real Estate CRM

## Project Overview

EstateFlow helps real estate teams manage enquiries, properties, follow-ups, and customer communications in one workspace. Manager and agent roles control access, and each workspace keeps its records separate.

## Key Features

- Public enquiry forms, lead assignment, duplicate review, and a Customer 360 timeline.
- Property matching, shortlists, task management, and site visit scheduling with configurable reminders.
- Unified inbox for WhatsApp, SMS, email, and call activity, with unread tracking and channel consent controls.
- Dashboard filters, pipeline analytics, response times, and follow-up insights.
- Gemini-assisted lead summaries, requirement extraction, reply drafts, and next-action suggestions.

## Tech Stack

| Layer | Technology |
| --- | --- |
| Frontend | React, TypeScript, Vite |
| Backend | Node.js, Express.js, TypeScript |
| Database | PostgreSQL, Prisma ORM |
| Authentication | JWT |
| AI | Google Gemini |
| Integrations | Twilio, Gmail API, Exotel |
| Deployment | Vercel, Render, Neon |

## Folder Structure

```text
backend/
  prisma/         Database schema, migrations, and demo seed
  scripts/        Test database setup
  src/            Express API, business logic, and provider integrations
  tests/          Unit and integration tests
frontend/
  src/            React pages, components, routes, and API client
  tests/          UI regression tests
  vercel.json     Client-side routing on Vercel
docker-compose.yml  Local PostgreSQL service
```

## Local Installation and Setup

Requires Node.js 20+, npm, and PostgreSQL 16.

1. Use an existing local PostgreSQL instance, or set `POSTGRES_PASSWORD` in a private root `.env` and run `docker compose up -d postgres` from the repository root. See [Docker Compose configuration](docker-compose.yml).
2. Create `backend/.env` and `frontend/.env` from their examples. Set the database URL and JWT secrets before starting the API.
3. Run the following from the repository root. Omit the seed command if you already have CRM data.

   ```bash
   cd backend
   npm ci
   npm run prisma:generate
   npx prisma migrate deploy
   npm run prisma:seed
   npm run dev
   ```

4. In a separate terminal, run the following from the repository root.

   ```bash
   cd frontend
   npm ci
   npm run dev
   ```

Open the [local frontend](http://localhost:5173). The [local API](http://localhost:5000/api/v1) runs on port 5000 by default.

## Environment Variables

| File | Configuration |
| --- | --- |
| [Backend example](backend/.env.example) | Set `DATABASE_URL`, `JWT_ACCESS_SECRET`, and `JWT_REFRESH_SECRET`. Set `CORS_ORIGIN` to the frontend origin. Configure the relevant Gemini, Twilio, Gmail, and Exotel variables for the integrations you need. |
| [Frontend example](frontend/.env.example) | Set `VITE_API_BASE_URL` to the backend URL, including `/api/v1`. |

Keep database credentials, JWT secrets, and provider credentials in private backend environment settings.

## Demo Accounts

The [demo seed](backend/prisma/seed.ts) creates these accounts in an empty local database.

| Workspace | Manager | Agents |
| --- | --- | --- |
| Horizon Estates | `manager@horizon.test` | `agent.a@horizon.test`, `agent.b@horizon.test` |
| Apex Realty Group | `manager@apex.test` | `agent.a@apex.test` |

Production demo passwords are shared separately.

## Deployment

- **Frontend on Vercel.** Build from `frontend/` with `npm run build` and publish `dist/`. See [live frontend](https://ai-real-estate-crm-kappa.vercel.app) and [Vercel routing configuration](frontend/vercel.json).
- **API on Render.** Build from `backend/` with `npm run prisma:generate` and `npm run build`. Start with `npm start`. See [live API](https://ai-real-estate-crm-35mo.onrender.com/api/v1).
- **PostgreSQL on Neon.** Configure the Neon connection as `DATABASE_URL` on Render and run `npx prisma migrate deploy` from `backend/` before starting the API. See the [Prisma schema](backend/prisma/schema.prisma) and [migrations](backend/prisma/migrations).

## Known Limitations

- **Exotel.** Live inbound calls and recording verification are blocked by pending KYC.
- **SMS.** Live two-way SMS remains unverified.
- **Gmail.** Production inbound email sync verification is pending.
