import { randomUUID } from "crypto";

// Login names are case-insensitive: always stored and compared lowercase.
export function normalizeUsername(raw) {
  return String(raw || "").trim().toLowerCase();
}

export function usernameError(username) {
  if (!/^[a-z0-9._-]{2,30}$/.test(username)) {
    return "Login names need 2-30 characters: letters, numbers, dots, dashes or underscores (no spaces).";
  }
  return null;
}

export function passwordError(password) {
  if (typeof password !== "string" || password.length < 6) return "Password must be at least 6 characters.";
  if (password.length > 72) return "Password must be 72 characters or fewer.";
  return null;
}

// Supabase requires an email behind every account. People who sign in with
// a login name get this placeholder instead; example.com is reserved and
// never receives mail, and nobody ever has to see or type it.
export function placeholderEmail() {
  return `login-${randomUUID()}@example.com`;
}
