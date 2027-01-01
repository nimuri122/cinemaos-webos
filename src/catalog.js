// Catalog metadata and direct stream adapters.
import { formats, fileName } from "./formats";
import {
  automaticProviders,
  matchesDesi,
  lookupManual,
  manualProvider,
  penguSource,
} from "./providers";
const cinema = "https://v3-cinemeta.strem.io",
  kitsu = "https://anime-kitsu.strem.fun";
const cache = new Map();
export async function request(
  url,
  format = "json",
  timeout = 12000,
  signal,
  privateLink = false,
) {
  const controller = new AbortController();
  if (signal?.aborted) throw Error("Cancelled");
  const cancel = () => controller.abort();
  signal?.addEventListener("abort", cancel);
  const timer = setTimeout(cancel, timeout);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      ...(signal || privateLink ? { cache: "no-store" } : {}),
      ...(privateLink ? { redirect: "error" } : {}),
      credentials: "omit",
      referrerPolicy: "no-referrer",
    });
    if (!res.ok) {
      const error = Error("HTTP " + res.status);
      if (res.status === 429) {
        const value = res.headers.get("Retry-After");
        error.retryAfter = value
          ? /^\d+$/.test(value)
            ? Number(value) * 1000
            : Date.parse(value) - Date.now()
          : 0;
      }
      throw error;
    }
    return await res[format]();
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
  }
}
async function metadata(url) {
  const old = cache.get(url);
  if (old && Date.now() - old.time < 15 * 60000) return old.value;
  const value = request(url);
  cache.set(url, { time: Date.now(), value });
  if (cache.size > 90) cache.delete(cache.keys().next().value);
  try {
    return await value;
  } catch (error) {
    cache.delete(url);
    throw error;
  }
}
export const isAnime = (m) => m.id.startsWith("kitsu:");
export const typeName = (m) =>
  isAnime(m) ? "Anime" : m.type === "movie" ? "Movie" : "Series";
export function summary(m) {
  const {
    id,
    name,
    type,
    poster,
    background,
    description,
    genres,
    releaseInfo,
    imdbRating,
    runtime,
    imdb_id,
    moviedb_id,
    logo,
    status,
    country,
    released,
    popularity,
  } = m;
  const names = (v, n) =>
    (Array.isArray(v) ? v : v ? String(v).split(", ") : []).slice(0, n);
  return {
    id,
    name,
    type,
    poster,
    background,
    description: description?.slice(0, 600),
    genres,
    releaseInfo,
    imdbRating,
    runtime,
    imdb_id,
    moviedb_id,
    logo,
    status,
    country,
    released,
    popularity: Number(popularity) || 0,
    cast: names(m.cast, 4),
    director: names(m.director, 2),
  };
}
export async function catalog(type, id = "top", filter = "") {
  const anime = type === "anime";
  const base = anime ? kitsu : cinema;
  const url =
    base +
    "/catalog/" +
    type +
    "/" +
    (anime ? "kitsu-anime-" : "") +
    id +
    (filter ? "/" + filter : "") +
    ".json";
  const data = await metadata(url);
  return (data.metas || [])
    .filter((m) => m.id && m.name)
    .slice(0, 40)
    .map(summary);
}
// Same services, brand colours and logos as ProviderBrandArt.kt. The lists come
// from the public Streaming Catalogs add-on, which needs no API key.
const services =
  "https://7a82163c306e-stremio-netflix-catalog-addon.baby-beamup.club";
export const providers = [
  { id: "nfx", name: "Netflix", logo: "netflix", bg: "#000" },
  {
    id: "amp",
    name: "Prime Video",
    logo: "prime",
    white: true,
    bg: "linear-gradient(135deg,#1fa6f2,#0a7fd1 60%,#0868b0)",
  },
  {
    id: "dnp",
    name: "Disney+",
    logo: "disney",
    bg: "linear-gradient(180deg,#040b26,#0b1e5b 45%,#1f5fd6)",
  },
  { id: "hbm", name: "Max", logo: "hbo", white: true, bg: "#000" },
  { id: "atp", name: "Apple TV+", logo: "appletv", white: true, bg: "#000" },
  { id: "hlu", name: "Hulu", logo: "hulu", bg: "#0b0c0f" },
  {
    id: "pmp",
    name: "Paramount+",
    logo: "paramount",
    white: true,
    bg: "linear-gradient(135deg,#0b6bff,#0045c4 55%,#00195a)",
  },
  {
    id: "cru",
    name: "Crunchyroll",
    logo: "crunchyroll",
    white: true,
    bg: "linear-gradient(135deg,#ff8a2b,#f47521 55%,#c9520e)",
  },
  {
    id: "pcp",
    name: "Peacock",
    bg: "linear-gradient(135deg,#000,#14102b 60%,#2b1b66)",
  },
];
const listings = new Map();
export async function providerCatalog(id, type) {
  const data = await metadata(
    services + "/catalog/" + type + "/" + id + ".json",
  );
  const list = (data.metas || []).filter((m) => m.id && m.name).map(summary);
  for (const m of list) {
    if (!listings.has(m.id)) listings.set(m.id, new Set());
    listings.get(m.id).add(id);
  }
  return list;
}
export const providersOf = (id) =>
  providers.filter((p) => listings.get(id)?.has(p.id));
export async function details(m) {
  const data = await metadata(
    (isAnime(m) ? kitsu : cinema) +
      "/meta/" +
      m.type +
      "/" +
      encodeURIComponent(m.id).replace(/%3A/g, ":") +
      ".json",
  );
  if (!data.meta) throw Error("Missing metadata");
  const merged = { ...m, ...data.meta };
  merged.videos = (merged.videos || [])
    .filter((v) => v.episode != null && v.season != null)
    .sort((a, b) => a.season - b.season || a.episode - b.episode);
  return merged;
}
export function webURL(raw) {
  try {
    const u = new URL(raw);
    if (["https:", "http:"].includes(u.protocol) && !u.username && !u.password)
      return u.href;
  } catch {}
  return "";
}
export function addonBase(value) {
  const url = webURL(value.trim().replace(/^stremio:\/\//, "https://"));
  if (!url) return "";
  const u = new URL(url);
  if (u.search || u.hash) return "";
  return url.replace(/\/+$/, "").replace(/\/manifest\.json$/, "");
}
export function videoId(m, e) {
  const imdb = e?.imdb_id || m.imdb_id || m.id;
  if (!/^tt\d+$/.test(imdb)) return "";
  if (!e) return imdb;
  if (isAnime(m) && (!e.imdbSeason || !e.imdbEpisode)) return "";
  return (
    imdb + ":" + (e.imdbSeason ?? e.season) + ":" + (e.imdbEpisode ?? e.episode)
  );
}
function size(s) {
  const m = s.match(/([\d.,]+)\s*(GB|MB)/i);
  return m
    ? parseFloat(m[1].replace(",", ".")) *
        (m[2].toLowerCase() === "mb" ? 1 / 1024 : 1)
    : 0;
}
// Rank by compatibility before file size. Some providers have opaque URLs
// and report application/octet-stream, so also read the release filename.
export function identify(url, info = "", filename = "", bytes = 0) {
  const text = [filename, fileName(url), info].filter(Boolean).join(" ");
  const gb = Number(bytes) > 0 ? Number(bytes) / 1024 ** 3 : size(text);
  const hls = /\.m3u8\b|\bhls\b/i.test(text);
  const mp4 = /\.(?:mp4|m4v)\b/i.test(text);
  const format = hls ? "HLS" : mp4 ? "MP4" : /\.mkv\b/i.test(text) ? "MKV" : "";
  const { height, marks } = formats(text);
  const quality = height === 2160 ? "4K" : height ? height + "p" : "";
  const extra = [
    /hevc|[xh].?265|hvc1|hev1/i.test(text)
      ? "HEVC"
      : /\bav1\b/i.test(text)
        ? "AV1"
        : /\b[xh].?264\b/i.test(text)
          ? "H.264"
          : "",
  ];
  const costly =
    gb > 15 ||
    /remux|2160p|\b4k\b|truehd|dts|dolby.?vision|\bav1\b/i.test(text);
  const rank =
    (costly ? 10 : 0) +
    (hls ? 0 : mp4 ? 1 : 3) +
    (/(?:hevc|[xh].?265)/i.test(text) ? 2 : 0);
  return {
    hls,
    gb,
    rank,
    height,
    marks,
    file: filename || info,
    specs: [gb >= 0.1 ? gb.toFixed(1) + " GB" : "", format, ...extra]
      .filter(Boolean)
      .join(" · "),
    desc: [format, quality, gb >= 0.1 ? gb.toFixed(1) + " GB" : ""]
      .filter(Boolean)
      .join(" · "),
  };
}
async function streams(provider, m, signal, timeout) {
  const { base, label, id } = provider;
  const data = await request(
    provider.url ||
      base +
        "/stream/" +
        m.type +
        "/" +
        encodeURIComponent(id).replace(/%3A/g, ":") +
        ".json",
    "json",
    timeout,
    signal,
    provider.key === "pengu",
  );
  // The add-on can return a successful HTTP response with a warning
  // disguised as a stream. Never pass its status page to the TV player.
  if (provider.manual) {
    const slowdown =
      /\b(?:slow down(?=\s*(?:$|[-–—:]))|slow down[^\n]*rate.limit|rate.limit(?:ed| reached)|too many requests)\b|111477\.xyz\/slowdown/i;
    if (
      slowdown.test(data?.error) ||
      (Array.isArray(data?.streams) &&
        data.streams.some((r) =>
          [r?.name, r?.title, r?.description, r?.externalUrl, r?.url].some(
            (t) => slowdown.test(t),
          ),
        ))
    )
      throw Error("HTTP 429");
  }
  if (!Array.isArray(data?.streams)) throw Error("Invalid response");
  const links = [];
  for (const raw of data.streams) {
    if (!raw) continue;
    if (
      provider.key === "pengu" &&
      (/\/signin\.mp4(?:[?#]|$)/i.test(raw.url) ||
        /you must sign in|authentication is missing/i.test(
          raw.title + " " + raw.description,
        ))
    )
      throw Error("PenguPlay sign-in");
    // Only browser-playable HTTP media. Reject P2P descriptors even when
    // they include a web seed URL or an HTTP wrapper.
    if (
      raw.infoHash ||
      raw.infohash ||
      raw.magnet ||
      raw.torrent ||
      raw.sources?.some?.((x) => /^(?:magnet:|tracker:|dht:)/i.test(x)) ||
      raw.externalUrl ||
      raw.behaviorHints?.headers ||
      raw.headers ||
      /\b(?:magnet:|p2p|torrents?|bittorrent|webtorrent|debrid|realdebrid|torbox)\b|\.torrent(?:[?#\s]|$)/i.test(
        [
          raw.name,
          raw.title,
          raw.description,
          raw.type,
          raw.url,
          raw.rawUrl,
        ].join(" "),
      )
    )
      continue;
    const s =
      provider.key === "fourMovies"
        ? {
            ...raw,
            url: raw.rawUrl,
            title: [raw.quality, raw.languageName, raw.name]
              .filter(Boolean)
              .join(" · "),
          }
        : raw;
    const url = webURL(s?.url);
    if (!url || s.behaviorHints?.proxyHeaders || /\.mpd($|\?)/i.test(url))
      continue;
    if (provider.key === "desiflix" && !matchesDesi(s, m, id)) continue;
    const info = String(
      s.title || s.description || s.behaviorHints?.filename || "Direct stream",
    )
      .replace(/\s+/g, " ")
      .slice(0, 200);
    links.push({
      url,
      label:
        provider.key === "pengu"
          ? penguSource(s)
          : label || String(s.name || "Add-on").split("\n")[0],
      manual: !!provider.manual,
      info,
      subs: Array.isArray(s.subtitles) ? s.subtitles : [],
      ...identify(
        url,
        [
          s.name,
          s.title,
          s.description,
          s.quality,
          s.resolution,
          s.audio,
          s.hdr,
          s.codec,
        ]
          .filter(Boolean)
          .join(" "),
        s.behaviorHints?.filename,
        s.behaviorHints?.videoSize,
      ),
    });
  }
  // A custom add-on's ordering is user controlled.
  if (label)
    links.sort((a, b) => a.rank - b.rank || b.height - a.height || a.gb - b.gb);
  return links.slice(0, 20);
}
export async function manualLinks(m, e, settings, signal) {
  const provider = manualProvider(settings);
  const id = videoId(m, e);
  if (!provider || !id) throw Error("111477 is unavailable for this title.");
  return lookupManual(provider, id, m.type, (p) =>
    streams(p, m, signal, 20000),
  );
}
export async function sources(m, e, settings, signal, report) {
  const providers = automaticProviders(m, e, videoId(m, e), settings);
  const unique = new Map();
  const snapshot = () => ({
    items: [...unique.values()],
    status: providers
      .map((p) => (p.label || "Add-on") + " · " + (p.status || "Connecting…"))
      .join("   /   "),
  });
  async function lookup(p, timeout) {
    try {
      const list = await streams(p, m, signal, timeout);
      p.status = list.length ? list.length + " available" : "No links";
      p.retry = false;
      for (const item of list)
        if (!unique.has(item.url)) unique.set(item.url, item);
    } catch (err) {
      p.status =
        p.key === "pengu" &&
        ["PenguPlay sign-in", "HTTP 401", "HTTP 403"].includes(err.message)
          ? "Sign in again at pengu.uk and replace the link in Stream sources."
          : err.message === "HTTP 429"
            ? "Request limit reached (HTTP 429). Try later."
            : err.name === "AbortError"
              ? "Timed out"
              : /^HTTP \d+$/.test(err.message)
                ? err.message
                : "Unavailable";
      p.retry = p.key === "custom" && !/^HTTP 4(?!08)/.test(err.message);
    }
    if (!signal.aborted) report(snapshot());
  }
  report(snapshot());
  await Promise.all(
    providers.map((p) => lookup(p, p.key === "pengu" ? 25000 : 14000)),
  );
  if (!unique.size && !signal.aborted) {
    const slow = providers.filter((p) => p.retry);
    for (const p of slow) p.status = "Retrying…";
    if (slow.length) {
      report(snapshot());
      await Promise.all(slow.map((p) => lookup(p, 16000)));
    }
  }
  return snapshot();
}
export async function subtitles(m, e) {
  const id = videoId(m, e);
  if (!id) return [];
  const data = await request(
    "https://opensubtitles-v3.strem.io/subtitles/" +
      m.type +
      "/" +
      id +
      ".json",
  );
  return data.subtitles || [];
}
