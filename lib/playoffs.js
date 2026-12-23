// League playoff format, one round per NFL playoff weekend:
//
//   Round 1, Wild Card (playoff_r1): only seeds 3 and 4 pick, 5 of the 6
//     games. Higher total advances. Tie: closest guess at the combined score
//     of the week's tiebreaker game (the last game, unless the commissioner
//     picks another), then the better seed.
//   Round 2, Divisional (playoff_r2): seeds 1 and 2 plus the round 1 winner
//     pick all 4 games. Highest total wins the league. Everyone tied for
//     first moves on to round 3; everyone else is out.
//   Round 3, Conference Championships (playoff_r3): only if round 2 was tied.
//     The tied people pick both games; highest total wins. Still tied: round 4.
//   Round 4, Super Bowl (playoff_r4): only if round 3 was still tied. Pick the
//     game; tie: closest guess at the Super Bowl's combined score, then the
//     better seed.
//
// A round's score counts only that round's games. A pick not made is 0.

export const PLAYOFF_TYPES = ["playoff_r1", "playoff_r2", "playoff_r3", "playoff_r4"];
export const isPlayoffWeek = (week) => !!week && PLAYOFF_TYPES.includes(week.type);

export const ROUNDS = {
  playoff_r1: { n: 1, name: "Wild Card", hasTotalTiebreaker: true },
  playoff_r2: { n: 2, name: "Divisional" },
  playoff_r3: { n: 3, name: "Conference Championships" },
  playoff_r4: { n: 4, name: "Super Bowl", hasTotalTiebreaker: true },
};
export const roundName = (type) => ROUNDS[type]?.name || "";
export const hasTotalTiebreaker = (week) => !!ROUNDS[week?.type]?.hasTotalTiebreaker;

const R1_PICKS = 5;

// How many games someone may pick in a week.
export function pickLimitFor(week, gameCount, picksPerWeek = 5) {
  if (!isPlayoffWeek(week)) return picksPerWeek;
  return week.type === "playoff_r1" ? Math.min(R1_PICKS, gameCount) : gameCount;
}

// The game whose combined score breaks ties: the one the commissioner
// chose, or else the week's last game to kick off.
export function tiebreakerGame(week, games) {
  if (!hasTotalTiebreaker(week) || !games?.length) return null;
  const chosen = week.tiebreaker_game_id && games.find((g) => g.id === week.tiebreaker_game_id);
  if (chosen) return chosen;
  return [...games].sort((a, b) => new Date(b.kickoff_at) - new Date(a.kickoff_at) || String(b.id).localeCompare(String(a.id)))[0];
}

export const hasStarted = (game, now = new Date()) =>
  !!game && (game.status !== "scheduled" || new Date(game.kickoff_at) <= now);

async function loadRound(admin, week, ids) {
  const empty = { week, ids, points: {}, guesses: {}, games: [], complete: false, tbGame: null, actualTotal: null };
  if (!week) return empty;
  const { data: games } = await admin
    .from("games").select("id, status, kickoff_at, home_score, away_score").eq("week_id", week.id);
  const points = Object.fromEntries(ids.map((id) => [id, 0]));
  const guesses = {};
  if (ids.length) {
    const [{ data: graded }, { data: tbs }] = await Promise.all([
      admin.from("graded_picks").select("user_id, points").eq("week_id", week.id).eq("game_status", "final").in("user_id", ids),
      hasTotalTiebreaker(week)
        ? admin.from("tiebreakers").select("user_id, total_points").eq("week_id", week.id).in("user_id", ids)
        : Promise.resolve({ data: [] }),
    ]);
    (graded || []).forEach((g) => { points[g.user_id] += Number(g.points); });
    (tbs || []).forEach((t) => { guesses[t.user_id] = t.total_points; });
  }
  const list = games || [];
  const tbGame = tiebreakerGame(week, list);
  const actualTotal = tbGame?.status === "final" ? Number(tbGame.home_score) + Number(tbGame.away_score) : null;
  const complete = list.length > 0 && list.every((g) => g.status === "final");
  return { week, ids, points, guesses, games: list, complete, tbGame, actualTotal };
}

// Orders a round's players best-first. With useTotal, ties on points go to
// whoever guessed closest to the tiebreaker game's combined score (no guess
// counts as farthest), then to the better seed.
function rank(round, seedOf, useTotal) {
  const miss = (id) => {
    const g = round.guesses[id];
    return useTotal && g != null && round.actualTotal != null ? Math.abs(g - round.actualTotal) : Infinity;
  };
  return [...round.ids].sort((a, b) =>
    round.points[b] - round.points[a] ||
    (useTotal ? miss(a) - miss(b) : 0) ||
    seedOf[a] - seedOf[b]);
}

// Everyone tied for the most points (rounds 2 and 3 send all of them on).
function leaders(round) {
  if (!round.ids.length) return [];
  const top = Math.max(...round.ids.map((id) => round.points[id]));
  return round.ids.filter((id) => round.points[id] === top);
}

export async function loadPlayoffState(admin, leagueId) {
  const [{ data: members }, { data: weeks }] = await Promise.all([
    admin.from("league_members").select("user_id, playoff_seed").eq("league_id", leagueId).not("playoff_seed", "is", null),
    admin.from("weeks").select("*").eq("league_id", leagueId).in("type", PLAYOFF_TYPES).order("week_number"),
  ]);
  const seeds = {};
  const seedOf = {};
  (members || []).forEach((m) => { seeds[m.playoff_seed] = m.user_id; seedOf[m.user_id] = m.playoff_seed; });
  const weekOf = (type) => (weeks || []).find((w) => w.type === type) || null;

  // Round 1: seeds 3 and 4.
  const r1 = await loadRound(admin, weekOf("playoff_r1"), [seeds[3], seeds[4]].filter(Boolean));
  r1.winner = r1.complete && r1.ids.length === 2 ? rank(r1, seedOf, true)[0] : null;
  r1.decided = !!r1.winner;

  // Round 2: seeds 1 and 2 can pick right away; the round 1 winner joins once decided.
  const r2 = await loadRound(admin, weekOf("playoff_r2"), [seeds[1], seeds[2], r1.winner].filter(Boolean));
  r2.decided = r2.complete && !!r1.winner && r2.ids.length === 3;
  r2.advancing = r2.decided ? leaders(r2) : [];
  let champion = r2.advancing.length === 1 ? r2.advancing[0] : null;

  // Round 3: only if round 2 ended tied for first.
  const r3 = await loadRound(admin, weekOf("playoff_r3"), r2.advancing.length > 1 ? r2.advancing : []);
  r3.decided = r3.complete && r3.ids.length > 1;
  r3.advancing = r3.decided ? leaders(r3) : [];
  if (!champion && r3.advancing.length === 1) champion = r3.advancing[0];

  // Round 4: only if round 3 was still tied. Always produces a winner.
  const r4 = await loadRound(admin, weekOf("playoff_r4"), r3.advancing.length > 1 ? r3.advancing : []);
  r4.decided = r4.complete && r4.ids.length > 1;
  if (!champion && r4.decided) champion = rank(r4, seedOf, true)[0];

  return { seeds, seedOf, rounds: { playoff_r1: r1, playoff_r2: r2, playoff_r3: r3, playoff_r4: r4 }, champion };
}

// Who may pick in this week. null = everyone (a regular-season week).
export function eligibleUserIds(state, week) {
  if (!isPlayoffWeek(week)) return null;
  return state.rounds[week.type]?.ids || [];
}

// Rounds 3 and 4 only happen after a tie for first in the round before.
function roundStillNeeded(state, type) {
  const prev = { playoff_r3: "playoff_r2", playoff_r4: "playoff_r3" }[type];
  if (!prev) return true;
  const p = state.rounds[prev];
  return roundStillNeeded(state, prev) && (!p.decided || p.advancing.length > 1);
}

// What this person sees on the This Week tab during a playoff week:
//   kind "picking" | "bye" | "waiting" | "out" | "over"
export function playoffStatus(state, week, userId, nameOf = {}) {
  const type = week.type;
  const name = roundName(type);
  const seed = state.seedOf[userId];
  const { playoff_r1: r1, playoff_r2: r2, playoff_r3: r3 } = state.rounds;
  const ids = state.rounds[type]?.ids || [];
  const champName = state.champion ? (state.champion === userId ? "You" : nameOf[state.champion] || "Someone") : null;

  if (!Object.keys(state.seeds).length) {
    return { kind: "waiting", title: "Playoff seeds aren't set yet", message: "The commissioner sets the top 4 seeds once the regular season ends." };
  }
  if (type !== "playoff_r1" && !roundStillNeeded(state, type)) {
    return { kind: "over", title: state.champion === userId ? "You won the league! 🏆" : `${champName} won the league 🏆`,
      message: "The playoffs are over, so there's nothing to pick this week. You can still follow the games." };
  }
  if (ids.includes(userId)) {
    const tied = type === "playoff_r3" ? "You tied for first in the Divisional round, so " : type === "playoff_r4" ? "Still tied after the Conference Championships, so " : "";
    const what = type === "playoff_r1" ? "Pick 5 of the 6 games and guess the total points in the tiebreaker game. Higher score moves on."
      : type === "playoff_r2" ? "Pick all 4 games. Highest score wins the league; anyone tied for first plays on."
      : type === "playoff_r3" ? "pick both games. Highest score wins the league; still tied goes to the Super Bowl."
      : "pick the Super Bowl and guess its total points. Best pick wins; still tied, closest total wins.";
    return { kind: "picking", title: `${name}: you're in`, message: tied + what };
  }
  if (!seed) {
    return { kind: "out", title: "You're out", message: "You didn't make the playoffs this year, but you can still follow along on the Scoreboard and Playoffs tabs." };
  }
  if (type === "playoff_r1" && (seed === 1 || seed === 2)) {
    return { kind: "bye", title: "You've got a bye 😎", message: `As the ${seed} seed you skip the Wild Card round. You'll pick all 4 Divisional games next week against the other bye seed and the winner of this round.` };
  }
  // Seeds 3 and 4 waiting on round 1 to finish before round 2.
  if (type === "playoff_r2" && !r1.decided && (seed === 3 || seed === 4)) {
    return { kind: "waiting", title: "Waiting on the Wild Card round", message: "If you win the Wild Card round, you'll pick in this round too." };
  }
  // Rounds 3 and 4 before the previous round has finished.
  if ((type === "playoff_r3" && !r2.decided && r2.ids.includes(userId)) || (type === "playoff_r4" && !r3.decided && r3.ids.includes(userId))) {
    return { kind: "waiting", title: "Only needed if there's a tie", message: `This round only happens if last round ends tied for first. If you're part of that tie, you'll pick here.` };
  }
  const lostIn = r1.ids.includes(userId) && r1.decided ? "the Wild Card round"
    : r2.ids.includes(userId) && r2.decided ? "the Divisional round"
    : r3.ids.includes(userId) && r3.decided ? "the Conference Championships tiebreaker" : null;
  return { kind: "out", title: "You're out", message: `${lostIn ? `You were knocked out in ${lostIn}. ` : ""}You can still follow along on the Scoreboard and Playoffs tabs.` };
}

// A short reason shown when someone who can't pick tries to.
export function notEligibleReason(state, week) {
  const name = roundName(week.type);
  return `Only the players in this round (${name}) can pick these games.`;
}
