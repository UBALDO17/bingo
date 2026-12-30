import { build } from "esbuild";
import { cpSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
rmSync("docs", { recursive: true, force: true });
mkdirSync("docs");
writeFileSync("docs/CNAME", "bingo.christianubaldo.com\n"); // GitHub Pages custom domain
writeFileSync("docs/.nojekyll", "");
cpSync("src/index.html", "docs/index.html");
cpSync("src/icon.svg", "docs/icon.svg");
await build({
  entryPoints: { app: "src/app.js", style: "src/style.css" },
  bundle: true, minify: true, format: "iife", outdir: "docs", target: ["es2022", "safari15.4"],
  loader: { ".woff2": "file", ".woff": "empty" }, logLevel: "info",
});
// Phones cache files for a while; a changed address makes them load the new version right away.
const { readFileSync } = await import("node:fs");
const { createHash } = await import("node:crypto");
const v = (f) => createHash("sha256").update(readFileSync(`docs/${f}`)).digest("hex").slice(0, 8);
writeFileSync("docs/index.html", readFileSync("docs/index.html", "utf8").replace("app.js", `app.js?v=${v("app.js")}`).replace("style.css", `style.css?v=${v("style.css")}`));
