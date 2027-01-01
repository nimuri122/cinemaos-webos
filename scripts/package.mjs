// npm run package: builds the .ipk and records what it contains, so later
// updates know which files the TV already has.
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { build, json } from "../build.mjs";
import { fingerprint } from "./shell.mjs";
const { version } = json("package.json");
const save = (file, data) =>
  writeFileSync(file, JSON.stringify(data, null, 2) + "\n");
save("app/appinfo.json", { ...json("app/appinfo.json"), version });
await build();
execFileSync("npx", ["ares-package", "build/app", "-o", "build"], {
  stdio: "inherit",
});
save("installed.json", { version, ...fingerprint() });
