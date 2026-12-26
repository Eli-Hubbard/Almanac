# Two-Way Google Calendar Sync (Next Phase Plan)

Almanac currently supports **live read-only `.ics` calendar feeds** (Canvas, Google Calendar, Apple iCloud, and Outlook) via `/api/ics-feed`, plus one-time `.ics` import/export.

When you're ready for **full two-way sync** (where events created or edited inside Almanac also update Google Calendar automatically), here are the exact pieces we'll wire on a dedicated `feat/supabase-google-sync` branch:

## 1. Prerequisites (all free tier)
- **Supabase project** (Postgres + Auth + Storage for cross-device sync and class files)
- **Google Cloud Console project** with:
  - **Google Calendar API** enabled
  - **OAuth 2.0 Web Client** credentials (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`)
  - Redirect URI pointing to your Supabase Auth callback / Vercel `/api/google/callback`
  - Scopes: `openid`, `email`, `https://www.googleapis.com/auth/calendar.events`

## 2. Environment Variables (set in Vercel & `.env.local`, never committed)
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY`
- `GOOGLE_CLIENT_ID`
- `GOOGLE_CLIENT_SECRET`
- `SUPABASE_SERVICE_ROLE_KEY` (server-side only, inside Vercel/Edge Functions)

## 3. Sync Architecture
- Store OAuth refresh tokens encrypted server-side in a Supabase table protected by Row-Level Security (never exposed to browser JavaScript).
- Add three Vercel Functions:
  - `api/google/auth.ts` — starts Google OAuth
  - `api/google/callback.ts` — stores tokens securely
  - `api/google/sync.ts` — pushes local Almanac event changes (`POST`/`PATCH`/`DELETE`) and pulls incremental deltas using Google Calendar `syncToken`.
- Keep Canvas `.ics` feeds running alongside Google two-way sync so school assignments flow into **Calendar** and **Tasks** automatically.
