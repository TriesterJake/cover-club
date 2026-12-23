# The Cover Club

Real, deployable version of the family pick'em app we prototyped. Free-tier
hosting throughout: Supabase (database + auth) and Vercel (the website
itself).

## 1. Create the database (Supabase)

1. Go to supabase.com, create a free account and a new project.
2. Open **SQL Editor** and run `supabase/schema.sql`. It creates every
   table, the visibility rules, the grading view and permissions, exactly
   as the live database has them. (Don't rebuild from
   `supabase/migrations/` -- those files are the change history and are
   missing some columns that were added by hand.)

   Keeping it up to date: after any database change, run
   `supabase/export-schema.sql` in the SQL Editor and replace
   `supabase/schema.sql` with the result.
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

1. Visit the site, choose **Starting a brand-new league?**, and create the
   first account. Then fill in the league name and season -- you become
   commissioner automatically.
2. In **Commissioner Tools -> League members**, add each person with a
   display name, a login name (e.g. `diane`) and a starting password, and
   send them those. No email is needed. **Set login** on anyone's row
   changes their login name or resets a forgotten password.
3. Already backfilled someone's history under a placeholder account? Don't
   delete it -- just use **Set login** on that row and hand them the login.
   All their past picks stay attached.

## 5. Keep odds and scores updating automatically

Two routes keep the site up to date. They're run on a schedule by
**cron-job.org** (free), not by Vercel -- `vercel.json` has no cron jobs.

- `https://<your-site>/api/cron/refresh-odds` -- pulls current DraftKings
  spreads (via SharpAPI) and adds newly listed games to the right week.
- `https://<your-site>/api/cron/refresh-scores` -- syncs the current week's
  schedule and live scores from ESPN, and once Week 18 is final, fills in
  the playoff seeds (one time).

Each cron-job.org job needs a request header
`Authorization: Bearer <CRON_SECRET>` (the same `CRON_SECRET` set in
Vercel). Without it the routes answer 401.

**If a job stops:** cron-job.org automatically disables a job after too
many failed runs and emails you. Fix the cause (the response body in the
job's history shows the error), then re-enable the job in your
cron-job.org account -- it won't turn itself back on.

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

Top 4 in the regular-season standings make it. Picks are against the
spread, due by each game's kickoff, hidden from others until it starts,
and final once made. Full rules are on the site's **Playoffs** tab and in
`lib/playoffs.js`.

- **Wild Card:** seeds 3 & 4 pick 5 of the 6 games, plus a total-points
  guess on the tiebreaker game (the weekend's last game unless you choose
  another in Commissioner Tools). Higher score advances; tie goes to the
  closer guess, then the better seed. Seeds 1 & 2 have a bye.
- **Divisional:** seeds 1 & 2 and the Wild Card winner pick all 4 games.
  Highest score wins the league.
- **Ties for first** go on, only those players, to the Conference
  Championships (both games), then the Super Bowl, then the closest guess
  at the Super Bowl's total points, then the better seed.

Setup:
1. Any time before mid-January: **Commissioner Tools -> Playoff seeds ->
   Create the playoff weeks**. It uses the NFL's real playoff dates from
   ESPN; clicking it again just updates the dates.
2. Seeds fill in automatically from the standings once every
   regular-season game through Week 18 is final (if there's a tie in the
   top 5, set them by hand). You can change seeds any time.
3. Games appear on their own once the NFL sets each round's matchups.

## What's simplified for v1 (safe to improve later)

- **One league per person** -- pages assume each signed-in person belongs
  to exactly one league. Fine for everyone in one family league; would
  need a league-switcher if someone's ever in more than one.
- **No self-service password reset** -- people sign in with a login name,
  not an email, so a forgotten password goes through the commissioner
  (**Set login**).
- **Playoff odds** are a Monte Carlo simulation of the remaining picks,
  with skill estimates based on published research on picking against the
  spread (see the comments in `app/playoffs/page.js`).
- **Week/game creation** in Commissioner Tools is manual for the live week
  too, unless you rely on the odds cron to auto-create games from the
  current NFL slate.

## Local development

```bash
npm install
cp .env.example .env.local   # fill in your real values
npm run dev
```
