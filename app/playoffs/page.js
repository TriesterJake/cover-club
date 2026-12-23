"use client";
import { useEffect, useState } from "react";
import { fetchJsonWithRetry } from "@/lib/fetchJson";
import Nav from "@/components/Nav";
import { fmtLine } from "@/lib/grading";
import { teamLogo } from "@/lib/teamNames";

// Monte Carlo simulation: plays out everyone's remaining picks many times
// and counts how often each person finishes in the top 4.
//
// What went wrong before (it showed people at 100% who could still miss):
//   1. Weekly luck was too small. It added a fixed +-0.8 points a week,
//      but 5 near-coin-flip picks really swing about +-1.1 points a week.
//      That made leads look much safer than they are.
//   2. 99.5% and up was rounded to "100%", so a strong favorite looked
//      locked in.
// Now each remaining pick is simulated as a win, push or loss, and 100% or
// 0% is shown only when it's mathematically certain (see clinchStatus).
// How much of someone's record is real skill. Two peer-reviewed studies:
//  - Levitt (2004, Economic Journal 114:223-246): ~20,000 NFL picks against
//    the spread by 285 high-stakes contest bettors. No evidence that skill
//    differed between bettors; past top-quartile bettors were projected to
//    win only 49.0% of later picks, and past record explained almost none
//    of future results (R^2 = 0.0004).
//  - Metz & Jog (2023, Applied Economics Letters 30:2525-2529): Westgate
//    SuperContest 2013-18. Entrants as a group did no better than a coin
//    flip, though the more skilled entrants avoided one common bias.
// Neither found zero skill for certain, and a family league has a wider mix
// of pickers than a high-stakes contest, so we allow a real but modest
// spread: true win rates that differ by about +-2.5 points from person to
// person (e.g. 47.5% to 52.5%). As a prior that's 0.25 / 0.025^2 = 400
// picks at the league-average rate, which is how far each record is pulled
// toward the average.
const SKILL_SD = 0.025;
const PRIOR_WEIGHT = 0.25 / (SKILL_SD * SKILL_SD); // = 400
const PUSH_RATE = 0.03; // share of picks that land exactly on the number

function normal() {
  // Standard normal draw (Box-Muller).
  const u = 1 - Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * Math.random());
}

// Exact checks, no simulation. Clinched: even scoring 0 the rest of the way,
// fewer than 4 others could catch them, even if every other player hit every
// pick (ties count against them, to be safe). Eliminated: 4 people are already
// ahead of the most points they can reach.
function clinchStatus(standings, maxRemaining) {
  const status = {};
  standings.forEach((s) => {
    const others = standings.filter((o) => o.user_id !== s.user_id);
    const canCatch = others.filter((o) => o.pts + maxRemaining >= s.pts).length;
    const alreadyBeyond = others.filter((o) => o.pts > s.pts + maxRemaining).length;
    status[s.user_id] = canCatch < 4 ? "clinched" : alreadyBeyond >= 4 ? "eliminated" : "open";
  });
  return status;
}

// Everyone is treated as making a full set of picks every week, whether
// or not they actually did: a skipped pick is just a point not earned.
// So every person's rate is (points earned) / (points available so far),
// and the points available so far (weeks played x picks per week) is the
// same number for everyone.
function estimatePlayoffOdds(standings, weeksRemaining, possiblePoints, picksPerWeek = 5, trials = 5000) {
  const remainingPicks = Math.max(0, weeksRemaining) * picksPerWeek;
  const status = clinchStatus(standings, remainingPicks);
  const result = {};
  const settled = (s) => { result[s.user_id] = status[s.user_id] === "clinched" ? 100 : 0; };

  if (remainingPicks === 0) {
    standings.forEach(settled);
    return { pct: result, status };
  }

  const totalPoints = standings.reduce((sum, s) => sum + s.pts, 0);
  const totalAvailable = standings.length * possiblePoints;
  const leagueRate = totalAvailable > 0 ? totalPoints / totalAvailable : 0.5;

  // Each person's likely win rate per pick: their own record blended toward
  // the league average, plus how unsure we still are of it.
  const n = possiblePoints + PRIOR_WEIGHT;
  const rate = {};
  standings.forEach((s) => { rate[s.user_id] = (s.pts + PRIOR_WEIGHT * leagueRate) / n; });
  const skillSD = Math.sqrt(0.25 / n);

  const made = Object.fromEntries(standings.map((s) => [s.user_id, 0]));
  for (let t = 0; t < trials; t++) {
    const projected = standings.map((s) => {
      // This trial's "true" skill, then every remaining pick played out.
      const p = Math.min(0.95, Math.max(0.05, rate[s.user_id] + skillSD * normal()));
      // Win chance on a non-push pick, so the average points per pick equals p.
      const winIfNotPush = Math.max(0, (p - PUSH_RATE / 2) / (1 - PUSH_RATE));
      let total = s.pts;
      for (let k = 0; k < remainingPicks; k++) {
        const r = Math.random();
        if (r < PUSH_RATE) total += 0.5;
        else if (Math.random() < winIfNotPush) total += 1;
      }
      // Random tiebreak, so ties don't always favor whoever is listed first.
      return { user_id: s.user_id, total, tie: Math.random() };
    });
    projected.sort((a, b) => b.total - a.total || a.tie - b.tie);
    projected.slice(0, 4).forEach((q) => { made[q.user_id]++; });
  }

  standings.forEach((s) => {
    if (status[s.user_id] !== "open") return settled(s);
    // Not mathematically decided, so never show 0% or 100%.
    result[s.user_id] = Math.min(99, Math.max(1, Math.round((made[s.user_id] / trials) * 100)));
  });
  return { pct: result, status };
}

// One playoff round's scoreboard: each player's pick on every game (shown
// to others only after that game kicks off), their total, and their
// total-points tiebreaker guess where the round has one.
function RoundBoard({ round, myId }) {
  const sorted = [...round.players].sort((a, b) => b.pts - a.pts || a.seed - b.seed);
  const short = (g) => `${g.away_team} @ ${g.home_team}`;
  return (
    <div className="cc-gridwrap">
      <table className="cc-grid">
        <thead>
          <tr>
            <th>Name</th>
            {round.games.map((g) => (
              <th key={g.id}>{short(g)}{g.id === round.tbGameId ? " ★" : ""}<br /><span className="cc-hiddennote" style={{ fontStyle: "normal" }}>{g.status === "final" ? `${g.away_score}-${g.home_score}` : g.status === "live" ? "live" : new Date(g.kickoff_at).toLocaleDateString(undefined, { weekday: "short" })}</span></th>
            ))}
            {round.hasTotalTiebreaker && <th>Tiebreak</th>}
            <th>Total</th>
          </tr>
        </thead>
        <tbody>
          {sorted.map((pl) => (
            <tr key={pl.user_id} className={pl.user_id === myId ? "you" : ""}>
              <td className="name-cell">{pl.user_id === myId ? "You" : pl.name} <span className="cc-hiddennote" style={{ fontStyle: "normal" }}>#{pl.seed}</span></td>
              {round.games.map((g) => {
                const pk = pl.picks[g.id];
                if (!pk) {
                  // Before kickoff we can't tell others whether a pick exists.
                  return <td key={g.id}><span className={"cc-cell " + (!g.started && pl.user_id !== myId ? "hidden" : "open")}>{!g.started && pl.user_id !== myId ? "🔒" : "—"}</span></td>;
                }
                const cls = g.status === "final" ? pk.grade : g.status === "live" ? "live" : "own-upcoming";
                return <td key={g.id}><span className={"cc-cell " + cls}><span className="cc-num"><img src={teamLogo(pk.team)} alt="" className="cc-logo-sm" />{pk.team} {fmtLine(pk.line)}</span></span></td>;
              })}
              {round.hasTotalTiebreaker && (
                <td className="cc-num">{pl.guess === undefined ? "🔒" : pl.guess === null ? "—" : pl.guess}{pl.guess != null && round.actualTotal != null ? ` (±${Math.abs(pl.guess - round.actualTotal)})` : ""}</td>
              )}
              <td className="cc-num" style={{ textAlign: "right" }}>{pl.pts.toFixed(1)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function roundResultText(r) {
  if (r.games.length === 0) return "Games haven't been added yet -- they show up once the NFL matchups are set.";
  if (!r.complete) {
    const left = r.games.filter((g) => g.status !== "final").length;
    return `In progress · ${left} of ${r.games.length} game${r.games.length === 1 ? "" : "s"} still to finish`;
  }
  if (r.type === "playoff_r1") return r.winner ? `Final · ${r.winner} advances` : "Final";
  if (r.type === "playoff_r4") return "Final";
  if (r.advancing.length > 1) return `Final · ${r.advancing.join(" and ")} tied for first, so the tiebreaker continues next round`;
  return r.advancing.length === 1 ? `Final · ${r.advancing[0]} wins the league` : "Final";
}

export default function PlayoffsPage() {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [isCommissioner, setIsCommissioner] = useState(false);
  const [standings, setStandings] = useState([]);
  const [weeksPlayed, setWeeksPlayed] = useState(0);
  const [weeksRemaining, setWeeksRemaining] = useState(0);
  const [possiblePoints, setPossiblePoints] = useState(0);
  const [picksPerWeek, setPicksPerWeek] = useState(5);
  const [seeds, setSeeds] = useState([]);
  const [bracket, setBracket] = useState(null);
  const [myId, setMyId] = useState(null);

  const load = async () => {
    setLoading(true);
    try {
      const data = await fetchJsonWithRetry("/api/playoffs-data");
      setLoadError(false);
      setIsCommissioner(data.isCommissioner);
      setSeeds(data.seeds || []);
      setBracket(data.bracket || null);
      setMyId(data.myId || null);
      setWeeksPlayed(data.weeksPlayed || 0);
      setWeeksRemaining(data.weeksRemaining || 0);
      setPossiblePoints(data.possiblePoints || 0);
      setPicksPerWeek(data.picksPerWeek || 5);
      setStandings(data.standings || []);
    } catch {
      setLoadError(true);
    }
    setLoading(false);
  };
  useEffect(() => { load(); }, []);

  if (loading) return <><Nav isCommissioner={isCommissioner} /><div className="cc-body">Loading&hellip;</div></>;
  if (loadError) return (
    <>
      <Nav isCommissioner={isCommissioner} />
      <div className="cc-body">Couldn't load your data just now -- this is usually temporary. <button className="cc-namelink" onClick={load}>Try again</button></div>
    </>
  );

  const { pct: odds, status: oddsStatus } = estimatePlayoffOdds(standings, weeksRemaining, possiblePoints, picksPerWeek);
  const oddsLabel = (id) =>
    oddsStatus[id] === "clinched" ? "Clinched" : oddsStatus[id] === "eliminated" ? "Out" :
    odds[id] >= 99 ? ">99%" : odds[id] <= 1 ? "<1%" : `${odds[id]}%`;
  const bracketSeed = (n) => seeds.find((s) => s.playoff_seed === n)?.display_name || `Seed ${n}`;

  return (
    <>
      <Nav isCommissioner={isCommissioner} />
      <div className="cc-body">
        <div className="cc-weeklabel" style={{ display: "block", marginBottom: 10 }}>Format</div>
        <div className="cc-sub" style={{ lineHeight: 1.5 }}>
          The top 4 in the season standings make the playoffs. Picks are against the spread, due by each game&rsquo;s
          kickoff, and hidden from everyone else until that game starts.
          <ul style={{ paddingLeft: 18, margin: "8px 0" }}>
            <li><strong>Wild Card weekend:</strong> only seeds 3 &amp; 4 pick, <strong>5 of the 6 games</strong>. Higher
              score moves on. Tie: closest guess at the total points in the tiebreaker game (★, normally the last game of the weekend).</li>
            <li><strong>Divisional weekend:</strong> seeds 1 &amp; 2 (who had a bye) and the Wild Card winner pick
              <strong> all 4 games</strong>. Highest score wins the league.</li>
            <li><strong>If the Divisional round ends tied for first:</strong> only the tied players go on and pick both
              Conference Championship games. Still tied: pick the Super Bowl. Still tied: closest guess at the Super Bowl&rsquo;s total points.</li>
          </ul>
        </div>

        {seeds.length > 0 && (
          <>
            <div className="cc-weeklabel" style={{ display: "block", margin: "20px 0 10px" }}>Seeds</div>
            <div className="cc-leaguepicks" style={{ border: "1px solid var(--line)", borderRadius: 6, padding: "12px 16px" }}>
              <div className="cc-leaguepickrow"><span>Seed 1 (bye)</span><span>{bracketSeed(1)}</span></div>
              <div className="cc-leaguepickrow"><span>Seed 2 (bye)</span><span>{bracketSeed(2)}</span></div>
              <div className="cc-leaguepickrow"><span>Seed 3</span><span>{bracketSeed(3)}</span></div>
              <div className="cc-leaguepickrow"><span>Seed 4</span><span>{bracketSeed(4)}</span></div>
            </div>
          </>
        )}

        {bracket?.champion && (
          <div className="cc-savedbanner" style={{ marginTop: 20 }}>🏆 {bracket.champion} wins the league!</div>
        )}

        {(bracket?.rounds || []).some((r) => r.exists) ? (
          (bracket.rounds || [])
            // The tiebreaker rounds only show once they're actually in play.
            .filter((r) => r.exists && (r.type === "playoff_r1" || r.type === "playoff_r2" || r.players.length > 0))
            .map((r) => (
              <div key={r.type}>
                <div className="cc-weeklabel" style={{ display: "block", margin: "24px 0 10px" }}>
                  {r.name}{r.type === "playoff_r3" || r.type === "playoff_r4" ? " (tiebreaker)" : ""}
                </div>
                {r.players.length === 0 ? (
                  <p className="cc-hiddennote" style={{ marginTop: 0 }}>
                    {r.type === "playoff_r1" ? "Waiting on seeds 3 and 4 to be set." : "Waiting on seeds to be set."}
                  </p>
                ) : (
                  <>
                    {r.type === "playoff_r2" && r.players.length < 3 && (
                      <p className="cc-hiddennote" style={{ marginTop: 0 }}>The Wild Card winner joins once that round is final.</p>
                    )}
                    {r.games.length > 0 && <RoundBoard round={r} myId={myId} />}
                    <div className="cc-hiddennote" style={{ marginTop: 6 }}>{roundResultText(r)}</div>
                  </>
                )}
              </div>
            ))
        ) : (
          <p className="cc-hiddennote">The playoff weeks haven&rsquo;t been set up yet{isCommissioner ? " -- use \"Create the playoff weeks\" in Commissioner Tools" : ""}.</p>
        )}

        <div className="cc-weeklabel" style={{ display: "block", margin: "24px 0 4px" }}>Chance of making the playoffs</div>
        {weeksPlayed < 3 ? (
          <p className="cc-hiddennote" style={{ marginTop: 0 }}>
            Playoff odds will show up after a few full weeks of real results ({weeksPlayed} of 3 so far) --
            there isn't enough data yet for even a rough estimate to mean much.
          </p>
        ) : (
          <>
            <p className="cc-hiddennote" style={{ marginTop: 0 }}>
              Simulated from each person's scoring rate so far, with {weeksRemaining} week{weeksRemaining === 1 ? "" : "s"} left in the regular season.
              <strong> These are estimated odds, not exact</strong> -- a simulation based on limited data, meant as a fun
              rough guide rather than a guarantee.
            </p>
            {[...standings].sort((a, b) => (odds[b.user_id] || 0) - (odds[a.user_id] || 0)).map((s) => (
              <div className="cc-oddsrow" key={s.user_id} style={{ marginBottom: 12 }}>
                <div className="cc-leaguepickrow"><span>{s.display_name}</span><span className="cc-num">{oddsLabel(s.user_id)}</span></div>
                <div style={{ background: "rgba(255,255,255,0.07)", borderRadius: 3, height: 8, overflow: "hidden" }}>
                  <div style={{ background: "var(--accent)", height: "100%", width: `${odds[s.user_id]}%` }}></div>
                </div>
              </div>
            ))}
          </>
        )}
      </div>
    </>
  );
}