import { NextResponse } from "next/server";
import { supabaseServer, supabaseAdmin } from "@/lib/supabaseServer";
import { loadPlayoffState, eligibleUserIds, notEligibleReason, hasTotalTiebreaker, tiebreakerGame, hasStarted } from "@/lib/playoffs";

// Locks in someone's total-points guess for a playoff week's tiebreaker
// game. Like picks: due by that game's kickoff, and final once submitted.
export async function POST(request) {
  const body = await request.json().catch(() => ({}));
  const total = Number(body.total);
  if (!Number.isInteger(total) || total < 0 || total > 200) {
    return NextResponse.json({ error: "Enter a whole number of total points, from 0 to 200." }, { status: 400 });
  }

  const supabase = supabaseServer();
  const { data: { user }, error: userErr } = await supabase.auth.getUser();
  if (userErr || !user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const admin = supabaseAdmin();
  const { data: week } = await admin.from("weeks").select("*").eq("id", body.weekId).maybeSingle();
  if (!week || !hasTotalTiebreaker(week)) return NextResponse.json({ error: "This week has no total-points tiebreaker." }, { status: 400 });

  const { data: membership } = await admin
    .from("league_members").select("league_id").eq("user_id", user.id).eq("league_id", week.league_id).maybeSingle();
  if (!membership) return NextResponse.json({ error: "That week isn't in your league." }, { status: 403 });

  const state = await loadPlayoffState(admin, week.league_id);
  if (!eligibleUserIds(state, week).includes(user.id)) {
    return NextResponse.json({ error: notEligibleReason(state, week) }, { status: 403 });
  }

  const { data: games } = await admin.from("games").select("id, status, kickoff_at").eq("week_id", week.id);
  const game = tiebreakerGame(week, games || []);
  if (!game) return NextResponse.json({ error: "The tiebreaker game hasn't been added yet." }, { status: 400 });
  if (hasStarted(game)) return NextResponse.json({ error: "The tiebreaker game has already started -- guesses lock at kickoff." }, { status: 400 });

  const { error } = await admin.from("tiebreakers").insert({ week_id: week.id, user_id: user.id, total_points: total });
  if (error) {
    const msg = error.code === "23505" ? "You already entered your tiebreaker -- it's final."
      : /tiebreakers/.test(error.message) && /exist|schema cache/.test(error.message) ? "Tiebreakers aren't set up yet. Ask the commissioner to run the latest database update." : error.message;
    return NextResponse.json({ error: msg }, { status: 400 });
  }
  return NextResponse.json({ ok: true });
}
