// On-device recommendations. The desktop app asks TMDB for "Because you watched";
// here the TV compares titles itself, so nothing about viewing leaves it.
import { read, save, library } from "./ui";
import { summary } from "./catalog";
const DAY = 864e5;
// id -> { media, watched: 0..1, vote: -1 | 0 | 1, time }
export const signals = read("taste", {});
let version = 0;
export const tasteVersion = () => version;
export const touch = () => version++;

function store(m, patch) {
  const { description, background, logo, poster, ...media } = summary(m);
  const old = signals[m.id];
  signals[m.id] = {
    watched: 0,
    vote: 0,
    ...old,
    // An older entry may hold richer metadata than a history item.
    media: media.genres?.length ? media : old?.media || media,
    ...patch,
    time: Date.now(),
  };
  const ids = Object.keys(signals);
  if (ids.length > 250)
    ids
      .sort((a, b) => signals[a].time - signals[b].time)
      .slice(0, ids.length - 250)
      .forEach((id) => delete signals[id]);
  save("taste", signals);
}
export function noteWatch(m, fraction) {
  const before = signals[m.id]?.watched || 0;
  store(m, { watched: Math.max(before, fraction) });
  // Refresh the rows when a title crosses a meaningful point, not every 5 s.
  if ([0.1, 0.5, 0.9].some((t) => before < t && fraction >= t)) version++;
}
export function vote(m, value) {
  store(m, { vote: value });
  version++;
}
export function setWatched(m, on) {
  store(m, { watched: on ? 1 : 0 });
  version++;
}
export const voteOf = (id) => signals[id]?.vote || 0;
export const isWatched = (id) => (signals[id]?.watched || 0) >= 0.9;
export function clearTaste() {
  for (const id in signals) delete signals[id];
  save("taste", signals);
  version++;
}

const year = (m) => parseInt(m.releaseInfo, 10) || 0;
export function features(m) {
  const f = [];
  for (const g of m.genres || []) f.push(["g:" + g, 1]);
  for (const d of m.director || []) f.push(["d:" + d, 1.1]);
  for (const c of m.cast || []) f.push(["c:" + c, 0.6]);
  const home = (m.country || "").split(",")[0].trim();
  if (home) f.push(["o:" + home, 0.35]);
  if (year(m)) f.push(["y:" + Math.floor(year(m) / 10), 0.3]);
  f.push(["t:" + m.type, 0.25]);
  return f;
}
function strength(s, id) {
  const age = (Date.now() - s.time) / DAY;
  if (s.vote < 0) return -3;
  let w = s.vote > 0 ? 4 : 0;
  if (s.watched >= 0.1) w += 0.6 + 2.4 * s.watched;
  if (library[id]) w += 1.5;
  // Recent viewing counts most: half the weight after 60 days.
  return w * Math.pow(0.5, age / (s.vote > 0 ? 180 : 60));
}

export function createEngine(pool) {
  const items = [...new Map(pool.map((m) => [m.id, m])).values()];
  const df = new Map();
  for (const m of items)
    for (const [k] of features(m)) df.set(k, (df.get(k) || 0) + 1);
  // A rare trait (a director) says more than a common one (Drama).
  const idf = (k) =>
    Math.min(2.6, Math.log(1 + items.length / (1 + (df.get(k) || 0))));
  const vectors = new Map();
  const vector = (m) => {
    if (vectors.has(m.id)) return vectors.get(m.id);
    const v = new Map(features(m).map(([k, w]) => [k, w * idf(k)]));
    const len = Math.hypot(...v.values()) || 1;
    for (const [k, w] of v) v.set(k, w / len);
    vectors.set(m.id, v);
    return v;
  };
  const dot = (a, b) => {
    let n = 0;
    for (const [k, w] of a) n += w * (b.get(k) || 0);
    return n;
  };

  const seeds = [];
  const all = { ...signals };
  for (const id in library)
    if (!all[id])
      all[id] = { media: library[id], watched: 0, vote: 0, time: Date.now() };
  const byId = new Map(items.map((m) => [m.id, m]));
  for (const id in all) {
    const s = all[id];
    const w = strength(s, id);
    if (w) seeds.push({ id, w, s, media: byId.get(id) || s.media });
  }
  const profile = new Map();
  for (const { media, w } of seeds)
    for (const [k, x] of vector(media))
      profile.set(k, (profile.get(k) || 0) + x * w);
  const length = Math.hypot(...profile.values()) || 1;
  for (const [k, x] of profile) profile.set(k, x / length);

  const liked = seeds.filter((s) => s.w > 0);
  // With little history lean on ratings and popularity, then hand over.
  const confidence = Math.min(1, liked.length / 5);
  const topPopularity = Math.max(1, ...items.map((m) => m.popularity || 0));
  const quality = (m) => {
    const r = parseFloat(m.imdbRating);
    return r ? Math.max(0, Math.min(1, (r - 5) / 4)) : 0.35;
  };
  const ageDays = (m) => (Date.now() - Date.parse(m.released)) / DAY;
  const fresh = (m) => {
    const d = ageDays(m);
    return d >= 0 ? Math.exp(-d / 365) : 0;
  };
  const taste = (m) => dot(vector(m), profile);
  const score = (m) =>
    2.2 * confidence * taste(m) +
    0.45 * quality(m) +
    0.3 * Math.sqrt((m.popularity || 0) / topPopularity) +
    0.2 * fresh(m);
  const seen = (m) =>
    voteOf(m.id) !== 0 ||
    (signals[m.id]?.watched || 0) >= 0.1 ||
    !!library[m.id];

  // Pick best-first while discouraging near-duplicates of what is already shown.
  function diverse(candidates, count, rank = score, penalty = 0.45) {
    const left = candidates
      .map((m) => ({ m, s: rank(m) }))
      .sort((a, b) => b.s - a.s)
      .slice(0, count * 6);
    const out = [];
    while (left.length && out.length < count) {
      let best = 0,
        top = -Infinity;
      left.forEach((x, i) => {
        const near = Math.max(
          0,
          ...out.slice(-6).map((o) => dot(vector(o), vector(x.m))),
        );
        const value = x.s - penalty * near;
        if (value > top) {
          top = value;
          best = i;
        }
      });
      out.push(left.splice(best, 1)[0].m);
    }
    return out;
  }
  const similar = (m, count = 20) => {
    const base = vector(m);
    // Era, country and type alone do not make two titles alike.
    const related = (v) =>
      [...v.keys()].some((k) => /^[gdc]:/.test(k) && base.has(k));
    return items
      .filter((x) => x.id !== m.id && voteOf(x.id) >= 0 && related(vector(x)))
      .map((x) => ({
        x,
        s:
          dot(base, vector(x)) +
          0.12 * quality(x) +
          (x.type === m.type ? 0.1 : 0),
      }))
      .sort((a, b) => b.s - a.s)
      .slice(0, count)
      .map(({ x }) => x);
  };
  return {
    personal: confidence > 0,
    score,
    similar,
    picks: (count = 24) =>
      diverse(
        items.filter((m) => !seen(m)),
        count,
      ),
    fresh: (count = 24) =>
      diverse(
        items.filter((m) => !seen(m) && ageDays(m) >= 0 && ageDays(m) < 270),
        count,
        (m) => score(m) + 0.5 * Math.exp(-ageDays(m) / 90),
      ),
    // Strong titles whose traits the viewer rarely picks.
    different: (count = 20) =>
      diverse(
        items.filter((m) => !seen(m) && parseFloat(m.imdbRating) >= 7.6),
        count,
        (m) => quality(m) + 0.3 * fresh(m) - 1.6 * taste(m),
      ),
    because: (rows = 2) => {
      const used = new Set();
      return liked
        .filter((s) => s.s.vote > 0 || s.s.watched >= 0.1)
        .sort((a, b) => b.s.time - a.s.time)
        .slice(0, 8)
        .map((s) => {
          const list = similar(s.media, 40)
            .filter((m) => !seen(m) && !used.has(m.id))
            .slice(0, 15);
          if (list.length >= 5 && used.size < rows * 15)
            list.forEach((m) => used.add(m.id));
          return { seed: s, list };
        })
        .filter((r) => r.list.length >= 5)
        .slice(0, rows);
    },
    order: (list) =>
      list
        .filter((m) => voteOf(m.id) >= 0)
        .map((m) => ({ m, s: score(m) - (isWatched(m.id) ? 2 : 0) }))
        .sort((a, b) => b.s - a.s)
        .map(({ m }) => m),
  };
}
