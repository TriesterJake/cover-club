import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { normalizeUsername, usernameError, passwordError, placeholderEmail } from "@/lib/usernames";

// Self-signup exists only for the very first person, before any league
// exists, so they can create the league and become its commissioner.
// After that, the commissioner creates everyone's login in Commissioner Tools.
export async function POST(request) {
  const body = await request.json().catch(() => ({}));
  const username = normalizeUsername(body.username);
  const password = String(body.password || "");
  const displayName = String(body.displayName || "").trim();

  const problem = usernameError(username) || passwordError(password);
  if (problem) return NextResponse.json({ error: problem }, { status: 400 });

  const admin = supabaseAdmin();
  const { count: leagueCount } = await admin.from("leagues").select("id", { count: "exact", head: true });
  if ((leagueCount || 0) > 0) {
    return NextResponse.json({ error: "Ask your commissioner for your login name and password." }, { status: 403 });
  }

  const { data: taken } = await admin.from("profiles").select("id").eq("username", username).maybeSingle();
  if (taken) return NextResponse.json({ error: "That login name is taken. Try another." }, { status: 409 });

  const { data: created, error: createErr } = await admin.auth.admin.createUser({
    email: placeholderEmail(), password, email_confirm: true,
  });
  if (createErr) return NextResponse.json({ error: createErr.message }, { status: 400 });

  const { error: profileErr } = await admin.from("profiles")
    .update({ username, display_name: displayName || username }).eq("id", created.user.id);
  if (profileErr) {
    await admin.auth.admin.deleteUser(created.user.id);
    return NextResponse.json({ error: "Couldn't create the account. Please try again." }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
