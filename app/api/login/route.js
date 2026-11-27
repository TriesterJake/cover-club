import { NextResponse } from "next/server";
import { supabaseServer, supabaseAdmin } from "@/lib/supabaseServer";
import { normalizeUsername } from "@/lib/usernames";

// Sign in with a login name (or an email, for older accounts) + password.
// Login names are looked up here on the server so the browser never sees
// the placeholder email behind an account.
export async function POST(request) {
  const body = await request.json().catch(() => ({}));
  const login = String(body.login || "").trim();
  const password = String(body.password || "");
  const wrong = NextResponse.json({ error: "Wrong login name or password." }, { status: 401 });
  if (!login || !password) return wrong;

  let email = login.includes("@") ? login.toLowerCase() : null;
  if (!email) {
    const admin = supabaseAdmin();
    const { data: profile } = await admin
      .from("profiles").select("id").eq("username", normalizeUsername(login)).maybeSingle();
    if (!profile) return wrong;
    const { data: found } = await admin.auth.admin.getUserById(profile.id);
    email = found?.user?.email;
    if (!email) return wrong;
  }

  // The SSR client writes the session cookies onto this response.
  const supabase = supabaseServer();
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) {
    return /invalid login/i.test(error.message) ? wrong : NextResponse.json({ error: error.message }, { status: 400 });
  }
  return NextResponse.json({ ok: true });
}
