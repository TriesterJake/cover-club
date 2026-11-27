import { NextResponse } from "next/server";
import { supabaseServer, supabaseAdmin } from "@/lib/supabaseServer";
import { fetchAllRows } from "@/lib/fetchAllRows";
import { loadPlayoffState } from "@/lib/playoffs";

export async function GET() {
  const supabase = supabaseServer();
  const { data: { user }, error: userErr } = await supabase.auth.getUser();
  if (userErr || !user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const admin = supabaseAdmin();
  const { data: membership } = await admin
    .from("league_members").select("league_id, role").eq("user_id", user.id).limit(1).maybeSingle();
  if (!membership) return NextResponse.json({ isCommissioner: false, seeds: [], standings: [], weeksPlayed: 0, weeksRemaining: 0, picksPerWeek: 5, possiblePoints: 0 });

  const { data: leagueMembers } = await admin
    .from("league_members").select("user_id, playoff_seed, profiles(display_name)").eq("league_id", membership.league_id);

  const seeds = (leagueMembers || [])
    .filter((m) => m.playoff_seed)
    .sort((a, b) => a.playoff_seed - b.playoff_seed)
    .map((m) => ({ playoff_seed: m.playoff_seed, display_name: m.profiles?.display_name }));

  const { data: leagueWeeks } = await admin
    .from("weeks").select("id, start_date, end_date").eq("league_id", membership.league_id).eq("type", "regular");
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
  const completedWeeks = (leagueWeeks || []).filter((w) => w.end_date && w.end_date < today);
  const weeksPlayed = completedWeeks.length;
  const weeksRemaining = Math.max(0, (leagueWeeks || []).length - weeksPlayed);
  const completedWeekIds = completedWeeks.map((w) => w.id);

  // Everyone is treated as if they made a full set of picks every week:
  // a skipped pick is simply a point they didn't earn. So the points
  // available so far is the same for every person (weeks played x picks
  // per week), no matter how many picks they actually submitted.
  const { data: leagueRow } = await admin
    .from("leagues").select("picks_per_week").eq("id", membership.league_id).single();
  const picksPerWeek = leagueRow?.picks_per_week ?? 5;
  const possiblePoints = weeksPlayed * picksPerWeek;

  // Only pull results from weeks that have FULLY concluded -- the current
  // in-progress week's already-decided games (e.g. a Thursday night game)
  // are deliberately excluded here, even though they're real points on
  // the actual scoreboard. Mixing in a partial week's results is exactly
  // what caused the odds to swing oddly early in a week.
  const graded = completedWeekIds.length
    ? await fetchAllRows(() => admin.from("graded_picks").select("id, user_id, points")
        .eq("game_status", "final").in("week_id", completedWeekIds).order("id"))
    : [];
  const totals = {};
  const gamesDecided = {};
  (leagueMembers || []).forEach((m) => { totals[m.user_id] = 0; gamesDecided[m.user_id] = 0; });
  (graded || []).forEach((g) => {
    totals[g.user_id] = (totals[g.user_id] || 0) + Number(g.points);
    gamesDecided[g.user_id] = (gamesDecided[g.user_id] || 0) + 1;
  });

  const standings = (leagueMembers || []).map((m) => ({
    user_id: m.user_id, display_name: m.profiles?.display_name,
    pts: totals[m.user_id] || 0, gamesDecided: gamesDecided[m.user_id] || 0,
  }));

  // Live bracket results for the two playoff rounds.
  const state = await loadPlayoffState(admin, membership.league_id);
  const nameOf = Object.fromEntries((leagueMembers || []).map((m) => [m.user_id, m.profiles?.display_name]));
  const round = (week, r, winner) => week && {
    label: week.label,
    games: r.games,
    complete: r.complete,
    winner: winner ? nameOf[winner] : null,
    scores: r.ids.map((id) => ({ seed: state.seedOf[id], name: nameOf[id], pts: r.points[id] || 0 })),
  };
  const bracket = {
    r1: round(state.r1Week, state.r1, state.r1.winner),
    r2: round(state.r2Week, state.r2, state.champion),
    champion: state.champion ? nameOf[state.champion] : null,
  };

  return NextResponse.json({
    isCommissioner: membership.role === "commissioner", seeds, standings,
    weeksPlayed, weeksRemaining, picksPerWeek, possiblePoints, bracket,
  });
}