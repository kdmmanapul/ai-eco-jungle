import type { NextConfig } from "next";

const config: NextConfig = {
  // workspace packages ship TypeScript source, so Next compiles them
  transpilePackages: ["@ecofight/shared"],
};

export default config;
