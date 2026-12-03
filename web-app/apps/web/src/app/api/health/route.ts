// The health check Render polls (documentation/deployment/render.md). It answers without touching the database,
// so a database outage does not make Render restart a web app that is otherwise fine.
export const dynamic = "force-dynamic";

export function GET() {
  return Response.json({ status: "ok" });
}
