import type { Metadata } from "next";
import { AuthForm } from "../../lib/auth-form";

export const metadata: Metadata = { title: "Sign in · EcoFight" };

export default function SignInPage() {
  return <AuthForm mode="sign-in" />;
}
