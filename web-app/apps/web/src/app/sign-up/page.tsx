import type { Metadata } from "next";
import { AuthForm } from "../../lib/auth-form";

export const metadata: Metadata = { title: "Create an account · EcoFight" };

export default function SignUpPage() {
  return <AuthForm mode="sign-up" />;
}
