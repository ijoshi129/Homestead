import { headers } from "next/headers";
import { HouseholdApp } from "./household-app";
import { getCurrentUser } from "@/lib/auth";
import { cfAccessConfigured } from "@/lib/cf-access";
import { redirect } from "next/navigation";

export default async function Home() {
  const user = await getCurrentUser();
  if (!user) {
    // Only take the SSO hop when a Cloudflare Access token is actually present.
    // Otherwise go straight to /login, keeping the redirect chain short.
    const hasAccessToken = cfAccessConfigured() && Boolean((await headers()).get("cf-access-jwt-assertion"));
    redirect(hasAccessToken ? "/api/auth/access?next=%2F" : "/login");
  }
  if (user.role === "administrator") redirect("/admin");
  return <HouseholdApp />;
}
