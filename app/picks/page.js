"use client";
import { useEffect, useState } from "react";
import { fmtLine, gradePick, liveLean } from "@/lib/grading";
import { fetchJsonWithRetry } from "@/lib/fetchJson";
import { authedFetch } from "@/lib/authedFetch";
import { teamName, teamLogo } from "@/lib/teamNames";
import { formatKickoff } from "@/lib/formatKickoff";
import Nav from "@/components/Nav";

// Total-points tiebreaker for a playoff week (Wild Card round and Super
// Bowl round), shown inside the tiebreaker game's card. Your own guess
// shows right away; everyone else's only once that game kicks off.
function TiebreakerBox({ tb, canPick, nameFor, onSubmit, saving }) {
  const [value, setValue] = useState("");
  const rows = [
    ...(tb.mine != null ? [{ user_id: "me", total_points: tb.mine, name: "You" }] : []),
    ...tb.others.map((o) => ({ ...o, name: nameFor(o.user_id) })),
  ];
  return (
    <div className="cc-tiebreak">
      <div className="cc-leaguepicks-title">Tiebreaker: total points in this game</div>
      {tb.actualTotal != null && <div className="cc-hiddennote" style={{ marginTop: 0 }}>Final total: <span className="cc-num">{tb.actualTotal}</span></div>}
      {canPick && tb.mine == null && !tb.locked && (
        <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 6 }}>
          <input type="number" inputMode="numeric" min="0" max="200" placeholder="e.g. 47" value={value}
            onChange={(e) => setValue(e.target.value)} className="cc-tiebreak-input" />
          <button className="cc-savebtn" disabled={saving} onClick={() => onSubmit(value)}>{saving ? "Saving…" : "Lock in"}</button>
        </div>
      )}
      {canPick && tb.mine == null && tb.locked && <div className="cc-hiddennote" style={{ marginTop: 0 }}>You didn't enter a tiebreaker.</div>}
      {rows.map((r) => (
        <div className="cc-leaguepickrow" key={r.user_id}>
          <span>{r.name}</span>
          <span className="cc-num">{r.total_points}{tb.actualTotal != null ? ` (off by ${Math.abs(r.total_points - tb.actualTotal)})` : ""}</span>
        </div>
      ))}
      {!tb.locked && <div className="cc-hiddennote" style={{ marginTop: 4 }}>Due by kickoff. Hidden from others until then, and final once locked in.</div>}
    </div>
  );
}

export default function PicksPage() {
  const [loading, setLoading] = useState(true);
  const [userId, setUserId] = useState(null);
  const [isCommissioner, setIsCommissioner] = useState(false);
  const [week, setWeek] = useState(null);
  const [loadError, setLoadError] = useState(false);
  const [games, setGames] = useState([]);
  const [picks, setPicks] = useState([]);
  const [members, setMembers] = useState([]);
  const [hasLeague, setHasLeague] = useState(true);
  const [pickLimit, setPickLimit] = useState(5);
  const [playoff, setPlayoff] = useState(null);
  // What's being saved right now: { gameId, team, line } for a pick, or
  // { tiebreaker: true }. Shown on screen until the refreshed data comes back.
  const [saving, setSaving] = useState(null);

  // quiet = refresh the data in place (after locking a pick) without swapping the
  // page for the "Loading…" screen, so the scroll position stays where it was.
  const load = async ({ quiet = false } = {}) => {
    if (!quiet) setLoading(true);
    let data;
    try {
      data = await fetchJsonWithRetry("/api/week-data");
    } catch (e) {
      if (quiet) { alert("The page couldn't refresh. Reload it to see the latest picks."); return; }
      setLoadError(true);
      setLoading(false);
      return;
    }
    setLoadError(false);
    setUserId(data.userId);
    setHasLeague(!!data.membership);
    setIsCommissioner(data.membership?.role === "commissioner");
    setWeek(data.week || null);
    setGames(data.games || []);
    setPicks(data.picks || []);
    setMembers(data.members || []);
    setPickLimit(data.pickLimit ?? 5);
    setPlayoff(data.playoff || null);
    setLoading(false);
  };
  useEffect(() => { load(); }, []);

  const myPick = (gameId) => picks.find((p) => p.game_id === gameId && p.user_id === userId);
  const othersPicks = (gameId) => picks.filter((p) => p.game_id === gameId && p.user_id !== userId);
  const nameFor = (uid) => (uid === userId ? "You" : members.find((m) => m.user_id === uid)?.display_name || "Someone");
  const picksUsed = picks.filter((p) => p.user_id === userId).length;

  const submitPick = async (game, team) => {
    const line = team === game.home_team ? game.ref_spread_home : -game.ref_spread_home;
    if (saving) return;
    if (!window.confirm(`Lock in ${team} ${fmtLine(line)}? This can't be changed once submitted.`)) return;
    setSaving({ gameId: game.id, team, line });
    try {
      const res = await authedFetch("/api/picks/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ gameId: game.id, team, line }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        alert(body.error || "Something went wrong");
        // If the line moved while the page was open, reload so the new line is shown.
        if (body.lineChanged) await load({ quiet: true });
        return;
      }
      await load({ quiet: true });
    } catch (e) {
      alert("Couldn't reach the server. Check your connection and reload to see if the pick went through.");
    } finally {
      setSaving(null);
    }
  };

  const submitTiebreaker = async (value) => {
    const total = Number(value);
    if (value === "" || !Number.isInteger(total) || total < 0 || total > 200) { alert("Enter a whole number of total points, like 47."); return; }
    if (saving) return;
    if (!window.confirm(`Lock in ${total} total points as your tiebreaker? This can't be changed once submitted.`)) return;
    setSaving({ tiebreaker: true });
    try {
      const res = await authedFetch("/api/picks/tiebreaker", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ weekId: week.id, total }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) { alert(body.error || "Something went wrong"); return; }
      await load({ quiet: true });
    } catch (e) {
      alert("Couldn't reach the server. Check your connection and reload to see if it went through.");
    } finally {
      setSaving(null);
    }
  };

  if (loading) return <><Nav isCommissioner={isCommissioner} /><div className="cc-body">Loading&hellip;</div></>;
  if (loadError) return (
    <>
      <Nav isCommissioner={false} />
      <div className="cc-body">
        Couldn't load your data just now -- this is usually temporary. <button className="cc-namelink" onClick={load}>Try again</button>
      </div>
    </>
  );
  if (!hasLeague) return (
    <>
      <Nav isCommissioner={false} />
      <div className="cc-body">
        You don't have a league yet. <a href="/create-league" style={{ color: "var(--accent)" }}>Create one here</a>.
      </div>
    </>
  );
  if (!week) return (
    <>
      <Nav isCommissioner={isCommissioner} />
      <div className="cc-body">No week has been set up yet -- if you're the commissioner, head to Commissioner Tools to create one.</div>
    </>
  );

  return (
    <>
      <Nav isCommissioner={isCommissioner} />
      <div className="cc-body">
        <div className="cc-weekrow">
          <span className="cc-weeklabel">
            {week.label}
            {playoff && !playoff.canPick ? "" : ` · ${picksUsed}/${pickLimit} picks used`}
          </span>
        </div>
        {playoff && (
          <div className={"cc-playoffpanel " + playoff.status.kind}>
            <div className="cc-playoffpanel-title">{playoff.status.title}</div>
            <div>{playoff.status.message}</div>
            {!playoff.canPick && (
              <div style={{ marginTop: 10 }}>
                <a href="/playoffs" className="cc-namelink">Playoff scoreboard &amp; bracket</a>
                {" · "}
                <a href="/scoreboard" className="cc-namelink">Scoreboard</a>
              </div>
            )}
          </div>
        )}
        {playoff && !playoff.canPick && games.length > 0 && (
          <div className="cc-weeklabel" style={{ display: "block", margin: "18px 0 8px" }}>This week&rsquo;s games</div>
        )}

        {games.map((game) => {
          const pick = myPick(game.id);
          const others = othersPicks(game.id);
          const grade = pick ? gradePick(game, pick) : null;
          const live = pick ? liveLean(game, pick) : null;
          const kickoffPassed = new Date(game.kickoff_at) <= new Date();

          if (game.status !== "scheduled" || kickoffPassed) {
            return (
              <div className="cc-game" key={game.id}>
                <div className="cc-gamehead">
                  <span className="cc-when">{formatKickoff(game.kickoff_at)}</span>
                  <span className={"cc-status " + game.status}>{game.status.toUpperCase()}</span>
                </div>
                {game.status === "final" && (
                  <div className="cc-finalscore">
                    <span className="cc-num"><img src={teamLogo(game.home_team)} alt="" className="cc-logo-sm" />{teamName(game.home_team)} {game.home_score} &ndash; <img src={teamLogo(game.away_team)} alt="" className="cc-logo-sm" />{teamName(game.away_team)} {game.away_score}</span>
                    {pick && <span className={"cc-gradepill " + grade}>{grade === "win" ? "Covered · +1.0" : grade === "push" ? "Push · +0.5" : "No cover · +0"}</span>}
                  </div>
                )}
                {game.status === "live" && (
                  <div className="cc-livewrap">
                    <span className="cc-num"><img src={teamLogo(game.home_team)} alt="" className="cc-logo-sm" />{teamName(game.home_team)} {game.home_score} &ndash; <img src={teamLogo(game.away_team)} alt="" className="cc-logo-sm" />{teamName(game.away_team)} {game.away_score}</span>
                    <span className="cc-when">{game.live_clock}</span>
                  </div>
                )}
                {pick && (
                  <div className={"cc-pickbox" + (grade ? " " + grade : live ? " " + live : "")}>
                    <div className="cc-pickbox-label">Your pick</div>
                    <div className="cc-pickbox-team"><img src={teamLogo(pick.team)} alt="" className="cc-logo" />{teamName(pick.team)} <span className="cc-num">{fmtLine(pick.line)}</span></div>
                    {game.status === "live" && (
                      <div className="cc-pickbox-sub">
                        <span className={"cc-coverdot " + live}></span>
                        currently {live === "win" ? "covering" : live === "push" ? "right on the number" : "not covering"}
                      </div>
                    )}
                  </div>
                )}
                {!pick && <div className="cc-hiddennote">You didn't submit a pick for this game.</div>}
                {playoff?.tiebreaker?.gameId === game.id && (
                  <TiebreakerBox tb={playoff.tiebreaker} canPick={playoff.canPick} nameFor={nameFor} onSubmit={submitTiebreaker} saving={!!saving?.tiebreaker} />
                )}
                {others.length > 0 && (
                  <div className="cc-leaguepicks">
                    <div className="cc-leaguepicks-title">Everyone else's picks</div>
                    {others.map((o) => (
                      <div className="cc-leaguepickrow" key={o.id}><span>{nameFor(o.user_id)}</span><span className="cc-num">{teamName(o.team)} {fmtLine(o.line)}</span></div>
                    ))}
                  </div>
                )}
              </div>
            );
          }

          return (
            <div className="cc-game" key={game.id}>
              <div className="cc-gamehead">
                <span className="cc-when">{formatKickoff(game.kickoff_at)}</span>
                <span className="cc-status scheduled">LOCKS AT KICKOFF</span>
              </div>
              {pick ? (
                <>
                  <div className="cc-pickbox">
                    <div className="cc-pickbox-label">Your pick</div>
                    <div className="cc-pickbox-team"><img src={teamLogo(pick.team)} alt="" className="cc-logo" />{teamName(pick.team)} <span className="cc-num">{fmtLine(pick.line)}</span></div>
                    <div className="cc-pickbox-sub">🔒 locked {new Date(pick.locked_at).toLocaleString()}</div>
                  </div>
                  <div className="cc-hiddennote">Only you can see this until kickoff.</div>
                </>
              ) : saving?.gameId === game.id ? (
                <div className="cc-pickbox cc-saving">
                  <div className="cc-pickbox-label">Saving your pick…</div>
                  <div className="cc-pickbox-team"><img src={teamLogo(saving.team)} alt="" className="cc-logo" />{teamName(saving.team)} <span className="cc-num">{fmtLine(saving.line)}</span></div>
                  <div className="cc-pickbox-sub">Hang tight, this takes a few seconds.</div>
                </div>
              ) : playoff && !playoff.canPick ? (
                <div className="cc-hiddennote">Picks are hidden until kickoff.</div>
              ) : picksUsed >= pickLimit ? (
                <div className="cc-hiddennote">You've already used all {pickLimit} picks this week{playoff ? " -- this game sits out" : ""}.</div>
              ) : (
                <div className="cc-matchup">
                  <button className="cc-sidebtn" disabled={!!saving} onClick={() => submitPick(game, game.home_team)}>
                    <div className="cc-team"><img src={teamLogo(game.home_team)} alt="" className="cc-logo" />{teamName(game.home_team)}</div>
                    <div className="cc-line cc-num">{game.ref_spread_home != null ? fmtLine(game.ref_spread_home) : "—"}</div>
                  </button>
                  <button className="cc-sidebtn" disabled={!!saving} onClick={() => submitPick(game, game.away_team)}>
                    <div className="cc-team"><img src={teamLogo(game.away_team)} alt="" className="cc-logo" />{teamName(game.away_team)}</div>
                    <div className="cc-line cc-num">{game.ref_spread_home != null ? fmtLine(-game.ref_spread_home) : "—"}</div>
                  </button>
                </div>
              )}
              {playoff?.tiebreaker?.gameId === game.id && (
                <TiebreakerBox tb={playoff.tiebreaker} canPick={playoff.canPick} nameFor={nameFor} onSubmit={submitTiebreaker} saving={!!saving?.tiebreaker} />
              )}
            </div>
          );
        })}
      </div>
    </>
  );
}