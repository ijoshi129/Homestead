import { HouseholdApp } from "./household-app";
import { getCurrentUser } from "@/lib/auth";
import { cfAccessConfigured } from "@/lib/cf-access";
import { redirect } from "next/navigation";

export default async function Home() {
  const user = await getCurrentUser();
  if (!user) redirect(cfAccessConfigured() ? "/api/auth/access?next=%2F" : "/login");
  if (user.role === "administrator") redirect("/admin");
  return <HouseholdApp />;
}
