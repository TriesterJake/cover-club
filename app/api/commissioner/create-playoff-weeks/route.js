import { NextResponse } from "next/server";
import { supabaseServer, supabaseAdmin } from "@/lib/supabaseServer";
import { fetchEspnPostseasonCalendar } from "@/lib/espnScores";
import { ROUNDS, PLAYOFF_TYPES } from "@/lib/playoffs";

// Creates the four playoff weeks (Wild Card, Divisional, Conference
// Championships, Super Bowl) using the real dates from ESPN's NFL
// calendar. Playoff weeks that already exist keep their picks; only their
// dates and labels are brought up to date.
export async function POST() {
  const supabase = supabaseServer();
  const { data: { user }, error: userErr } = await supabase.auth.getUser();
  if (userErr || !user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const admin = supabaseAdmin();
  const { data: membership } = await admin
    .from("league_members").select("league_id, role").eq("user_id", user.id).limit(1).maybeSingle();
  if (!membership || membership.role !== "commissioner") {
    return NextResponse.json({ error: "Only commissioners can do this" }, { status: 403 });
  }
  const leagueId = membership.league_id;

  const { data: league } = await admin.from("leagues").select("season_year").eq("id", leagueId).single();
  let calendar;
  try {
    // season_year is text (e.g. "2026" or "2026-27"); ESPN wants the starting year.
    const year = parseInt(String(league?.season_year || "").slice(0, 4)) || undefined;
    calendar = await fetchEspnPostseasonCalendar(year);
  } catch (e) {
    return NextResponse.json({ error: `Couldn't load the NFL playoff dates from ESPN: ${e.message}` }, { status: 502 });
  }
  const missing = PLAYOFF_TYPES.filter((t) => !calendar.some((c) => c.type === t));
  if (missing.length) {
    return NextResponse.json({ error: `ESPN's calendar is missing: ${missing.map((t) => ROUNDS[t].name).join(", ")}. Try again later, or add those weeks by hand.` }, { status: 502 });
  }

  const { data: weeks } = await admin.from("weeks").select("id, type, week_number").eq("league_id", leagueId);
  let nextNumber = Math.max(0, ...(weeks || []).map((w) => w.week_number)) + 1;

  const done = [];
  for (const type of PLAYOFF_TYPES) {
    const c = calendar.find((x) => x.type === type);
    const fields = { label: ROUNDS[type].name, start_date: c.start_date, end_date: c.end_date };
    const existing = (weeks || []).find((w) => w.type === type);
    const { error } = existing
      ? await admin.from("weeks").update(fields).eq("id", existing.id)
      : await admin.from("weeks").insert({ ...fields, league_id: leagueId, type, week_number: nextNumber++ });
    if (error) {
      const hint = /weeks_type_check/.test(error.message) ? " Run supabase/migrations/0012_playoff_rounds.sql in the Supabase SQL editor first." : "";
      return NextResponse.json({ error: error.message + hint, done }, { status: 400 });
    }
    done.push(`${fields.label} (${c.start_date} to ${c.end_date})${existing ? " updated" : ""}`);
  }
  return NextResponse.json({ ok: true, weeks: done });
}
