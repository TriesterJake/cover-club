"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { fmtLine, gradePick, pointsFor, liveLean } from "@/lib/grading";
import { teamName, teamLogo } from "@/lib/teamNames";
import { pickCurrentWeek } from "@/lib/currentWeek";
import { fetchJsonWithRetry } from "@/lib/fetchJson";
import Nav from "@/components/Nav";

export default function ScoreboardPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [isCommissioner, setIsCommissioner] = useState(false);
  const [myId, setMyId] = useState(null);
  const [weeks, setWeeks] = useState([]);
  const [scope, setScope] = useState(null); // week id, or "season"
  const [members, setMembers] = useState([]);
  const [games, setGames] = useState([]);
  const [picks, setPicks] = useState([]);
  const [seasonPoints, setSeasonPoints] = useState({});
  const [pickLimit, setPickLimit] = useState(5);
  const [playoff, setPlayoff] = useState(null);

  useEffect(() => {
    (async () => {
      try {
        const data = await fetchJsonWithRetry("/api/league-weeks");
        setWeeks(data.weeks || []);
        setScope(pickCurrentWeek(data.weeks || [])?.id || "season");
      } catch {
        setLoadError(true);
        setLoading(false);
      }
    })();
  }, []);

  const loadScope = async () => {
    if (!scope) return;
    setLoading(true);
    try {
      if (scope === "season") {
        const data = await fetchJsonWithRetry("/api/season-totals");
        setLoadError(false);
        setMyId(data.userId);
        setIsCommissioner(data.isCommissioner);
        setMembers(data.members || []);
        setSeasonPoints(data.totals || {});
      } else {
        const data = await fetchJsonWithRetry(`/api/week-data?weekId=${scope}`);
        setLoadError(false);
        setMyId(data.userId);
        setIsCommissioner(data.membership?.role === "commissioner");
        setGames(data.games || []);
        setPicks(data.picks || []);
        setMembers(data.members || []);
        setPickLimit(data.pickLimit ?? 5);
        setPlayoff(data.playoff || null);
      }
    } catch {
      setLoadError(true);
    }
    setLoading(false);
  };
  useEffect(() => { loadScope(); }, [scope]);

  if (loading) return <><Nav isCommissioner={isCommissioner} /><div className="cc-body">Loading&hellip;</div></>;
  if (loadError) return (
    <>
      <Nav isCommissioner={isCommissioner} />
      <div className="cc-body">Couldn't load your data just now -- this is usually temporary. <button className="cc-namelink" onClick={loadScope}>Try again</button></div>
    </>
  );

  const pickFor = (userId, gameId) => picks.find((p) => p.user_id === userId && p.game_id === gameId);
  const totalFor = (userId) => games.reduce((sum, g) => sum + pointsFor(gradePick(g, pickFor(userId, g.id))), 0);

  return (
    <>
      <Nav isCommissioner={isCommissioner} />
      <div className="cc-body">
        <button className={"cc-seasonbtn" + (scope === "season" ? " active" : "")} onClick={() => setScope("season")}>
          🏆 Season Standings
        </button>
        <div className="cc-scopetoggle">
          {weeks.map((w) => (
            <button key={w.id} className={"cc-scopebtn" + (scope === w.id ? " active" : "")} onClick={() => setScope(w.id)}>{w.label}</button>
          ))}
        </div>

        {scope === "season" ? (
          <table className="cc-simpletable">
            <thead><tr><th>Rank</th><th>Name</th><th style={{ textAlign: "right" }}>Points</th></tr></thead>
            <tbody>
              {members
                .map((m) => ({ ...m, pts: seasonPoints[m.user_id] || 0 }))
                .sort((a, b) => b.pts - a.pts)
                .map((m, i) => (
                  <tr key={m.user_id} className={m.user_id === myId ? "you" : ""}>
                    <td className="cc-num">{i + 1}</td>
                    <td>{m.user_id === myId ? "You" : m.display_name}</td>
                    <td className="cc-num" style={{ textAlign: "right" }}>{m.pts.toFixed(1)}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        ) : (
          <>
          {playoff && (
            <p className="cc-hiddennote" style={{ marginTop: 0 }}>
              {playoff.round}: only this round&rsquo;s players are shown. See the <a href="/playoffs" className="cc-namelink">Playoffs tab</a> for
              every game, tiebreakers and the bracket.
            </p>
          )}
          <div className="cc-gridwrap">
            <table className="cc-grid">
              <thead><tr><th>Name</th>{Array.from({ length: pickLimit }, (_, i) => <th key={i}>Pick {i + 1}</th>)}<th>Total</th></tr></thead>
              <tbody>
                {[...members].sort((a, b) => totalFor(b.user_id) - totalFor(a.user_id)).map((m) => {
                  const mine = m.user_id === myId;
                  const theirPicks = games.filter((g) => pickFor(m.user_id, g.id));
                  const cells = [];
                  for (let i = 0; i < pickLimit; i++) {
                    const g = theirPicks[i];
                    if (!g) { cells.push(<td key={i}><span className="cc-cell open">—</span></td>); continue; }
                    const p = pickFor(m.user_id, g.id);
                    const kickoffPassed = new Date(g.kickoff_at) <= new Date();
                    const visible = mine || g.status !== "scheduled" || kickoffPassed;
                    if (!visible) { cells.push(<td key={i}><span className="cc-cell hidden">🔒</span></td>); continue; }
                    const label = <span className="cc-num"><img src={teamLogo(p.team)} alt="" className="cc-logo-sm" />{teamName(p.team)} {fmtLine(p.line)}</span>;
                    const cls = g.status === "final" ? gradePick(g, p) : g.status === "live" ? "live" : "own-upcoming";
                    const lean = g.status === "live" ? liveLean(g, p) : null;
                    cells.push(
                      <td key={i}>
                        <button
                          type="button"
                          className={"cc-cell cc-cell-btn " + cls}
                          onClick={() => router.push(`/games?week=${scope}&highlight=${g.id}`)}
                        >
                          {lean && <span className={"cc-coverdot " + lean} title={lean === "win" ? "Currently covering" : lean === "push" ? "Right on the number" : "Currently not covering"}></span>}
                          {label}
                        </button>
                      </td>
                    );
                  }
                  return (
                    <tr key={m.user_id} className={mine ? "you" : ""}>
                      <td className="name-cell">{mine ? "You" : m.display_name}</td>
                      {cells}
                      <td className="cc-num" style={{ textAlign: "right" }}>{totalFor(m.user_id).toFixed(1)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          </>
        )}
      </div>
    </>
  );
}