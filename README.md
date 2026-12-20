# Mendeez Engage

Customer engagement and marketing automation for Mendeez: one profile per customer, segments, campaigns and journeys over WhatsApp, SMS, email, web push and on-site messages, and COD order confirmation linked to the OMS.

Next.js 16 (App Router) · React 19 · TypeScript · Tailwind v4 · shadcn/ui · Supabase (Postgres, pgmq, pg_cron).

## Run it

```bash
npm install
cp .env.example .env.local   # set AUTH_SECRET (32+ characters) and the provider keys you have
npm run dev                  # http://localhost:3000
npm run build && npm start   # production
npx vitest run               # tests
```

Set `AUTH_ENFORCED=true` in `.env.local` to require sign-in (always enforced in production).

## Where things are

| Path | What |
|---|---|
| `src/features/` | The screens: home, reports, audience, campaigns, templates and designers, journeys, inbox, events, settings |
| `src/components/ui/`, `src/components/app/` | shadcn components and shared app components |
| `src/server/`, `src/app/api/` | Backend: send gate, COD flow, queues, webhooks, public API |
| `backend/supabase/migrations/` | Database schema, queues and scheduled jobs |
| `tracking/engage.js` | Website tracking script |
| `docs/backend/` | Setup guide, API reference, architecture, user guide |
| `CONVENTIONS.md` | UI and code conventions |

The screens run on sample data in `src/data/` until the Supabase project and provider accounts are connected. Setup steps are in `docs/backend/README.md`.
