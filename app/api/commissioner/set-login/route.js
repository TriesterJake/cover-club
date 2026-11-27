import { NextResponse } from "next/server";
import { supabaseServer, supabaseAdmin } from "@/lib/supabaseServer";
import { normalizeUsername, usernameError, passwordError } from "@/lib/usernames";

// Commissioner sets someone's login name and/or password -- both for
// handing an existing league member (with all their past picks) a login,
// and for resetting a forgotten password. Leave either field blank to
// keep it as it is.
export async function POST(request) {
  const body = await request.json().catch(() => ({}));
  const userId = body.userId;
  const username = body.username ? normalizeUsername(body.username) : null;
  const password = body.password ? String(body.password) : null;

  if (!userId) return NextResponse.json({ error: "Missing person." }, { status: 400 });
  if (!username && !password) return NextResponse.json({ error: "Enter a login name, a password, or both." }, { status: 400 });
  const problem = (username && usernameError(username)) || (password && passwordError(password));
  if (problem) return NextResponse.json({ error: problem }, { status: 400 });

  const supabase = supabaseServer();
  const { data: { user }, error: userErr } = await supabase.auth.getUser();
  if (userErr || !user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const admin = supabaseAdmin();
  const { data: membership } = await admin
    .from("league_members").select("league_id, role").eq("user_id", user.id).limit(1).maybeSingle();
  if (!membership || membership.role !== "commissioner") {
    return NextResponse.json({ error: "Only commissioners can do this" }, { status: 403 });
  }

  const { data: target } = await admin
    .from("league_members").select("user_id")
    .eq("league_id", membership.league_id).eq("user_id", userId).maybeSingle();
  if (!target) return NextResponse.json({ error: "That person isn't in your league." }, { status: 404 });

  if (username) {
    const { data: taken } = await admin.from("profiles").select("id").eq("username", username).neq("id", userId).maybeSingle();
    if (taken) return NextResponse.json({ error: "That login name is taken. Try another." }, { status: 409 });
  }
  // Password first: if Supabase Auth rejects it, nothing has been saved yet.
  if (password) {
    const { error } = await admin.auth.admin.updateUserById(userId, { password });
    if (error) {
      const msg = /database error loading user/i.test(error.message)
        ? "Supabase couldn't load this account, so the password wasn't saved. This happens with accounts created directly in SQL: run the auth.users repair query, then try again."
        : error.message;
      return NextResponse.json({ error: msg }, { status: 400 });
    }
  }
  if (username) {
    const { error } = await admin.from("profiles").update({ username }).eq("id", userId);
    if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  }
  return NextResponse.json({ ok: true });
}
