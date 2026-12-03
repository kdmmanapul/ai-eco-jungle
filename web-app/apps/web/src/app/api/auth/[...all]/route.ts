import { toNextJsHandler } from "better-auth/next-js";
import { getAuth } from "../../../../lib/auth";

// Every Better Auth endpoint: sign-in, sign-up, the guest session, the game token (/api/auth/token) and the public keys (/api/auth/jwks).
export function GET(request: Request): Promise<Response> {
  return toNextJsHandler(getAuth()).GET(request);
}
export function POST(request: Request): Promise<Response> {
  return toNextJsHandler(getAuth()).POST(request);
}
