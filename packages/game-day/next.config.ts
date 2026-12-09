import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  transpilePackages: ["@flashstep/predict-client", "@flashstep/slate-service"],
};

export default nextConfig;
