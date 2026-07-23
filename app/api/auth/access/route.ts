import { eq, sql } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { createSession } from "@/lib/auth";
import { verifyAccessJwt } from "@/lib/cf-access";

// Single sign-on entry point for Cloudflare Access. A verified Access token whose
// email matches an active Homestead user gets a real session and is dropped into
// the app; anything else falls through to the normal password login.
function safeNext(raw: string | null): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//")) return "/";
  return raw;
}

export async function GET(request: NextRequest) {
  const loginUrl = new URL("/login", request.url);
  const token = request.headers.get("cf-access-jwt-assertion") ?? request.cookies.get("CF_Authorization")?.value ?? null;

  const claims = await verifyAccessJwt(token);
  if (!claims) return NextResponse.redirect(loginUrl);

  const [user] = await getDb().select().from(users).where(eq(sql`lower(${users.email})`, claims.email)).limit(1);
  if (!user || user.status !== "active") return NextResponse.redirect(loginUrl);

  const next = user.role === "administrator" ? "/admin" : safeNext(new URL(request.url).searchParams.get("next"));
  const response = NextResponse.redirect(new URL(next, request.url));
  response.headers.set("Cache-Control", "private, no-store");
  await getDb().update(users).set({ lastLoginAt: new Date(), updatedAt: new Date() }).where(eq(users.id, user.id));
  await createSession(user.id, request, response);
  return response;
}
