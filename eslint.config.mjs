import next from "eslint-config-next/core-web-vitals";
import ts from "eslint-config-next/typescript";

const config = [
  { ignores: [".next/**", ".tmp/**", "out/**", "node_modules/**", "next-env.d.ts", "test-results/**", "playwright-report/**"] },
  ...next,
  ...ts,
  // 画像は端末内のBlobを表示するため next/image の最適化は使えない
  { rules: { "@next/next/no-img-element": "off" } },
];
export default config;
