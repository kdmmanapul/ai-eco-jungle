"use client";

import dynamic from "next/dynamic";

// Three.js needs the browser's graphics context, so the view is never rendered on the server (ADR 0006).
const JungleApp = dynamic(() => import("./jungle-app").then((m) => m.JungleApp), {
  ssr: false,
  loading: () => <p className="grid h-full place-items-center text-bone-100/80">Growing the jungle…</p>,
});

export function JungleLoader() {
  return <JungleApp />;
}
