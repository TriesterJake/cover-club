import { createServerClient } from "@supabase/ssr";
import { NextResponse } from "next/server";

export async function middleware(request) {
  let response = NextResponse.next({ request: { headers: request.headers } });
  const written = [];
  const setCookie = (cookie) => {
    written.push(cookie);
    request.cookies.set(cookie);
    // Rebuild the response so it carries the updated request cookies, then
    // re-apply every cookie written so far (a session can span several).
    response = NextResponse.next({ request: { headers: request.headers } });
    written.forEach((c) => response.cookies.set(c));
  };

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    {
      cookies: {
        get(name) { return request.cookies.get(name)?.value; },
        // When the session gets refreshed here, write the new cookies onto
        // the incoming request too (not just the response), so the page or
        // API route handling this request sees the fresh session instead of
        // the expired one -- otherwise saves fail with "Not signed in".
        set(name, value, options) { setCookie({ name, value, ...options }); },
        remove(name, options) { setCookie({ name, value: "", ...options }); },
      },
    }
  );

  const { data: { user } } = await supabase.auth.getUser();

  const isAuthRoute = request.nextUrl.pathname.startsWith("/login") || request.nextUrl.pathname.startsWith("/auth");
  const isApiRoute = request.nextUrl.pathname.startsWith("/api");

  if (!user && !isAuthRoute && !isApiRoute) {
    return NextResponse.redirect(new URL("/login", request.url));
  }
  if (user && isAuthRoute) {
    return NextResponse.redirect(new URL("/picks", request.url));
  }

  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};