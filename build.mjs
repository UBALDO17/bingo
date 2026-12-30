import { build } from "esbuild";
import { cpSync, rmSync, mkdirSync } from "node:fs";
rmSync("docs", { recursive: true, force: true });
mkdirSync("docs");
cpSync("src/index.html", "docs/index.html");
cpSync("src/icon.svg", "docs/icon.svg");
await build({
  entryPoints: { app: "src/app.js", style: "src/style.css" },
  bundle: true, minify: true, format: "iife", outdir: "docs", target: ["es2022", "safari15.4"],
  loader: { ".woff2": "file", ".woff": "empty" }, logLevel: "info",
});
