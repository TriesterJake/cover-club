// Pulls current NFL spreads from DraftKings via The Odds API
// (https://the-odds-api.com), free tier: no card required, ~500 credits/mo.
// A family-league volume (checked every 15-30 min, NFL spreads only, one
// region) comfortably fits inside the free tier.

// The Odds API returns full team names ("Kansas City Chiefs"); ESPN and
// the rest of this app use standard abbreviations ("KC"). Normalizing
// here means every game, from either source, is stored and matched
// consistently.
const TEAM_ABBR = {
  "Arizona Cardinals": "ARI", "Atlanta Falcons": "ATL", "Baltimore Ravens": "BAL", "Buffalo Bills": "BUF",
  "Carolina Panthers": "CAR", "Chicago Bears": "CHI", "Cincinnati Bengals": "CIN", "Cleveland Browns": "CLE",
  "Dallas Cowboys": "DAL", "Denver Broncos": "DEN", "Detroit Lions": "DET", "Green Bay Packers": "GB",
  "Houston Texans": "HOU", "Indianapolis Colts": "IND", "Jacksonville Jaguars": "JAX", "Kansas City Chiefs": "KC",
  "Las Vegas Raiders": "LV", "Los Angeles Chargers": "LAC", "Los Angeles Rams": "LAR", "Miami Dolphins": "MIA",
  "Minnesota Vikings": "MIN", "New England Patriots": "NE", "New Orleans Saints": "NO", "New York Giants": "NYG",
  "New York Jets": "NYJ", "Philadelphia Eagles": "PHI", "Pittsburgh Steelers": "PIT", "San Francisco 49ers": "SF",
  "Seattle Seahawks": "SEA", "Tampa Bay Buccaneers": "TB", "Tennessee Titans": "TEN", "Washington Commanders": "WSH",
};
function toAbbr(fullName) { return TEAM_ABBR[fullName] || fullName; }

// Reverse lookup by mascot name (the last word of the full team name,
// e.g. "Raiders", "Commanders") -- every NFL mascot name is unique, and
// this stays correct even when a data source formats/abbreviates the
// rest of the team name differently (this is what SharpAPI's "LVR" vs
// our own "LV" for the Raiders, and "WAS" vs "WSH" for Washington,
// turned out to be: two sources with two different abbreviation
// conventions, which the game-matching logic then saw as two different
// teams and created a duplicate game for).
const TEAM_ABBR_BY_MASCOT = {};
for (const [fullName, abbr] of Object.entries(TEAM_ABBR)) {
  const mascot = fullName.split(" ").pop();
  TEAM_ABBR_BY_MASCOT[mascot] = abbr;
}
function toAbbrRobust(fullName) {
  if (TEAM_ABBR[fullName]) return TEAM_ABBR[fullName];
  const mascot = fullName.trim().split(" ").pop();
  return TEAM_ABBR_BY_MASCOT[mascot] || fullName;
}

// Fetches with a hard timeout so a slow third-party API fails fast with a
// clear error, instead of silently eating the whole request's time budget
// and causing the cron job itself to time out with no useful error at all.
export async function fetchWithTimeout(url, options = {}, ms = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    // cache: "no-store" is important here -- Next.js caches fetch() by
    // default, which would otherwise silently serve a stale response
    // instead of actually hitting the odds/scores APIs fresh each time.
    return await fetch(url, { cache: "no-store", ...options, signal: controller.signal });
  } catch (e) {
    if (e.name === "AbortError") throw new Error(`Request to ${url} timed out after ${ms}ms`);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

const SHARPAPI_BASE = "https://api.sharpapi.io/api/v1";

// Fetches every page of a SharpAPI list endpoint (capped at 5 pages, to
// stay well inside the free tier's 12 requests/minute).
async function fetchSharpApiPages(base) {
  const data = [];
  let cursor = null;
  for (let page = 0; page < 5; page++) {
    const url = cursor ? `${base}&cursor=${encodeURIComponent(cursor)}` : base;
    const res = await fetchWithTimeout(url, { headers: { "X-API-Key": process.env.SHARPAPI_KEY } });
    if (!res.ok) throw new Error(`SharpAPI error: ${res.status} ${await res.text()}`);
    const body = await res.json();
    data.push(...(body.data || []));
    if (!body.pagination?.has_more || !body.pagination?.next_cursor) break;
    cursor = body.pagination.next_cursor;
  }
  return data;
}

// Switched from The Odds API to SharpAPI: same idea (free tier, real
// DraftKings sportsbook odds, no scraping), but a much larger free
// request budget (12/min = ~17,280/day, vs ~16/day before) and an
// explicitly documented 60-second data delay on the free tier -- tighter
// than what we were effectively getting before. Requires a free API key
// from sharpapi.io, set as SHARPAPI_KEY.
export async function fetchDraftKingsSpreads() {
  // is_main_line=true is essential: without it SharpAPI returns ~40
  // alternate spreads per game per side, so a 200-row page only covered
  // the first 2-3 games and every other game's line silently went stale.
  // We also follow pagination as a safety net, so a truncated response
  // can never again quietly drop games.
  const base =
    `${SHARPAPI_BASE}/odds?league=nfl&sportsbook=draftkings&market=point_spread&is_main_line=true&limit=200`;

  const data = await fetchSharpApiPages(base);

  // The API returns one row per (event, selection) -- two rows per game
  // (home side and away side of the same spread market), not one row
  // per game. We only need the home-team row; the away side is always
  // its exact mirror for a standard point spread.
  //
  // Main lines only (filtered server-side above). If a line is briefly
  // unclassified mid-move, the game just keeps its previous value until
  // the next refresh -- far better than risking an alternate line. Live
  // (in-game) lines are skipped too. If more than one candidate remains
  // for a game, keep the most recent.
  const byEvent = {};
  for (const row of data) {
    if (row.selection_type !== "home") continue;
    if (row.is_alternate_line === true || row.is_live === true) continue;
    const existing = byEvent[row.event_id];
    if (existing && new Date(existing.timestamp) >= new Date(row.timestamp)) continue;

    const homeAbbr = toAbbrRobust(row.home_team);
    const awayAbbr = toAbbrRobust(row.away_team);
    byEvent[row.event_id] = {
      home_team: homeAbbr,
      away_team: awayAbbr,
      kickoff_at: row.event_start_time,
      ref_spread_home: row.line,
      odds_api_event_id: row.event_id,
      timestamp: row.timestamp,
    };
  }

  // In December 2026 SharpAPI stopped including event_start_time on odds
  // rows, which crashed every refresh. Look missing kickoffs up from the
  // events endpoint, which uses the same event ids.
  const spreads = Object.values(byEvent);
  const hasKickoff = (s) => Boolean(s.kickoff_at) && !Number.isNaN(Date.parse(s.kickoff_at));
  if (!spreads.every(hasKickoff)) {
    const events = await fetchSharpApiPages(
      `${SHARPAPI_BASE}/events?league=nfl&sportsbook=draftkings&limit=200`
    );
    const startTimes = new Map(events.map((e) => [e.id, e.start_time]));
    for (const s of spreads) {
      if (!hasKickoff(s)) s.kickoff_at = startTimes.get(s.odds_api_event_id);
    }
  }

  // One game without a usable kickoff shouldn't block the rest -- but if
  // none have one, fail loudly rather than letting every line go stale.
  const usable = spreads.filter(hasKickoff);
  if (usable.length < spreads.length) {
    console.warn("refresh-odds: no kickoff time for", spreads.filter((s) => !hasKickoff(s)).map((s) => s.odds_api_event_id));
  }
  if (spreads.length > 0 && usable.length === 0) {
    throw new Error("SharpAPI returned odds but no usable kickoff times");
  }
  return usable;
}

// Upserts fetched spreads into `games` for a given week. Only fills
// ref_spread_home for games that don't have one yet (a game's default
// display line shouldn't jump around after it's been created -- individual
// PICKS freeze their own line regardless, but we don't want the pick
// screen's suggested default flickering on every refresh).
// Refreshes odds for an entire league at once: fetches every upcoming
// DraftKings game, and for each one, finds the week whose start_date/
// end_date range contains its kickoff and inserts it there. Games that
// don't fall inside any known week's range are skipped -- the
// commissioner can always add those by hand if needed (e.g. before the
// season's weeks have been set up yet).
// NFL scheduling is conventionally thought of in US Eastern time, but
// kickoff timestamps come back in UTC -- a Monday 8:20pm ET game is
// already past midnight UTC (next calendar day), so comparing raw UTC
// dates against week boundaries can push late games into the wrong week.
// Convert to Eastern first.
function kickoffDateEastern(isoString) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date(isoString));
}

export async function refreshOddsForLeague(supabaseAdmin, leagueId) {
  const spreads = await fetchDraftKingsSpreads();
  if (spreads.length === 0) return [];

  const { data: weeks } = await supabaseAdmin
    .from("weeks")
    .select("id, type, start_date, end_date")
    .eq("league_id", leagueId)
    .not("start_date", "is", null);
  // If a playoff week's dates overlap the last regular-season week, the
  // playoff week wins, so playoff games land in the right round.
  const weekList = [...(weeks || [])].sort((a, b) => (a.type === "regular") - (b.type === "regular"));

  // ONE query for every existing game in every week, instead of one query
  // per game. (The old version looked up each week's games separately for
  // every spread -- and because those lookups all started at the same
  // moment, it ran the same query once per game, i.e. roughly 200
  // database requests per refresh. That was the main source of Supabase
  // log volume.)
  const weekIds = weekList.map((w) => w.id);
  const { data: allGames } = weekIds.length
    ? await supabaseAdmin
        .from("games")
        .select("id, week_id, home_team, away_team, ref_spread_home, kickoff_at, status")
        .in("week_id", weekIds)
    : { data: [] };
  const keyOf = (weekId, home, away) => `${weekId}|${home}|${away}`;
  const existing = new Map((allGames || []).map((g) => [keyOf(g.week_id, g.home_team, g.away_team), g]));

  const now = new Date();
  const results = [];
  const updates = []; // only games whose line actually changed
  const inserts = new Map(); // new games, de-duplicated by week+teams

  for (const s of spreads) {
    const kickoffDate = kickoffDateEastern(s.kickoff_at);
    const week = weekList.find((w) => kickoffDate >= w.start_date && kickoffDate <= w.end_date);
    if (!week) { results.push({ ...s, action: "skipped (no matching week)" }); continue; }

    const match = existing.get(keyOf(week.id, s.home_team, s.away_team));
    if (match) {
      // Keep the displayed line in sync with DraftKings' current value --
      // but only BEFORE kickoff. Once a game has started, the sportsbook's
      // number can turn into an in-game line, and we don't want that
      // overwriting the real pregame/closing line. Already-locked picks
      // are unaffected either way (each pick freezes its own line).
      const started = match.status !== "scheduled" || new Date(match.kickoff_at) <= now;
      const lineChanged =
        s.ref_spread_home !== null &&
        (match.ref_spread_home === null || Number(s.ref_spread_home) !== Number(match.ref_spread_home));
      if (lineChanged && !started) {
        updates.push({ id: match.id, ref_spread_home: s.ref_spread_home });
      }
      results.push({ ...s, action: "matched", week_id: week.id });
    } else {
      inserts.set(keyOf(week.id, s.home_team, s.away_team), {
        week_id: week.id,
        home_team: s.home_team,
        away_team: s.away_team,
        kickoff_at: s.kickoff_at,
        ref_spread_home: s.ref_spread_home,
      });
      results.push({ ...s, action: "created", week_id: week.id });
    }
  }

  // Nothing changed -> no writes at all.
  await Promise.all(
    updates.map((u) => supabaseAdmin.from("games").update({ ref_spread_home: u.ref_spread_home }).eq("id", u.id))
  );
  if (inserts.size) {
    const rows = [...inserts.values()];
    // One batched insert; if it hits the unique (week, home, away) guard
    // because another job just created the same game, fall back to
    // inserting one at a time so a single clash can't block the rest.
    const { error } = await supabaseAdmin.from("games").insert(rows);
    if (error) {
      for (const row of rows) await supabaseAdmin.from("games").insert(row);
    }
  }
  return results;
}

// Legacy single-week version, kept for leagues that haven't set up dated
// weeks yet -- clusters games into whatever week is passed in.
export async function refreshOddsForWeek(supabaseAdmin, weekId) {
  const allSpreads = await fetchDraftKingsSpreads();
  if (allSpreads.length === 0) return [];

  // The Odds API returns every future game it currently has lines for --
  // not just "this week's" games, since NFL weeks aren't a concept it
  // knows about. Keep only the nearest cluster (one NFL week typically
  // spans Thursday through Monday night, so a 6-day window from the
  // earliest upcoming kickoff safely captures just that slate).
  const sorted = [...allSpreads].sort((a, b) => new Date(a.kickoff_at) - new Date(b.kickoff_at));
  const earliest = new Date(sorted[0].kickoff_at);
  const windowEnd = new Date(earliest.getTime() + 6 * 24 * 60 * 60 * 1000);
  const spreads = sorted.filter((s) => new Date(s.kickoff_at) <= windowEnd);

  const { data: existingGames } = await supabaseAdmin
    .from("games")
    .select("id, home_team, away_team, ref_spread_home")
    .eq("week_id", weekId);

  const results = [];
  for (const s of spreads) {
    const match = existingGames?.find(
      (g) => g.home_team === s.home_team && g.away_team === s.away_team
    );
    if (match) {
      if (s.ref_spread_home !== null && s.ref_spread_home !== match.ref_spread_home) {
        await supabaseAdmin.from("games").update({ ref_spread_home: s.ref_spread_home }).eq("id", match.id);
      }
      results.push({ ...s, action: "matched" });
    } else {
      await supabaseAdmin.from("games").insert({
        week_id: weekId,
        home_team: s.home_team,
        away_team: s.away_team,
        kickoff_at: s.kickoff_at,
        ref_spread_home: s.ref_spread_home,
      });
      results.push({ ...s, action: "created" });
    }
  }
  return results;
}