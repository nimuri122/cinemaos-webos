// What only a package install can change, and how update files are made.
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import nacl from "tweetnacl";
import { json } from "../build.mjs";
const hash = (data) =>
  createHash("sha256").update(data).digest("hex").slice(0, 20);
export function fingerprint() {
  const { version, ...appinfo } = json("app/appinfo.json");
  const parts = {
    updater: readFileSync("src/boot.js"),
    config: readFileSync("update.config.json"),
    page: readFileSync("app/index.html"),
    appinfo: JSON.stringify(appinfo),
    "hls.js": json("node_modules/hls.js/package.json").version,
  };
  const shell = {};
  for (const [name, data] of Object.entries(parts)) shell[name] = hash(data);
  const assets = {};
  for (const name of readdirSync("app/assets"))
    assets["assets/" + name] = hash(readFileSync("app/assets/" + name));
  return { shell, assets };
}
const types = { png: "image/png", svg: "image/svg+xml", jpg: "image/jpeg" };
// New or changed pictures travel inside the update.
export function newAssets(installed) {
  const out = {};
  for (const [name, value] of Object.entries(fingerprint().assets)) {
    if (installed.assets[name] === value) continue;
    const type = types[name.split(".").pop()];
    if (!type) throw Error(name + " can only change with a new package.");
    out[name] = `data:${type};base64,` + readFileSync("app/" + name, "base64");
  }
  return out;
}
export function makeUpdate({ dir, version, shell, assets, secret }) {
  const body = JSON.stringify({
    version,
    shell,
    js: readFileSync(dir + "/main.js", "utf8"),
    css: readFileSync(dir + "/style.css", "utf8"),
    assets,
  });
  // The TV keeps the update in localStorage, which holds about 5 million characters.
  if (body.length > 2000000)
    throw Error("Update is too large; build a package instead.");
  const sig = nacl.sign.detached(new TextEncoder().encode(body), secret);
  return JSON.stringify({ body, sig: Buffer.from(sig).toString("base64") });
}
