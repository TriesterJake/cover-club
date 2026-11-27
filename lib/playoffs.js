// League playoff format:
//   Round 1 (week type "playoff_r1"): only seeds 3 and 4 pick, and they pick
//     EVERY game that week (no 5-pick limit). Higher total advances.
//   Round 2 (week type "playoff_r2"): seeds 1 and 2 plus the round 1 winner
//     pick every game that week. Highest total wins the league.
// Ties go to the better (lower-numbered) seed.

export const PLAYOFF_TYPES = ["playoff_r1", "playoff_r2"];
export const isPlayoffWeek = (week) => !!week && PLAYOFF_TYPES.includes(week.type);

async function roundResult(admin, week, participantIds) {
  if (!week) return { points: {}, games: 0, complete: false };
  const { data: games } = await admin.from("games").select("id, status").eq("week_id", week.id);
  const points = Object.fromEntries(participantIds.map((id) => [id, 0]));
  if (participantIds.length) {
    const { data: graded } = await admin
      .from("graded_picks").select("user_id, points")
      .eq("week_id", week.id).eq("game_status", "final").in("user_id", participantIds);
    (graded || []).forEach((g) => { points[g.user_id] += Number(g.points); });
  }
  const complete = (games || []).length > 0 && games.every((g) => g.status === "final");
  return { points, games: (games || []).length, complete };
}

// Best total wins; ties go to the better seed. `seedOf` maps user id -> seed.
function leader(points, seedOf) {
  const ids = Object.keys(points);
  if (!ids.length) return null;
  return ids.sort((a, b) => points[b] - points[a] || seedOf[a] - seedOf[b])[0];
}

export async function loadPlayoffState(admin, leagueId) {
  const [{ data: members }, { data: weeks }] = await Promise.all([
    admin.from("league_members").select("user_id, playoff_seed").eq("league_id", leagueId).not("playoff_seed", "is", null),
    admin.from("weeks").select("*").eq("league_id", leagueId).in("type", PLAYOFF_TYPES).order("week_number"),
  ]);
  const seeds = {};
  const seedOf = {};
  (members || []).forEach((m) => { seeds[m.playoff_seed] = m.user_id; seedOf[m.user_id] = m.playoff_seed; });

  const r1Week = (weeks || []).find((w) => w.type === "playoff_r1") || null;
  const r2Week = (weeks || []).find((w) => w.type === "playoff_r2") || null;

  const r1Ids = [seeds[3], seeds[4]].filter(Boolean);
  const r1 = await roundResult(admin, r1Week, r1Ids);
  const r1Winner = r1.complete && r1Ids.length === 2 ? leader(r1.points, seedOf) : null;

  const r2Ids = [seeds[1], seeds[2], r1Winner].filter(Boolean);
  const r2 = await roundResult(admin, r2Week, r2Ids);
  const champion = r2.complete && r1Winner && r2Ids.length === 3 ? leader(r2.points, seedOf) : null;

  return { seeds, seedOf, r1Week, r2Week, r1: { ...r1, ids: r1Ids, winner: r1Winner }, r2: { ...r2, ids: r2Ids }, champion };
}

// Who may pick in this week. null = everyone (a regular-season week).
export function eligibleUserIds(state, week) {
  if (!isPlayoffWeek(week)) return null;
  return week.type === "playoff_r1" ? state.r1.ids : state.r2.ids;
}

// A plain-English reason shown to someone who can't pick this playoff week.
export function notEligibleReason(state, week) {
  if (week.type === "playoff_r1") {
    if (state.r1.ids.length < 2) return "Playoff seeds haven't been set yet.";
    return "Only seeds 3 and 4 pick in this round. You can still follow along.";
  }
  if (!state.r1.winner) return "The round 1 winner isn't decided yet, so this round can't open until it is.";
  return "Only seeds 1, 2 and the round 1 winner pick in this round. You can still follow along.";
}
