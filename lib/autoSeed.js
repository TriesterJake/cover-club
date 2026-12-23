import { fetchAllRows } from "./fetchAllRows";

// Fills playoff seeds 1-4 from the regular-season standings, once, as soon
// as every regular-season game (through Week 18) is final. Runs from the
// score refresh job. It never overwrites seeds: if any seed is already set,
// or it has already run once, it does nothing, so the commissioner can
// always change seeds by hand afterward.
//
// A tie anywhere in the top 5 would make the order a judgment call, so in
// that case it leaves the seeds for the commissioner to set.
export async function autoSeedIfReady(admin, leagueId) {
  const { data: league, error: leagueErr } = await admin
    .from("leagues").select("seeds_autofilled_at").eq("id", leagueId).single();
  if (leagueErr) return { skipped: `can't check league: ${leagueErr.message}` };
  if (league.seeds_autofilled_at) return { skipped: "already filled once" };

  const { data: members } = await admin
    .from("league_members").select("user_id, playoff_seed, profiles(display_name)").eq("league_id", leagueId);
  if ((members || []).some((m) => m.playoff_seed != null)) return { skipped: "seeds already set" };
  if ((members || []).length < 4) return { skipped: "fewer than 4 members" };

  const { data: weeks } = await admin.from("weeks").select("id, week_number").eq("league_id", leagueId).eq("type", "regular");
  const weekIds = (weeks || []).map((w) => w.id);
  if (!weekIds.length) return { skipped: "no regular-season weeks" };
  const lastWeek = [...weeks].sort((a, b) => b.week_number - a.week_number)[0];

  const { data: games } = await admin.from("games").select("id, week_id, status").in("week_id", weekIds);
  const lastWeekGames = (games || []).filter((g) => g.week_id === lastWeek.id);
  if (!lastWeekGames.length) return { skipped: `no games in week ${lastWeek.week_number} yet` };
  if ((games || []).some((g) => g.status !== "final")) return { skipped: "regular season not finished" };

  const graded = await fetchAllRows(() => admin.from("graded_picks").select("id, user_id, points")
    .eq("game_status", "final").in("week_id", weekIds).order("id"));
  const pts = Object.fromEntries(members.map((m) => [m.user_id, 0]));
  graded.forEach((g) => { if (g.user_id in pts) pts[g.user_id] += Number(g.points); });
  const ranked = members.map((m) => ({ id: m.user_id, name: m.profiles?.display_name, pts: pts[m.user_id] }))
    .sort((a, b) => b.pts - a.pts);

  const top = ranked.slice(0, 5);
  const tie = top.some((r, i) => i > 0 && r.pts === top[i - 1].pts);
  if (tie) return { skipped: "tie in the top 5 -- commissioner sets seeds", top };

  for (let i = 0; i < 4; i++) {
    const { error } = await admin.from("league_members").update({ playoff_seed: i + 1 })
      .eq("league_id", leagueId).eq("user_id", ranked[i].id);
    if (error) return { skipped: `couldn't save seed ${i + 1}: ${error.message}` };
  }
  await admin.from("leagues").update({ seeds_autofilled_at: new Date().toISOString() }).eq("id", leagueId);
  return { seeded: ranked.slice(0, 4).map((r, i) => `${i + 1}. ${r.name} (${r.pts})`) };
}
