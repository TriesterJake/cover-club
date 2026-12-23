import { NextResponse } from "next/server";
import { supabaseServer, supabaseAdmin } from "@/lib/supabaseServer";

// Commissioner view and fixes for a week's total-points tiebreakers, any
// time (no kickoff lock), same as commissioner pick corrections.
async function commissionerWeek(weekId) {
  const supabase = supabaseServer();
  const { data: { user }, error: userErr } = await supabase.auth.getUser();
  if (userErr || !user) return { err: NextResponse.json({ error: "Not signed in" }, { status: 401 }) };
  const admin = supabaseAdmin();
  const { data: membership } = await admin
    .from("league_members").select("league_id, role").eq("user_id", user.id).limit(1).maybeSingle();
  if (!membership || membership.role !== "commissioner") {
    return { err: NextResponse.json({ error: "Only commissioners can do this" }, { status: 403 }) };
  }
  const { data: week } = await admin.from("weeks").select("id").eq("id", weekId).eq("league_id", membership.league_id).maybeSingle();
  if (!week) return { err: NextResponse.json({ error: "That week isn't in your league." }, { status: 404 }) };
  return { admin, user, week, leagueId: membership.league_id };
}

export async function GET(request) {
  const weekId = new URL(request.url).searchParams.get("weekId");
  const { err, admin, week } = await commissionerWeek(weekId);
  if (err) return err;
  const { data, error } = await admin.from("tiebreakers").select("user_id, total_points").eq("week_id", week.id);
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ tiebreakers: data || [] });
}

// { weekId, userId, total } sets or replaces a guess; total null clears it.
export async function POST(request) {
  const body = await request.json().catch(() => ({}));
  const { err, admin, user, week, leagueId } = await commissionerWeek(body.weekId);
  if (err) return err;
  if (body.total === null || body.total === "") {
    const { error } = await admin.from("tiebreakers").delete().eq("week_id", week.id).eq("user_id", body.userId);
    return error ? NextResponse.json({ error: error.message }, { status: 400 }) : NextResponse.json({ ok: true });
  }
  const total = Number(body.total);
  if (!Number.isInteger(total) || total < 0 || total > 200) {
    return NextResponse.json({ error: "Total points must be a whole number from 0 to 200." }, { status: 400 });
  }
  const { data: member } = await admin.from("league_members").select("user_id")
    .eq("user_id", body.userId).eq("league_id", leagueId).maybeSingle();
  if (!member) return NextResponse.json({ error: "That person isn't in your league." }, { status: 404 });
  const { error } = await admin.from("tiebreakers").upsert(
    { week_id: week.id, user_id: body.userId, total_points: total, entered_by: user.id, locked_at: new Date().toISOString() },
    { onConflict: "week_id,user_id" });
  return error ? NextResponse.json({ error: error.message }, { status: 400 }) : NextResponse.json({ ok: true });
}
