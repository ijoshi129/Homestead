import { redirect } from "next/navigation";
import { getCurrentUser, hasAnyUsers } from "@/lib/auth";
import { LoginForm } from "./login-form";

export default async function LoginPage() {
  const user = await getCurrentUser();
  if (user) redirect(user.role === "administrator" ? "/admin" : "/");
  // Before the first account exists, send people to the guided setup wizard.
  if (!(await hasAnyUsers())) redirect("/onboarding");
  return <LoginForm initialSetup={false} />;
}
