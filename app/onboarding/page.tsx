import { redirect } from "next/navigation";
import { getCurrentUser, hasAnyUsers } from "@/lib/auth";
import { OnboardingWizard } from "./onboarding-wizard";

// First-run setup. Only available before the first account exists; once the
// household is bootstrapped this route steps aside for the normal login.
export default async function OnboardingPage() {
  if (await hasAnyUsers()) {
    const user = await getCurrentUser();
    redirect(user ? (user.role === "administrator" ? "/admin" : "/") : "/login");
  }
  return <OnboardingWizard />;
}
