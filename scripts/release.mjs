// npm run release [patch|minor|major|x.y.z]
// Tests, signs and publishes an update. TVs pick it up on their next start.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import nacl from "tweetnacl";
import { build, json } from "../build.mjs";
import { fingerprint, makeUpdate, newAssets } from "./shell.mjs";
const run = (cmd, ...args) => execFileSync(cmd, args, { stdio: "inherit" });
// Keep every release installable from the oldest compatible IPK. Repackaging
// a more recent installer can move installed.json past assets older TVs need.
const installed = json("scripts/ota-base.json");
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
if (git("branch", "--show-current") !== "main" || git("status", "--porcelain"))
  throw Error("Commit the intended changes on a clean main branch first.");
if (
  !/^(?:https:\/\/github\.com\/|git@github\.com:)nimuri122\/cinemaos-webos(?:\.git)?$/.test(
    git("remote", "get-url", "--push", "origin"),
  )
)
  throw Error("The release remote does not match the TV update feed.");
const now = fingerprint().shell;
const changed = Object.keys(now).filter((k) => now[k] !== installed.shell[k]);
if (changed.length) {
  console.error(
    `Changed: ${changed.join(", ")}. Build a new IPK and review the shell number and OTA baseline before publishing.`,
  );
  process.exit(1);
}
const config = json("update.config.json");
const secret = Buffer.from(
  json(homedir() + "/.cinemaos/update-key.json").secretKey,
  "base64",
);
if (
  Buffer.from(nacl.sign.keyPair.fromSecretKey(secret).publicKey).toString(
    "base64",
  ) !== config.key
)
  throw Error("The signing key does not match the installed app.");
const before = readFileSync("package.json", "utf8");
const pkg = JSON.parse(before);
const oldLock = readFileSync("package-lock.json", "utf8");
const lock = JSON.parse(oldLock);
const kind = process.argv[2] || "patch";
if (/^\d+\.\d+\.\d+$/.test(kind)) pkg.version = kind;
else {
  const at = ["major", "minor", "patch"].indexOf(kind);
  if (at < 0) throw Error("Use patch, minor, major or a version number.");
  pkg.version = pkg.version
    .split(".")
    .map((n, i) => (i < at ? Number(n) : i === at ? Number(n) + 1 : 0))
    .join(".");
}
const oldVersion = JSON.parse(before).version.split(".").map(Number);
const delta = pkg.version
  .split(".")
  .map((n, i) => Number(n) - oldVersion[i])
  .find((n) => n !== 0);
if (!(delta > 0)) throw Error("Choose a newer version.");
lock.version = lock.packages[""].version = pkg.version;
try {
  writeFileSync("package.json", JSON.stringify(pkg, null, 2) + "\n");
  writeFileSync("package-lock.json", JSON.stringify(lock, null, 2) + "\n");
  run("npm", "test");
  writeFileSync(
    "update.json",
    makeUpdate({
      dir: await build(),
      version: pkg.version,
      shell: config.shell,
      assets: newAssets(installed),
      secret: new Uint8Array(secret),
    }),
  );
} catch (e) {
  writeFileSync("package.json", before);
  writeFileSync("package-lock.json", oldLock);
  throw e;
}
run("git", "add", "--", "package.json", "package-lock.json", "update.json");
run("git", "commit", "-m", "Release " + pkg.version);
run("git", "push", "-u", "origin", "main");
console.log(
  "Published " + pkg.version + ". GitHub can take about 5 minutes to serve it.",
);
