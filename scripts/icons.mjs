// public/icons/icon.svg から PNG のアイコンを作る（npm run icons）
import { readFileSync } from "node:fs";
import { chromium } from "@playwright/test";

const svg = readFileSync("public/icons/icon.svg", "utf8");
const square = svg.replace('rx="112"', 'rx="0"');
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const page = await browser.newPage();
for (const [name, size, src] of [["icon-192", 192, svg], ["icon-512", 512, svg], ["maskable-512", 512, square], ["apple-touch-icon", 180, square]]) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<style>body{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${src}`);
  await page.screenshot({ path: `public/icons/${name}.png`, omitBackground: true });
}
await browser.close();
