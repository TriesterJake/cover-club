import { NextResponse } from "next/server";
import { supabaseServer, supabaseAdmin } from "@/lib/supabaseServer";
import { pickCurrentWeek } from "@/lib/currentWeek";
import { isPlayoffWeek, loadPlayoffState, eligibleUserIds, playoffStatus, pickLimitFor, hasTotalTiebreaker, tiebreakerGame, hasStarted, roundName } from "@/lib/playoffs";

export async function GET(request) {
  const { searchParams } = new URL(request.url);
  const requestedWeekId = searchParams.get("weekId");

  const supabase = supabaseServer();
  const { data: { user }, error: userErr } = await supabase.auth.getUser();
  if (userErr || !user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const admin = supabaseAdmin();

  const { data: membership } = await admin
    .from("league_members")
    .select("league_id, role")
    .eq("user_id", user.id)
    .limit(1)
    .maybeSingle();
  if (!membership) return NextResponse.json({ userId: user.id, membership: null });

  let week = null;
  if (requestedWeekId) {
    const { data } = await admin.from("weeks").select("*").eq("id", requestedWeekId).single();
    week = data;
  } else {
    const { data: allWeeks } = await admin
      .from("weeks")
      .select("*")
      .eq("league_id", membership.league_id);
    week = pickCurrentWeek(allWeeks || []);
  }
  if (!week) return NextResponse.json({ userId: user.id, membership, week: null });

  const { data: games } = await admin
    .from("games")
    .select("*")
    .eq("week_id", week.id)
    .order("kickoff_at", { ascending: true });

  const gameIds = (games || []).map((g) => g.id);
  const { data: allPicks } = gameIds.length
    ? await admin.from("picks").select("*").in("game_id", gameIds)
    : { data: [] };

  // Enforce the hide-until-kickoff rule here in code, since we can't rely
  // on the database's own row-level checks right now: your own picks
  // always show; other people's only show once that specific game has
  // started or gone final.
  const now = new Date();
  const visiblePicks = (allPicks || []).filter((p) => {
    if (p.user_id === user.id) return true;
    const g = games.find((g) => g.id === p.game_id);
    return g && (g.status !== "scheduled" || new Date(g.kickoff_at) <= now);
  });

  const { data: leagueMembers } = await admin
    .from("league_members")
    .select("user_id, profiles(display_name)")
    .eq("league_id", membership.league_id);
  let members = (leagueMembers || []).map((m) => ({ user_id: m.user_id, display_name: m.profiles?.display_name }));

  // Regular weeks: everyone picks up to the league's weekly limit.
  // Playoff weeks: only that round's players pick (see lib/playoffs.js).
  const { data: league } = await admin.from("leagues").select("picks_per_week").eq("id", membership.league_id).single();
  const pickLimit = pickLimitFor(week, (games || []).length, league?.picks_per_week ?? 5);
  let playoff = null;
  if (isPlayoffWeek(week)) {
    const state = await loadPlayoffState(admin, membership.league_id);
    const eligible = eligibleUserIds(state, week);
    const nameOf = Object.fromEntries(members.map((m) => [m.user_id, m.display_name]));
    members = members.filter((m) => eligible.includes(m.user_id));

    // Total-points tiebreaker: your own guess always shows; everyone
    // else's only once the tiebreaker game has kicked off.
    let tiebreaker = null;
    const tbGame = tiebreakerGame(week, games || []);
    if (hasTotalTiebreaker(week) && tbGame) {
      const { data: tbs } = await admin.from("tiebreakers").select("user_id, total_points").eq("week_id", week.id);
      const started = hasStarted(tbGame, now);
      tiebreaker = {
        gameId: tbGame.id,
        locked: started,
        mine: (tbs || []).find((t) => t.user_id === user.id)?.total_points ?? null,
        others: started ? (tbs || []).filter((t) => t.user_id !== user.id && eligible.includes(t.user_id)) : [],
        actualTotal: tbGame.status === "final" ? Number(tbGame.home_score) + Number(tbGame.away_score) : null,
      };
    }
    const status = playoffStatus(state, week, user.id, nameOf);
    playoff = {
      round: roundName(week.type),
      canPick: eligible.includes(user.id),
      status,
      seedOf: state.seedOf,
      tiebreaker,
    };
  }

  return NextResponse.json({
    userId: user.id,
    membership,
    week,
    games: games || [],
    picks: visiblePicks,
    members,
    pickLimit,
    playoff,
  });
}