import { defineConfig } from "tsup";
import { globSync } from "glob";
import { mkdirSync, copyFileSync } from "node:fs";
import { dirname, join } from "node:path";

const entry = globSync("src/**/*.{js,jsx}", { ignore: ["src/**/*.test.*"] }).map(
  (p) => p.replace(/\\/g, "/")
);

function copyCssAssets() {
  const cssFiles = globSync("src/**/*.css").map((p) => p.replace(/\\/g, "/"));
  for (const file of cssFiles) {
    const dest = join("dist", file.slice("src/".length));
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(file, dest);
  }
}

// Don't clean dist/ in watch mode: overlapping rebuilds can delete each
// other's output and cause intermittent "Module not found" errors.
// scripts/dev.js cleans dist/ once before starting `tsup --watch`.
const isWatch = process.argv.includes("--watch");

export default defineConfig({
  entry,
  format: ["esm"],
  target: "es2020",
  bundle: false,
  splitting: false,
  // Source maps contain the original source, so only create them in watch mode.
  sourcemap: isWatch,
  clean: !isWatch,
  dts: false,
  outDir: "dist",
  esbuildOptions(options) {
    options.jsx = "automatic";
  },
  onSuccess: async () => {
    copyCssAssets();
  },
});