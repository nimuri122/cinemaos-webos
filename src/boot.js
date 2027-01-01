// Starts the app and keeps it current. This file ships only in the installed
// package, so an update can never break the updater itself.
import nacl from "tweetnacl";
const SHELL = __SHELL__; // raise when an update needs a new package
const installed = __VERSION__;
const get = (k) => localStorage.getItem("cos." + k);
const set = (k, v) => localStorage.setItem("cos." + k, v);
const drop = (...keys) =>
  keys.forEach((k) => localStorage.removeItem("cos." + k));
const newer = (a, b) => {
  const x = a.split(".").map(Number),
    y = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
};
const bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

function stored() {
  try {
    const u = JSON.parse(get("update"));
    if (
      u &&
      u.shell === SHELL &&
      newer(u.version, installed) &&
      get("updateBad") !== u.version
    )
      return u;
  } catch {}
  drop("update", "updateTries");
  return null;
}
let current = stored();
// Two starts in a row that never finished: go back to the installed version.
if (current && Number(get("updateTries")) >= 2) reject();
function reject() {
  set("updateBad", current.version);
  drop("update", "updateTries");
  current = null;
}

const api = (window.cosUpdate = {
  version: current ? current.version : installed,
  assets: current ? current.assets : {},
  state: "idle",
  onchange: null,
  ready() {
    started = true;
    drop("updateTries");
  },
  restart: () => location.reload(),
  check,
});
let started = false,
  checked = 0,
  hiddenAt = 0,
  running;
function report(state, version) {
  api.state = state;
  if (version) api.next = version;
  api.onchange?.();
  return state;
}
function check() {
  if (!running) running = lookup().finally(() => (running = null));
  return running;
}
async function lookup() {
  if (api.state === "ready") return "ready";
  checked = Date.now();
  report("checking");
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 30000);
  try {
    const r = await fetch(__UPDATE_URL__ + "?t=" + Date.now(), {
      cache: "no-store",
      signal: abort.signal,
    });
    if (r.status === 404) return report("none");
    if (!r.ok) return report("offline");
    const { body, sig } = await r.json();
    const signed = nacl.sign.detached.verify(
      new TextEncoder().encode(body),
      bytes(sig),
      bytes(__UPDATE_KEY__),
    );
    if (!signed) return report("invalid");
    const u = JSON.parse(body);
    if (!newer(u.version, api.version)) return report("current");
    if (get("updateBad") === u.version) return report("failed", u.version);
    if (u.shell !== SHELL) return report("reinstall", u.version);
    set("update", body);
    drop("updateTries");
    return report("ready", u.version);
  } catch {
    return report("offline");
  } finally {
    clearTimeout(timer);
  }
}

function load(src) {
  const script = document.createElement("script");
  script.src = src;
  document.body.append(script);
  return script;
}
if (current) {
  set("updateTries", Number(get("updateTries")) + 1);
  const recover = () => {
    if (started || !current) return;
    reject();
    location.reload();
  };
  window.addEventListener("error", (e) => e.message && recover());
  const style = document.createElement("style");
  style.textContent = current.css;
  document.querySelector("link[rel=stylesheet]").replaceWith(style);
  load(
    URL.createObjectURL(new Blob([current.js], { type: "text/javascript" })),
  ).onerror = recover;
} else load("main.js");

setTimeout(check, 4000);
// TVs keep apps in memory for days, so also look when the app comes back,
// and switch to a waiting update if nothing is playing.
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    hiddenAt = Date.now();
    return;
  }
  const away = Date.now() - hiddenAt;
  if (api.state === "ready") {
    if (away > 600000 && document.getElementById("player").hidden)
      api.restart();
  } else if (Date.now() - checked > 3600000) check();
});
