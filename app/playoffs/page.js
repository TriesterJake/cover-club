"use client";
import { useEffect, useState } from "react";
import { fetchJsonWithRetry } from "@/lib/fetchJson";
import Nav from "@/components/Nav";

// Monte Carlo simulation: projects everyone's remaining weeks forward many
// times and counts how often each person actually lands in the top 4,
// which is what makes this a genuine relative comparison against the real
// field in this league -- not a comparison against some fixed external
// bar that may not match how this particular season is playing out.
//
// There are two genuinely different kinds of uncertainty here, and both
// need to be modeled or this overreacts to early weeks:
//   1. Week-to-week luck -- even a known-skill person has good/bad weeks.
//   2. Uncertainty about someone's true skill itself -- with only a
//      little data, we don't actually know who's better yet, even after
//      blending toward the league's own current average. This second
//      kind is what was missing before: shrinking the *estimate* still
//      lets the simulation compound a small, fixed "known" edge into
//      near-certainty over many weeks. The fix is to redraw each
//      person's plausible skill level fresh in every trial (wider spread
//      early in the season, narrower once more real games are decided),
//      then simulate that trial's weekly luck around it.
const PRIOR_WEIGHT = 25; // roughly 5 weeks' worth of picks before someone's own results outweigh the group average

function bellNoise(sd) {
  // Sum of three uniforms is a cheap, dependency-free approximation of a
  // normal distribution; scaled here to have the given standard deviation.
  return (Math.random() + Math.random() + Math.random() - 1.5) * (sd / 0.5);
}

// Everyone is treated as making a full set of picks every week, whether
// or not they actually did: a skipped pick is just a point not earned.
// So every person's rate is (points earned) / (points available so far),
// and the points available so far (weeks played x picks per week) is the
// same number for everyone.
function estimatePlayoffOdds(standings, weeksRemaining, possiblePoints, picksPerWeek = 5, trials = 3000) {
  if (weeksRemaining <= 0) {
    const sorted = [...standings].sort((a, b) => b.pts - a.pts);
    const result = {};
    sorted.forEach((s, i) => { result[s.user_id] = i < 4 ? 100 : 0; });
    return result;
  }

  const totalPoints = standings.reduce((sum, s) => sum + s.pts, 0);
  const totalAvailable = standings.length * possiblePoints;
  const leagueAvgPerPick = totalAvailable > 0 ? totalPoints / totalAvailable : 0.5;

  const meanPerWeek = {};
  const skillUncertaintySD = {};
  standings.forEach((s) => {
    const n = possiblePoints + PRIOR_WEIGHT;
    const blended = (s.pts + PRIOR_WEIGHT * leagueAvgPerPick) / n;
    meanPerWeek[s.user_id] = blended * picksPerWeek;
    // How uncertain are we about this person's TRUE rate, not just this
    // week's luck? Shrinks as more weeks go by.
    skillUncertaintySD[s.user_id] = Math.sqrt(0.25 / n) * picksPerWeek;
  });

  const madePlayoffs = Object.fromEntries(standings.map((s) => [s.user_id, 0]));
  for (let t = 0; t < trials; t++) {
    const projected = standings.map((s) => {
      // Redraw this trial's plausible "true" skill level -- this is what
      // actually keeps early weeks humble, since in many trials a
      // currently-behind person's true skill draws out ahead anyway.
      const trueRate = meanPerWeek[s.user_id] + bellNoise(skillUncertaintySD[s.user_id]);
      let total = s.pts;
      for (let w = 0; w < weeksRemaining; w++) {
        total += Math.max(0, trueRate + bellNoise(0.8)); // this week's luck around that trial's skill level
      }
      return { user_id: s.user_id, total };
    });
    projected.sort((a, b) => b.total - a.total);
    projected.slice(0, 4).forEach((p) => { madePlayoffs[p.user_id]++; });
  }
  const pct = {};
  standings.forEach((s) => { pct[s.user_id] = Math.round((madePlayoffs[s.user_id] / trials) * 100); });
  return pct;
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

  const odds = estimatePlayoffOdds(standings, weeksRemaining, possiblePoints, picksPerWeek);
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
                <div className="cc-leaguepickrow"><span>{s.display_name}</span><span className="cc-num">{odds[s.user_id]}%</span></div>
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