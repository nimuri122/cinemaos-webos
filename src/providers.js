// Plain HTTP stream services. No video preflights or remote executable code.
import { fileName } from "./formats";
// st.111477.xyz/configure: each generated worker link consumes a credit.
// Ask for one small file and one large file in a single lookup.
const linkLimit = 2;
const config = btoa("https://a.111477.xyz/::sort=file-desc::limit=" + linkLimit)
  .replace(/=+$/, "")
  .replace(/\+/g, "-")
  .replace(/\//g, "_");
// Use the personal URL from PenguPlay's Copy Addon URL. Never follow a
// lookalike origin or a link to the public sign-in video.
export const penguBase = (base) =>
  /^https:\/\/pengu\.uk\/[^/?#]+$/.test(base || "");
const penguNames = [
  "Arctic",
  "PenguVOD",
  "4KHDHub",
  "2Peckle",
  "VegaMovies",
  "MovieBox",
  "MoviesDrives",
  "VAPlayer",
  "VidLink",
  "HDHub4u",
  "Cinejoy",
  "LaMovie",
  "VidRock",
  "Flicx",
  "FlyStream",
  "VidCore",
  "KissKH",
  "Obejrzyj",
  "SoloLatino",
  "Moflix",
  "Miruro",
  "Anikoto",
  "ToonWorld4All",
  "Ani.pm",
  "Reanime",
];
export function penguSource(stream) {
  // Prefer a named provider over a movie title that happens to contain one.
  for (const field of [
    stream.provider,
    stream.name,
    stream.description,
    stream.title,
  ]) {
    if (typeof field !== "string") continue;
    const text = field
      .normalize("NFKC")
      .replace(/[^a-z0-9]/gi, "")
      .toLowerCase();
    const found = penguNames.find((n) =>
      text.includes(n.toLowerCase().replace(".", "")),
    );
    if (found) return "PenguPlay · " + found;
  }
  return "PenguPlay";
}
export const builtins = [
  {
    key: "pengu",
    label: "PenguPlay",
    note: "Use your providers and quality filters from pengu.uk",
  },
  {
    key: "webstreamr",
    label: "WebStreamr",
    base: "https://mc.masoko.net",
    note: "Masoko · HTTP video and adaptive playlists",
  },
  {
    key: "desiflix",
    label: "DesiFlix",
    base: "https://manifest.desitvhub.eu.org",
    note: "Indian movies and series · Direct files",
  },
  {
    key: "fourMovies",
    label: "4Movies",
    optional: true,
    note: "Experimental · Multi-language sources by TMDB ID",
  },
  {
    key: "a11",
    label: "111477",
    base: "https://st.111477.xyz/config/" + config,
    manual: true,
    note: "Manual · Up to two proxy links per search",
  },
];
export const enabled = (p, settings) =>
  p.key === "pengu"
    ? penguBase(settings.pengu) && settings.sourceFlags?.pengu !== false
    : (settings.sourceFlags?.[p.key] ??
      (!p.optional && settings.builtins !== false));
export const limitedURL = (url) =>
  /(^|\.)111477\.xyz$/i.test(new URL(url).hostname);
export function automaticProviders(m, e, id, settings) {
  const list = [];
  if (settings.addon && !limitedURL(settings.addon))
    list.push({
      key: "custom",
      base: settings.addon,
      label: "",
      id: e?.id || m.id,
    });
  for (const p of builtins) {
    if (p.manual || !enabled(p, settings)) continue;
    if (p.key === "pengu") {
      const titleId = id || e?.id || m.id;
      if (/^(?:tt\d+|kitsu:\d+)(?::\d+)*$/.test(titleId))
        list.push({ ...p, base: settings.pengu, id: titleId });
      continue;
    }
    if (!id || (p.base && p.base === settings.addon)) continue;
    if (p.key === "fourMovies") {
      if (!/^\d+$/.test(m.moviedb_id) || m.id.startsWith("kitsu:")) continue;
      const [, season, episode] = id.split(":");
      const query = e ? "tv&season=" + season + "&episode=" + episode : "movie";
      list.push({
        ...p,
        url:
          "https://4movie.in/api/hubcloud?tmdb=" +
          m.moviedb_id +
          "&type=" +
          query,
      });
    } else list.push({ ...p, id });
  }
  return list;
}
// DesiFlix sometimes returns a different title. Reject mismatched years and episodes.
const normalize = (s) =>
  " " +
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim() +
  " ";
export function matchesDesi(s, m, id) {
  const file = s.behaviorHints?.filename || fileName(s.url);
  const subject = /\.(?:mp4|mkv|webm|m4v)|\bS\d+E\d+\b/i.test(file)
    ? file
    : s.title || file;
  const name = normalize(subject);
  if (![m.name, m.originalTitle].some((t) => t && name.includes(normalize(t))))
    return false;
  const year = parseInt(m.releaseInfo, 10),
    years = name.match(/\b(?:19|20)\d{2}\b/g);
  if (
    m.type === "movie" &&
    year &&
    years &&
    !years.some((y) => Math.abs(+y - year) <= 1)
  )
    return false;
  const ep = subject.match(/S(\d{1,2})[ ._-]*E(\d{1,3})/i);
  const [, season, episode] = id.split(":");
  return !ep || !season || (+ep[1] === +season && +ep[2] === +episode);
}

// Keep signed media URLs in memory only. Persist only timestamps so that
// closing and reopening the app cannot reset the lookup or playback pause.
const minute = 60000,
  cache = new Map();
// Estimate this installation's usage locally. Leave two of 50 credits in
// reserve. We cannot observe other clients on the same connection. No polling.
const refill = 5 * minute,
  capacity = 48;
let busy = false;
let limits = {};
try {
  limits = JSON.parse(localStorage.getItem("cos.a11.wait")) || {};
} catch {}
function reserve(action, delay = minute) {
  limits[action] = Math.max(limits[action] || 0, Date.now() + delay);
  try {
    localStorage.setItem("cos.a11.wait", JSON.stringify(limits));
  } catch {}
}
export function delayFor(action) {
  const quota =
    action === "lookup"
      ? (limits.fullAt || 0) - (capacity - linkLimit) * refill
      : 0;
  return Math.max(
    0,
    Math.ceil(
      (Math.max(limits[action] || 0, limits.server || 0, quota) - Date.now()) /
        1000,
    ),
  );
}
export function reservePlay() {
  const left = delayFor("play");
  if (!left) reserve("play");
  return left;
}
export function failedPlay(limited) {
  reserve("play");
  if (limited) reserve("server");
}
export function serverWait() {
  return delayFor("server");
}
export function manualProvider(settings) {
  const p = builtins.find((p) => p.manual);
  if (!enabled(p, settings)) return null;
  // Legacy 111477 URLs may request up to 50 worker links. Use the same
  // two-link configuration for all installations without rewriting settings.
  return p;
}
export async function lookupManual(provider, id, type, fetchLinks) {
  const key = [provider.base, type, id].join("|");
  if (serverWait()) throw Error("HTTP 429");
  const hit = cache.get(key);
  if (hit && Date.now() < hit.expiry) return hit.links;
  if (busy) throw Error("A 111477 search is already running.");
  const left = delayFor("lookup");
  if (left) throw Error("Wait " + left + "s before searching 111477 again.");
  busy = true;
  // Charge even on abort. The service may already have generated both links.
  limits.fullAt = Math.max(limits.fullAt || 0, Date.now()) + linkLimit * refill;
  reserve("lookup");
  try {
    const links = await fetchLinks({ ...provider, id });
    if (cache.size >= 8) cache.delete(cache.keys().next().value);
    cache.set(key, {
      links,
      expiry: Date.now() + (links.length ? 5 * minute : minute),
    });
    return links;
  } catch (err) {
    if (err.message === "HTTP 429") {
      reserve("server", Math.max(minute, err.retryAfter || refill));
    }
    throw err;
  } finally {
    busy = false;
  }
}
