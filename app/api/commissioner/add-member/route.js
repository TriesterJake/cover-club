import { NextResponse } from "next/server";
import { supabaseServer, supabaseAdmin } from "@/lib/supabaseServer";
import { normalizeUsername, usernameError, passwordError, placeholderEmail } from "@/lib/usernames";

// Commissioner creates a brand-new person's account directly: display
// name + login name + starting password. No email involved -- hand them
// the login name and password and they can sign in right away.
export async function POST(request) {
  const body = await request.json().catch(() => ({}));
  const displayName = String(body.displayName || "").trim();
  const username = normalizeUsername(body.username);
  const password = String(body.password || "");

  if (!displayName) return NextResponse.json({ error: "Enter the name the league will see." }, { status: 400 });
  const problem = usernameError(username) || passwordError(password);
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

  const { data: taken } = await admin.from("profiles").select("id").eq("username", username).maybeSingle();
  if (taken) return NextResponse.json({ error: "That login name is taken. Try another." }, { status: 409 });

  const { data: created, error: createErr } = await admin.auth.admin.createUser({
    email: placeholderEmail(), password, email_confirm: true,
  });
  if (createErr) return NextResponse.json({ error: createErr.message }, { status: 400 });
  const userId = created.user.id;

  const { error: profileErr } = await admin.from("profiles")
    .update({ username, display_name: displayName }).eq("id", userId);
  const { error: memberErr } = profileErr ? { error: profileErr } : await admin
    .from("league_members").insert({ league_id: membership.league_id, user_id: userId, role: "member" });
  if (memberErr) {
    await admin.auth.admin.deleteUser(userId); // don't leave a half-made account behind
    return NextResponse.json({ error: "Couldn't add them. Please try again." }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
