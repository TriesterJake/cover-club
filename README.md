# The Cover Club

Real, deployable version of the family pick'em app we prototyped. Free-tier
hosting throughout: Supabase (database + auth) and Vercel (the website
itself).

## 1. Create the database (Supabase)

1. Go to supabase.com, create a free account and a new project.
2. Open **SQL Editor** and run `supabase/migrations/0001_init.sql`, then
   run `supabase/migrations/0002_league_management.sql` right after it.
   Together they create every table, the visibility rules, the grading
   view, and self-serve league creation/membership/deletion.
3. Go to **Authentication -> Providers** and make sure **Email** is
   enabled. You don't need to touch **URL Configuration** yet -- you'll
   come back and set your real site URL once it's deployed (step 3).
4. Go to **Project Settings -> API**. You'll need three values in a
   minute: the **Project URL**, the **anon public** key, and the
   **service_role** key (keep this last one secret -- never put it in
   anything that reaches the browser).

## 2. Get an odds API key

1. Go to the-odds-api.com and sign up for the free tier (no card needed).
2. Copy your API key from the dashboard.

## 3. Deploy the website (Vercel)

1. Push this folder to a GitHub repo.
2. Go to vercel.com, sign in, "Add New Project", import that repo.
3. In the project's **Environment Variables**, add everything from
   `.env.example` using your real values from steps 1-2.
4. Deploy. You'll get a real URL like `cover-club.vercel.app` (or attach
   your own domain later, e.g. `pickem.yourfamily.com`).
5. Back in Supabase, under **Authentication -> URL Configuration**, set
   the Site URL to that Vercel URL so magic-link emails redirect correctly.

## 4. Create your league and add people

1. Run `supabase/migrations/0011_username_login.sql` in the SQL Editor
   (adds login names).
2. Visit the site, choose **Starting a brand-new league?**, and create the
   first account. Then fill in the league name and season -- you become
   commissioner automatically.
3. In **Commissioner Tools -> League members**, add each person with a
   display name, a login name (e.g. `diane`) and a starting password, and
   send them those. No email is needed. **Set login** on anyone's row
   changes their login name or resets a forgotten password.
4. Already backfilled someone's history under a placeholder account? Don't
   delete it -- just use **Set login** on that row and hand them the login.
   All their past picks stay attached.

## 5. Keep odds and scores updating automatically

`vercel.json` schedules two routes to run on their own:
- `/api/cron/refresh-odds` -- pulls current DraftKings spreads every 30 min
- `/api/cron/refresh-scores` -- pulls live scores every 5 min

**Heads up:** Vercel's free Hobby plan has historically limited cron jobs
to once a day (Pro removes that limit). Check your plan's current cron
limits when you deploy -- Vercel changes this occasionally. If Hobby won't
run these often enough for live game-day updates, a free workaround is an
external pinger like cron-job.org hitting those same URLs on whatever
schedule you want (they just need the `Authorization: Bearer <CRON_SECRET>`
header).

## 6. Weekly commissioner routine

- Before the week opens: as commissioner, sign in and either let the odds
  cron auto-create that week's games, or add them by hand in
  **Commissioner Tools**.
- Once everyone starts using the site mid-season, use **Commissioner
  Tools -> [old week] -> Add game** (mark status "Final", enter the score)
  and then fill in each person's pick + their own line from your old
  screenshots. It counts toward season totals immediately.
- If a live pick ever needs correcting, the same tool works on the current
  week too.

## 7. Playoffs

- Top 4 in season standings make it. **Round 1** (NFL Wild Card weekend):
  only seeds 3 & 4 pick, and they pick *every* game that week -- higher
  total advances. **Round 2** (NFL Divisional weekend): seeds 1 & 2 plus
  the round 1 winner pick every game -- highest total wins. Ties go to the
  higher seed. Season standings count regular-season weeks only.
- After Week 18: **Commissioner Tools -> Playoff seeds -> Seed top 4 from
  standings**, then **Create the 2 playoff weeks**, then **Resync every
  week now** once the NFL matchups are set.

## What's simplified for v1 (safe to improve later)

- **One league per person** -- pages assume each signed-in person belongs
  to exactly one league. Fine for everyone in one family league; would
  need a league-switcher if someone's ever in more than one.
- **No self-service password reset** -- people sign in with a login name,
  not an email, so a forgotten password goes through the commissioner
  (**Set login**).
- **Playoff odds** are a lightweight Monte Carlo based on each person's
  scoring rate so far -- reasonable, not fancy. Easy to swap for a sharper
  model later.
- **Week/game creation** in Commissioner Tools is manual for the live week
  too, unless you rely on the odds cron to auto-create games from the
  current NFL slate.

## Local development

```bash
npm install
cp .env.example .env.local   # fill in your real values
npm run dev
```
