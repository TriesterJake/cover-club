"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { supabaseBrowser } from "@/lib/supabaseClient";
import { authedFetch } from "@/lib/authedFetch";
import { pickCurrentWeek } from "@/lib/currentWeek";
import { pickLimitFor, tiebreakerGame, hasTotalTiebreaker } from "@/lib/playoffs";
import Nav from "@/components/Nav";

function LineInput({ value, onCommit }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => { setDraft(String(value)); }, [value]);

  const step = (delta) => {
    const current = parseFloat(draft);
    const next = (isNaN(current) ? 0 : current) + delta;
    setDraft(String(next));
    onCommit(next); // explicit click -- commit right away, no need to wait for blur
  };

  return (
    <div style={{ display: "flex", alignItems: "center", gap: 2 }}>
      <button type="button" className="cc-linestep" onClick={() => step(-0.5)}>&minus;</button>
      <input
        type="number"
        className="cc-lineinput-field"
        step="0.5"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          const parsed = parseFloat(draft);
          if (!isNaN(parsed)) onCommit(parsed);
          else setDraft(String(value)); // invalid/empty -- revert instead of saving garbage
        }}
      />
      <button type="button" className="cc-linestep" onClick={() => step(0.5)}>+</button>
    </div>
  );
}

export default function CommissionerPage() {
  const supabase = supabaseBrowser();
  const [loading, setLoading] = useState(true);
  const [isCommissioner, setIsCommissioner] = useState(false);
  const [leagueId, setLeagueId] = useState(null);
  const [leagueName, setLeagueName] = useState("");
  const [myId, setMyId] = useState(null);
  const [weeks, setWeeks] = useState([]);
  const [members, setMembers] = useState([]);
  const [selectedWeek, setSelectedWeek] = useState(null);
  const [games, setGames] = useState([]);
  const [picks, setPicks] = useState([]);
  const [warning, setWarning] = useState(null);
  const [newMember, setNewMember] = useState({ displayName: "", username: "", password: "" });
  const [addError, setAddError] = useState(null);
  const [addInfo, setAddInfo] = useState(null);
  const [loginEdit, setLoginEdit] = useState(null); // { userId, username, password, error }
  const [loginMsg, setLoginMsg] = useState(null);
  const [playoffMsg, setPlayoffMsg] = useState(null);
  const [confirmDeleteText, setConfirmDeleteText] = useState("");
  const router = useRouter();

  // new-week / new-game form state
  const [newWeekLabel, setNewWeekLabel] = useState("");
  const [newWeekNumber, setNewWeekNumber] = useState("");
  const [newWeekType, setNewWeekType] = useState("regular");
  const [newWeekStart, setNewWeekStart] = useState("");
  const [newWeekEnd, setNewWeekEnd] = useState("");
  const [newGame, setNewGame] = useState({ home_team: "", away_team: "", kickoff_at: "", home_score: "", away_score: "", ref_spread_home: "", status: "final" });
  const [seasonStartDate, setSeasonStartDate] = useState("");
  const [seasonSetupMsg, setSeasonSetupMsg] = useState(null);
  const [resyncMsg, setResyncMsg] = useState(null);
  const [seedMsg, setSeedMsg] = useState(null);
  const [tiebreakers, setTiebreakers] = useState({}); // userId -> total points guess, for the selected week

  const setSeed = async (userId, seed) => {
    const res = await authedFetch("/api/commissioner/set-seed", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId, seed: seed === "" ? null : Number(seed) }),
    });
    const body = await res.json();
    if (!res.ok) { setSeedMsg(body.error); return; }
    setSeedMsg(null);
    load();
  };
  const [resyncing, setResyncing] = useState(false);

  const resyncAll = async () => {
    setResyncing(true);
    setResyncMsg(null);
    const res = await authedFetch("/api/commissioner/resync-all", { method: "POST" });
    const body = await res.json();
    setResyncing(false);
    if (!res.ok) { setResyncMsg(body.error || "Something went wrong"); return; }
    setResyncMsg(`Done -- checked ${body.scheduleCount} scheduled games and ${body.oddsCount} odds updates across every week.`);
    loadWeekData(selectedWeek);
  };

  const setupSeason = async () => {
    if (!seasonStartDate) { alert("Pick a date first"); return; }
    const res = await fetch("/api/setup-season", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ week1StartDate: seasonStartDate }),
    });
    const body = await res.json();
    if (!res.ok) { alert(body.error || "Something went wrong"); return; }
    setSeasonSetupMsg(`Created ${body.count} weeks. New games from the odds sync will now sort themselves automatically.`);
    load();
  };

  const load = async () => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;
    setMyId(user.id);
    let membership, membershipErr;
    for (let attempt = 0; attempt < 2; attempt++) {
      const result = await supabase.from("league_members").select("league_id, role").eq("user_id", user.id).limit(1).maybeSingle();
      membership = result.data; membershipErr = result.error;
      if (!membershipErr) break;
      await new Promise((r) => setTimeout(r, 700));
    }
    if (!membership || membership.role !== "commissioner") { setIsCommissioner(false); setLoading(false); return; }
    setIsCommissioner(true);
    setLeagueId(membership.league_id);

    const { data: league } = await supabase.from("leagues").select("name").eq("id", membership.league_id).single();
    setLeagueName(league?.name || "");

    const { data: leagueWeeks } = await supabase.from("weeks").select("*").eq("league_id", membership.league_id).order("week_number");
    setWeeks(leagueWeeks || []);
    setSelectedWeek((prev) => prev || pickCurrentWeek(leagueWeeks || [])?.id || null);

    const { data: leagueMembers } = await supabase.from("league_members").select("user_id, role, playoff_seed, profiles(display_name, username)").eq("league_id", membership.league_id);
    setMembers((leagueMembers || [])
      .map((m) => ({ user_id: m.user_id, display_name: m.profiles?.display_name, username: m.profiles?.username, role: m.role, playoff_seed: m.playoff_seed }))
      .sort((a, b) => (a.display_name || "").localeCompare(b.display_name || "")));

    setLoading(false);
  };
  useEffect(() => { load(); }, []);

  const addMember = async () => {
    setAddError(null); setAddInfo(null);
    const res = await authedFetch("/api/commissioner/add-member", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(newMember),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) { setAddError(body.error || "Something went wrong"); return; }
    setAddInfo(`Added ${newMember.displayName}. They sign in with login name "${newMember.username.trim().toLowerCase()}" and the password you chose.`);
    setNewMember({ displayName: "", username: "", password: "" });
    load();
  };

  const saveLogin = async () => {
    const { userId, username, password } = loginEdit;
    const m = members.find((x) => x.user_id === userId);
    const res = await authedFetch("/api/commissioner/set-login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId, username: username.trim() === (m?.username || "") ? null : username, password: password || null }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) { setLoginEdit({ ...loginEdit, error: body.error || "Something went wrong" }); return; }
    const finalName = username.trim().toLowerCase() || m?.username;
    setLoginMsg(`${m?.display_name}: login name "${finalName}"${password ? ", password updated" : ""}.`);
    setLoginEdit(null);
    load();
  };

  // Seeds 1-4 from the regular-season standings (highest points = seed 1).
  const seedFromStandings = async () => {
    setSeedMsg(null);
    const res = await authedFetch("/api/season-totals");
    const body = await res.json().catch(() => ({}));
    if (!res.ok) { setSeedMsg(body.error || "Couldn't load standings."); return; }
    const ranked = (body.members || [])
      .map((m) => ({ ...m, pts: body.totals?.[m.user_id] || 0 }))
      .sort((a, b) => b.pts - a.pts);
    if (ranked.length < 4) { setSeedMsg("You need at least 4 people for the playoffs."); return; }
    const tieAt4 = ranked[4] && ranked[4].pts === ranked[3].pts;
    if (!window.confirm(
      "Set seeds from the standings?\n\n" + ranked.slice(0, 4).map((m, i) => `${i + 1}. ${m.display_name} (${m.pts.toFixed(1)})`).join("\n") +
      (tieAt4 ? `\n\nHeads up: ${ranked[4].display_name} is tied with seed 4. Adjust by hand after if needed.` : "")
    )) return;
    for (const m of members.filter((x) => x.playoff_seed)) {
      await authedFetch("/api/commissioner/set-seed", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: m.user_id, seed: null }),
      });
    }
    for (let i = 0; i < 4; i++) {
      await authedFetch("/api/commissioner/set-seed", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: ranked[i].user_id, seed: i + 1 }),
      });
    }
    load();
  };

  // Creates (or re-dates) all four playoff weeks from the NFL's real
  // playoff calendar on ESPN: Wild Card, Divisional, Conference
  // Championships, Super Bowl.
  const createPlayoffWeeks = async () => {
    setPlayoffMsg(null);
    const res = await authedFetch("/api/commissioner/create-playoff-weeks", { method: "POST" });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) { setPlayoffMsg(body.error || "Something went wrong"); load(); return; }
    setPlayoffMsg(`Playoff weeks ready: ${body.weeks.join("; ")}. Games show up on their own once the NFL sets each round's matchups (or hit "Resync every week now").`);
    load();
  };

  const removeMember = async (userId) => {
    if (!window.confirm("Remove this person from the league? Their past picks stay in the history, but they'll lose access.")) return;
    const { error } = await supabase.from("league_members").delete().eq("league_id", leagueId).eq("user_id", userId);
    if (error) { alert(error.message); return; }
    load();
  };

  const deleteLeague = async () => {
    if (confirmDeleteText !== leagueName) return;
    const { error } = await supabase.from("leagues").delete().eq("id", leagueId);
    if (error) { alert(error.message); return; }
    router.push("/create-league");
  };

  const loadWeekData = async (weekId) => {
    if (!weekId) return;
    const { data: weekGames } = await supabase.from("games").select("*").eq("week_id", weekId).order("kickoff_at");
    setGames(weekGames || []);
    const gameIds = (weekGames || []).map((g) => g.id);
    const { data: weekPicks } = gameIds.length ? await supabase.from("picks").select("*").in("game_id", gameIds) : { data: [] };
    setPicks(weekPicks || []);
  };
  useEffect(() => { loadWeekData(selectedWeek); }, [selectedWeek]);

  const loadTiebreakers = async (weekId) => {
    setTiebreakers({});
    const week = weeks.find((w) => w.id === weekId);
    if (!hasTotalTiebreaker(week)) return;
    const res = await authedFetch(`/api/commissioner/tiebreakers?weekId=${weekId}`);
    const body = await res.json().catch(() => ({}));
    if (res.ok) setTiebreakers(Object.fromEntries((body.tiebreakers || []).map((t) => [t.user_id, t.total_points])));
  };
  useEffect(() => { loadTiebreakers(selectedWeek); }, [selectedWeek, weeks]);

  const createWeek = async () => {
    if (!newWeekLabel || !newWeekNumber) return;
    const { data, error } = await supabase.from("weeks").insert({
      league_id: leagueId, label: newWeekLabel, week_number: Number(newWeekNumber), type: newWeekType,
      start_date: newWeekStart || null, end_date: newWeekEnd || null,
    }).select().single();
    if (error) { alert(error.message); return; }
    setNewWeekLabel(""); setNewWeekNumber(""); setNewWeekType("regular"); setNewWeekStart(""); setNewWeekEnd("");
    await load();
    setSelectedWeek(data.id);
  };

  const addGame = async () => {
    const g = newGame;
    if (!g.home_team || !g.away_team || !g.kickoff_at) { alert("Fill in both teams and kickoff time."); return; }
    const { error } = await supabase.from("games").insert({
      week_id: selectedWeek,
      home_team: g.home_team.toUpperCase(),
      away_team: g.away_team.toUpperCase(),
      kickoff_at: new Date(g.kickoff_at).toISOString(),
      status: g.status,
      home_score: g.home_score === "" ? null : Number(g.home_score),
      away_score: g.away_score === "" ? null : Number(g.away_score),
      ref_spread_home: g.ref_spread_home === "" ? null : Number(g.ref_spread_home),
    });
    if (error) { alert(error.message); return; }
    setNewGame({ home_team: "", away_team: "", kickoff_at: "", home_score: "", away_score: "", ref_spread_home: "", status: "final" });
    loadWeekData(selectedWeek);
  };

  const removeGame = async (game) => {
    if (!window.confirm(`Remove ${game.home_team} vs ${game.away_team}? This also deletes any picks on it.`)) return;
    const { error } = await supabase.from("games").delete().eq("id", game.id);
    if (error) { alert(error.message); return; }
    loadWeekData(selectedWeek);
  };

  const pickFor = (userId, gameId) => picks.find((p) => p.user_id === userId && p.game_id === gameId);
  const pickCount = (userId) => picks.filter((p) => p.user_id === userId).length;
  const selectedWeekRow = weeks.find((w) => w.id === selectedWeek);
  const pickLimit = pickLimitFor(selectedWeekRow, games.length, 5);
  const tbGame = tiebreakerGame(selectedWeekRow, games);

  const setTiebreakerGame = async (gameId) => {
    const { error } = await supabase.from("weeks").update({ tiebreaker_game_id: gameId || null }).eq("id", selectedWeek);
    if (error) { alert(error.message); return; }
    load();
  };
  const saveTiebreaker = async (userId, total) => {
    const res = await authedFetch("/api/commissioner/tiebreakers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ weekId: selectedWeek, userId, total: total === "" ? null : Number(total) }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) alert(body.error || "Something went wrong");
    loadTiebreakers(selectedWeek);
  };

  const setPick = async (game, userId, team, line) => {
    const existing = pickFor(userId, game.id);
    if (!existing && pickCount(userId) >= pickLimit) {
      setWarning(`${members.find((m) => m.user_id === userId)?.display_name} already has ${pickLimit} picks this week. Remove one before adding another.`);
      return;
    }
    setWarning(null);
    // Update the screen right away so it feels instant; the save happens
    // in the background. If it fails, we resync from the server.
    setPicks((prev) => {
      const others = prev.filter((p) => !(p.user_id === userId && p.game_id === game.id));
      return [...others, { ...(existing || {}), id: existing?.id, game_id: game.id, user_id: userId, team, line }];
    });
    const res = await authedFetch("/api/commissioner/set-pick", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ gameId: game.id, userId, team, line }),
    });
    if (!res.ok) {
      const body = await res.json();
      alert(body.error || "Something went wrong");
      loadWeekData(selectedWeek); // resync since our optimistic update was wrong
    }
  };

  const clearPick = async (game, userId) => {
    const existing = pickFor(userId, game.id);
    if (!existing) return;
    setPicks((prev) => prev.filter((p) => !(p.user_id === userId && p.game_id === game.id)));
    setWarning(null);
    await authedFetch("/api/commissioner/clear-pick", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ gameId: game.id, userId }),
    });
  };

  if (loading) return <div className="cc-body">Loading&hellip;</div>;
  if (!isCommissioner) return (
    <>
      <Nav isCommissioner={false} />
      <div className="cc-body">Only league commissioners can see this page.</div>
    </>
  );

  return (
    <>
      <Nav isCommissioner={true} />
      <div className="cc-body">
        <div className="cc-weeklabel" style={{ display: "block", marginBottom: 10 }}>Commissioner Tools</div>
        <p className="cc-hiddennote" style={{ marginTop: 0 }}>
          Use this to backfill weeks played before the league started using the site, or to correct a mistake in the
          current week. Each pick stores each person's own line, and there's no lock/hide behavior here -- you're
          editing the underlying data directly.
        </p>

        <div className="cc-scopetoggle">
          {weeks.map((w) => <button key={w.id} className={"cc-scopebtn" + (selectedWeek === w.id ? " active" : "")} onClick={() => setSelectedWeek(w.id)}>{w.label}</button>)}
        </div>

        <details style={{ marginBottom: 18 }} open>
          <summary className="cc-namelink" style={{ cursor: "pointer" }}>League members ({members.length})</summary>
          <div style={{ marginTop: 10 }}>
            <p className="cc-hiddennote" style={{ marginTop: 0 }}>
              Everyone signs in with a login name and password -- no email needed. Use &ldquo;Set login&rdquo; to give
              someone already in the league (with all their past picks) a login, or to reset a forgotten password.
            </p>
            {members.map((m) => (
              <div key={m.user_id}>
                <div className="cc-leaguepickrow">
                  <span>
                    {m.display_name} {m.role === "commissioner" && <span className="cc-badge" style={{ marginLeft: 6, marginBottom: 0 }}>commissioner</span>}
                    <br />
                    <span className="cc-hiddennote">{m.username ? `login: ${m.username}` : "no login name yet"}</span>
                  </span>
                  <span>
                    <button className="cc-namelink" style={{ marginRight: 12 }} onClick={() => { setLoginMsg(null); setLoginEdit({ userId: m.user_id, username: m.username || "", password: "", error: null }); }}>Set login</button>
                    {m.user_id !== myId && <button className="cc-namelink" onClick={() => removeMember(m.user_id)}>Remove</button>}
                  </span>
                </div>
                {loginEdit?.userId === m.user_id && (
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", margin: "4px 0 12px" }}>
                    <input placeholder="Login name, e.g. diane" autoCapitalize="none" value={loginEdit.username} onChange={(e) => setLoginEdit({ ...loginEdit, username: e.target.value })} style={{ padding: 8, width: 170 }} />
                    <input placeholder={m.username ? "New password (blank = keep)" : "Password"} value={loginEdit.password} onChange={(e) => setLoginEdit({ ...loginEdit, password: e.target.value })} style={{ padding: 8, width: 200 }} />
                    <button className="cc-savebtn" onClick={saveLogin}>Save</button>
                    <button className="cc-namelink" onClick={() => setLoginEdit(null)}>Cancel</button>
                    {loginEdit.error && <div className="cc-warning" style={{ width: "100%" }}>{loginEdit.error}</div>}
                  </div>
                )}
              </div>
            ))}
            {loginMsg && <div className="cc-savedbanner" style={{ marginTop: 10 }}>{loginMsg}</div>}
            <div className="cc-hiddennote" style={{ marginTop: 16 }}>Add someone new:</div>
            <div style={{ display: "flex", gap: 8, marginTop: 6, flexWrap: "wrap" }}>
              <input placeholder="Name the league sees" value={newMember.displayName} onChange={(e) => setNewMember({ ...newMember, displayName: e.target.value })} style={{ padding: 8, width: 170 }} />
              <input placeholder="Login name" autoCapitalize="none" value={newMember.username} onChange={(e) => setNewMember({ ...newMember, username: e.target.value })} style={{ padding: 8, width: 140 }} />
              <input placeholder="Password (6+ characters)" value={newMember.password} onChange={(e) => setNewMember({ ...newMember, password: e.target.value })} style={{ padding: 8, width: 190 }} />
              <button className="cc-savebtn" onClick={addMember}>Add member</button>
            </div>
            {addError && <div className="cc-warning">{addError}</div>}
            {addInfo && <div className="cc-savedbanner" style={{ marginTop: 10 }}>{addInfo}</div>}
            <p className="cc-hiddennote">They can change their password later on their Profile page.</p>
          </div>
        </details>

        <details style={{ marginBottom: 18 }}>
          <summary className="cc-namelink" style={{ cursor: "pointer" }}>Playoff seeds</summary>
          <p className="cc-hiddennote" style={{ marginTop: 8 }}>
            Set once the regular season ends. Wild Card: only seeds 3 &amp; 4 pick, 5 of the 6 games, with a
            total-points tiebreaker. Divisional: seeds 1 &amp; 2 plus the Wild Card winner pick all 4 games; anyone tied for
            first goes on to the Conference Championships, then the Super Bowl if still tied. Each seed number can only
            belong to one person -- assigning it to someone else automatically clears it from whoever had it.
            <br /><br />
            Seeds fill in automatically from the standings once every regular-season game through Week 18 is final
            (it only happens once, and never overwrites seeds you've set). If there's a tie anywhere in the top 5, they're
            left for you to set here.
          </p>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
            <button className="cc-savebtn" onClick={seedFromStandings}>Seed top 4 from standings</button>
            <button className="cc-savebtn" onClick={createPlayoffWeeks}>Create the playoff weeks</button>
          </div>
          {playoffMsg && <div className="cc-savedbanner" style={{ marginTop: 10 }}>{playoffMsg}</div>}
          <div style={{ marginTop: 10 }}>
            {members.map((m) => (
              <div className="cc-leaguepickrow" key={m.user_id}>
                <span>{m.display_name}</span>
                <select value={m.playoff_seed || ""} onChange={(e) => setSeed(m.user_id, e.target.value)} style={{ padding: 6 }}>
                  <option value="">No seed</option>
                  <option value="1">Seed 1 (bye)</option>
                  <option value="2">Seed 2 (bye)</option>
                  <option value="3">Seed 3</option>
                  <option value="4">Seed 4</option>
                </select>
              </div>
            ))}
          </div>
          {seedMsg && <div className="cc-warning">{seedMsg}</div>}
        </details>

        <div style={{ marginBottom: 18 }}>
          <button className="cc-savebtn" disabled={resyncing} onClick={resyncAll}>
            {resyncing ? "Resyncing…" : "Resync every week now"}
          </button>
          <p className="cc-hiddennote">
            The routine sync only checks the current week to stay fast. Use this if an older or future week's
            games/scores look stale, or right after generating a new season.
          </p>
          {resyncMsg && <div className="cc-savedbanner">{resyncMsg}</div>}
        </div>

        <details style={{ marginBottom: 18 }}>
          <summary className="cc-namelink" style={{ cursor: "pointer" }}>+ Set up the whole season at once</summary>
          <div style={{ marginTop: 10 }}>
            <p className="cc-hiddennote" style={{ marginTop: 0 }}>
              Generates all 18 regular-season weeks with real date ranges, so incoming games automatically sort
              into the correct week from now on. Pick the date of the Tuesday (or any day) right before Week 1's
              first game -- each week then runs 7 days from there.
            </p>
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <input type="date" value={seasonStartDate} onChange={(e) => setSeasonStartDate(e.target.value)} style={{ padding: 8 }} />
              <button className="cc-savebtn" onClick={setupSeason}>Generate 18 weeks</button>
            </div>
            {seasonSetupMsg && <div className="cc-savedbanner" style={{ marginTop: 10 }}>{seasonSetupMsg}</div>}
          </div>
        </details>

        <details style={{ marginBottom: 18 }}>
          <summary className="cc-namelink" style={{ cursor: "pointer" }}>+ Create a single new week</summary>
          <p className="cc-hiddennote" style={{ marginTop: 8 }}>
            This is what you'll use for playoff weeks once the regular season ends -- set type to "Wild Card" or
            "Divisional" and the odds/schedule sync will automatically pull in the real playoff matchups from ESPN
            as soon as they're announced, same as it does for the regular season.
          </p>
          <div style={{ display: "flex", gap: 10, marginTop: 10, flexWrap: "wrap", alignItems: "center" }}>
            <input placeholder="Label, e.g. Wild Card" value={newWeekLabel} onChange={(e) => setNewWeekLabel(e.target.value)} style={{ padding: 8 }} />
            <input placeholder="Week #" type="number" value={newWeekNumber} onChange={(e) => setNewWeekNumber(e.target.value)} style={{ padding: 8, width: 80 }} />
            <select value={newWeekType} onChange={(e) => setNewWeekType(e.target.value)} style={{ padding: 8 }}>
              <option value="regular">Regular season</option>
              <option value="playoff_r1">Playoffs round 1 (Wild Card)</option>
              <option value="playoff_r2">Playoffs round 2 (Divisional)</option>
              <option value="playoff_r3">Playoffs round 3 (Conference Championships, tiebreaker)</option>
              <option value="playoff_r4">Playoffs round 4 (Super Bowl, tiebreaker)</option>
            </select>
            <input type="date" value={newWeekStart} onChange={(e) => setNewWeekStart(e.target.value)} style={{ padding: 8 }} title="Start date (for sorting games into this week)" />
            <input type="date" value={newWeekEnd} onChange={(e) => setNewWeekEnd(e.target.value)} style={{ padding: 8 }} title="End date" />
            <button className="cc-savebtn" onClick={createWeek}>Create week</button>
          </div>
        </details>

        {selectedWeek && (
          <>
            <details style={{ marginBottom: 18 }}>
              <summary className="cc-namelink" style={{ cursor: "pointer" }}>+ Add a game to this week</summary>
              <p className="cc-hiddennote" style={{ marginTop: 8 }}>
                "Home line" is the spread from the home team's perspective (negative if they're favored, e.g. -3.5;
                positive if they're the underdog, e.g. +3.5). Set status to "Final" only for a game that's
                already been played -- that's what unlocks entering the score and lets picks get graded.
                Leave it "Scheduled" for a normal upcoming game.
              </p>
              <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap", alignItems: "center" }}>
                <input placeholder="Home (e.g. PHI)" value={newGame.home_team} onChange={(e) => setNewGame({ ...newGame, home_team: e.target.value })} style={{ padding: 8, width: 90 }} />
                <input placeholder="Away (e.g. DAL)" value={newGame.away_team} onChange={(e) => setNewGame({ ...newGame, away_team: e.target.value })} style={{ padding: 8, width: 90 }} />
                <input type="datetime-local" value={newGame.kickoff_at} onChange={(e) => setNewGame({ ...newGame, kickoff_at: e.target.value })} style={{ padding: 8 }} />
                <input placeholder="Home line" type="number" step="0.5" value={newGame.ref_spread_home} onChange={(e) => setNewGame({ ...newGame, ref_spread_home: e.target.value })} style={{ padding: 8, width: 90 }} />
                <select value={newGame.status} onChange={(e) => setNewGame({ ...newGame, status: e.target.value })} style={{ padding: 8 }}>
                  <option value="scheduled">Scheduled (live week)</option>
                  <option value="final">Final (backfilled)</option>
                </select>
                {newGame.status === "final" && (
                  <>
                    <input placeholder="Home score" type="number" value={newGame.home_score} onChange={(e) => setNewGame({ ...newGame, home_score: e.target.value })} style={{ padding: 8, width: 90 }} />
                    <input placeholder="Away score" type="number" value={newGame.away_score} onChange={(e) => setNewGame({ ...newGame, away_score: e.target.value })} style={{ padding: 8, width: 90 }} />
                  </>
                )}
                <button className="cc-savebtn" onClick={addGame}>Add game</button>
              </div>
            </details>

            <div className="cc-gridwrap">
              <table className="cc-grid">
                <thead><tr><th>Game</th>{members.map((m) => <th key={m.user_id}>{m.display_name}</th>)}</tr></thead>
                <tbody>
                  {games.map((g) => (
                    <tr key={g.id}>
                      <td className="name-cell">
                        {g.home_team}/{g.away_team}<br />
                        <span style={{ color: "var(--text-dim)", fontFamily: "Inter, sans-serif", fontSize: 11 }}>{g.status === "final" ? `${g.home_team} ${g.home_score} – ${g.away_team} ${g.away_score}` : "not played yet"}</span><br />
                        <button className="cc-namelink" style={{ fontSize: 11, color: "#E58C7C" }} onClick={() => removeGame(g)}>Remove</button>
                      </td>
                      {members.map((m) => {
                        const p = pickFor(m.user_id, g.id);
                        return (
                          <td key={m.user_id}>
                            <div className="cc-bfcell">
                              <select value={p?.team || ""} onChange={(e) => {
                                const team = e.target.value;
                                if (!team) { clearPick(g, m.user_id); return; }
                                const dflt = team === g.home_team ? g.ref_spread_home : -g.ref_spread_home;
                                setPick(g, m.user_id, team, p && p.team === team ? p.line : (dflt ?? 0));
                              }}>
                                <option value="">—</option>
                                <option value={g.home_team}>{g.home_team}</option>
                                <option value={g.away_team}>{g.away_team}</option>
                              </select>
                              {p && (
                                <LineInput value={p.line} onCommit={(line) => setPick(g, m.user_id, p.team, line)} />
                              )}
                            </div>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                  <tr>
                    <td className="name-cell">Picks used</td>
                    {members.map((m) => <td key={m.user_id} className="cc-num">{pickCount(m.user_id)}/{pickLimit}</td>)}
                  </tr>
                  {tbGame && (
                    <tr>
                      <td className="name-cell">
                        Tiebreaker total
                        <br />
                        <select value={selectedWeekRow?.tiebreaker_game_id || ""} onChange={(e) => setTiebreakerGame(e.target.value)} style={{ fontSize: 11, marginTop: 4, maxWidth: 150 }}>
                          <option value="">Last game ({tiebreakerGame({ ...selectedWeekRow, tiebreaker_game_id: null }, games)?.away_team} @ {tiebreakerGame({ ...selectedWeekRow, tiebreaker_game_id: null }, games)?.home_team})</option>
                          {games.map((g) => <option key={g.id} value={g.id}>{g.away_team} @ {g.home_team}</option>)}
                        </select>
                      </td>
                      {members.map((m) => (
                        <td key={m.user_id}>
                          <div className="cc-bfcell">
                            <input type="number" min="0" max="200" defaultValue={tiebreakers[m.user_id] ?? ""} key={`${selectedWeek}-${m.user_id}-${tiebreakers[m.user_id] ?? ""}`}
                              onBlur={(e) => { if (e.target.value !== String(tiebreakers[m.user_id] ?? "")) saveTiebreaker(m.user_id, e.target.value); }} />
                          </div>
                        </td>
                      ))}
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {warning && <div className="cc-warning">⚠ {warning}</div>}
          </>
        )}

        <details style={{ marginTop: 40, borderTop: "1px solid var(--loss)", paddingTop: 16 }}>
          <summary className="cc-namelink" style={{ cursor: "pointer", color: "#E58C7C" }}>Danger zone</summary>
          <div style={{ marginTop: 10 }}>
            <p className="cc-hiddennote" style={{ marginTop: 0 }}>
              Deleting the league permanently removes every week, game, and pick in it -- there's no undo. Useful
              for clearing out a test league before you add everyone for real.
            </p>
            <div className="cc-field">
              <label>Type the league name ({leagueName}) to confirm</label>
              <input value={confirmDeleteText} onChange={(e) => setConfirmDeleteText(e.target.value)} />
            </div>
            <button
              className="cc-savebtn"
              style={{ background: "var(--loss)", color: "#fff" }}
              disabled={confirmDeleteText !== leagueName}
              onClick={deleteLeague}
            >
              Delete this league
            </button>
          </div>
        </details>
      </div>
    </>
  );
}