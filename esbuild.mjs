// Bundles the extension into one file for VS Code on the desktop (Node) and one for the web (a web worker): the
// parser, and @h8io/psi with it, which is an ES module, while VS Code loads an extension as CommonJS: on the desktop
// from a .cjs file, since the package's own files are ES modules.
import * as esbuild from "esbuild";

const production = process.argv.includes("--production");

const common = {
  entryPoints: ["src/extension.ts"],
  bundle: true,
  format: "cjs",
  external: ["vscode"],
  minify: production,
  sourcemap: !production,
  logLevel: "info",
};

await Promise.all([
  esbuild.build({ ...common, platform: "node", target: "node20", outfile: "dist/extension.cjs" }),
  esbuild.build({ ...common, platform: "browser", target: "es2022", outfile: "dist/web/extension.js" }),
]);
