import { build } from "esbuild";

// Screeps loads `main` as a CommonJS module and calls module.exports.loop each tick.
await build({
  entryPoints: ["src/main.ts"],
  outfile: "dist/main.js",
  bundle: true,
  format: "cjs",
  platform: "neutral",
  target: "es2018",
  sourcemap: false,
  minify: false,
  legalComments: "none",
  logLevel: "info",
});
