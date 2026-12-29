import type { NextConfig } from "next";

const config: NextConfig = {
  // サーバーを持たない静的書き出し。どの静的ホスティングでも動き、オフライン化もしやすい。
  output: "export",
  reactStrictMode: true,
  poweredByHeader: false,
};

export default config;
