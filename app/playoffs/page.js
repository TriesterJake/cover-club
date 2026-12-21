"use client";
import { useEffect, useState } from "react";
import { fetchJsonWithRetry } from "@/lib/fetchJson";
import Nav from "@/components/Nav";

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

  const load = async () => {
    setLoading(true);
    try {
      const data = await fetchJsonWithRetry("/api/playoffs-data");
      setLoadError(false);
      setIsCommissioner(data.isCommissioner);
      setSeeds(data.seeds || []);
      setBracket(data.bracket || null);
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
        <p className="cc-sub">
          The top 4 in the season standings make the playoffs. <strong>Round 1</strong> (NFL Wild Card weekend): only
          seeds 3 &amp; 4 pick, and they pick <strong>every game</strong> that week &mdash; higher total advances.{" "}
          <strong>Round 2</strong> (NFL Divisional weekend): seeds 1 &amp; 2 (who had a bye) and the round 1 winner pick
          every game &mdash; highest total wins the league. Ties go to the higher seed.
        </p>

        {seeds.length > 0 && (
          <>
            <div className="cc-weeklabel" style={{ display: "block", margin: "20px 0 10px" }}>Bracket</div>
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
        {[bracket?.r1 && { key: "r1", title: "Round 1", ...bracket.r1 }, bracket?.r2 && { key: "r2", title: "Round 2", ...bracket.r2 }]
          .filter(Boolean)
          .map((r) => (
            <div key={r.key}>
              <div className="cc-weeklabel" style={{ display: "block", margin: "20px 0 10px" }}>
                {r.title} &middot; {r.label}
              </div>
              {r.scores.length === 0 ? (
                <p className="cc-hiddennote" style={{ marginTop: 0 }}>
                  {r.key === "r1" ? "Waiting on seeds 3 and 4 to be set." : "Waiting on round 1 to finish."}
                </p>
              ) : (
                <div className="cc-leaguepicks" style={{ border: "1px solid var(--line)", borderRadius: 6, padding: "12px 16px" }}>
                  {[...r.scores].sort((a, b) => b.pts - a.pts || a.seed - b.seed).map((sc) => (
                    <div className="cc-leaguepickrow" key={sc.seed}>
                      <span>{sc.name} <span className="cc-hiddennote">(seed {sc.seed})</span>{r.winner === sc.name && " ✓"}</span>
                      <span className="cc-num">{sc.pts.toFixed(1)}</span>
                    </div>
                  ))}
                  <div className="cc-hiddennote" style={{ marginTop: 6 }}>
                    {r.games === 0 ? "Games haven't been added yet." : r.complete ? `Final · ${r.winner} ${r.key === "r1" ? "advances" : "wins"}` : `In progress · ${r.games} games`}
                  </div>
                </div>
              )}
            </div>
          ))}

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