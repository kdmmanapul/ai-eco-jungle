import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "EcoFight: a live jungle",
  description:
    "A jungle that runs by itself, day and night. Watch it live, predict who survives, and drop help into the wild with free Seeds.",
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#0F2A1D" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="font-sans antialiased">{children}</body>
    </html>
  );
}
