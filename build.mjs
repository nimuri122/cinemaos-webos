import { build as bundle } from "esbuild";
import { cpSync, readFileSync, rmSync } from "node:fs";
import { pathToFileURL } from "node:url";
export const json = (file) => JSON.parse(readFileSync(file, "utf8"));
// version: what this code calls itself. shell: see scripts/release.mjs.
export async function build(dir = "build/app", options = {}) {
  const { version, url, key, shell } = {
    version: json("package.json").version,
    ...json("update.config.json"),
    ...options,
  };
  rmSync(dir, { recursive: true, force: true });
  cpSync("app", dir, { recursive: true });
  for (const [file, target] of [
    ["hls.js/LICENSE", "HLS-LICENSE.txt"],
    ["hls.js/dist/hls.min.js", "hls.min.js"],
  ])
    cpSync("node_modules/" + file, dir + "/" + target);
  await bundle({
    entryPoints: ["src/main.js", "src/boot.js"],
    bundle: true,
    target: "chrome79",
    outdir: dir,
    charset: "utf8",
    logOverride: { "require-resolve-not-external": "silent" },
    external: ["crypto"],
    define: {
      __VERSION__: JSON.stringify(version),
      __SHELL__: String(shell),
      __UPDATE_URL__: JSON.stringify(url),
      __UPDATE_KEY__: JSON.stringify(key),
    },
  });
  const sdk =
    "node_modules/@webos-tools/cli/files/templates/tv-sdk-templates/bootplate-web/webOSTVjs-1.2.13/";
  for (const name of ["webOSTV.js", "LICENSE-2.0.txt"])
    cpSync(sdk + name, dir + "/" + name);
  return dir;
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) await build();
