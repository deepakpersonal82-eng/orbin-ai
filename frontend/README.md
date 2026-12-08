# ORBIN AI — Dashboard (Next.js)

Business dashboard for the ORBIN AI NestJS backend in `../backend`.

## Stack
Next.js 16 (App Router) · TypeScript · Tailwind CSS 4 · TanStack Query 5 · React Hook Form + Zod · lucide-react

## Setup
```bash
cp .env.local.example .env.local   # NEXT_PUBLIC_API_BASE=/backend-api, BACKEND_URL=http://localhost:3000/api/v1
npm install
npm run dev        # http://localhost:3001  (backend must run on :3000)
```
The browser only talks to `/backend-api/*`; Next.js rewrites it to `BACKEND_URL` (server-side, never exposed to the client), so no CORS setup is needed.

Scripts: `npm run typecheck`, `npm run lint`, `npm run build`, `npm start`.

## Structure
- `app/(auth)/*` — login, register, forgot/reset password, verify email, accept invitation
- `app/(app)/*` — protected dashboard pages (overview, setup, conversations, appointments, customers, leads, AI employees, knowledge, business, team, analytics, integrations, billing, notifications, audit, privacy, settings)
- `lib/api.ts` — fetch client: bearer auth, single-flight + cross-tab refresh-token rotation, error normalisation, downloads
- `lib/auth.tsx` — session context, `can()` permission checks (mirrors backend `@RequirePermissions`)
- `lib/queries.ts` — query keys, shared lookups, `useApiMutation` (toast + cache invalidation)
- `components/ui/*` — design system (tokens in `app/globals.css`, light/dark themes)

## Backend capabilities not exposed by the API (shown as notices in the UI, not faked)
- Customer tags (DB tables exist, no endpoints); callback status updates
- Edit/delete for FAQs, holidays, staff profiles, staff time off; delete integrations; cancel reminders
- Reading an AI employee's unpublished draft config or the public-chat widget config
- Knowledge document download from the sources list (list returns source ids, download needs a document id)
- Privacy export/deletion requests are platform-operator only (platform role + MFA)
