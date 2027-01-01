import "./loading-indicator";
import { scrubber } from "./scrub";
import {
  summary,
  sources,
  subtitles,
  request,
  webURL,
  videoId,
  manualLinks,
  identify,
} from "./catalog";
import { tier, badges } from "./formats";
import {
  manualProvider,
  delayFor,
  reservePlay,
  failedPlay,
  serverWait,
} from "./providers";
import { noteWatch } from "./taste";
import {
  language,
  languageName,
  releaseScore,
  isSDH,
  parseCues,
  cueRuns,
} from "./subtitles";
import { createPanel, option, stepper, glyph } from "./panel";
import {
  page,
  player,
  modal,
  div,
  node,
  row,
  btn,
  image,
  choice,
  dialog,
  dismiss,
  focus,
  toast,
  historyItems,
  save,
  settings,
  time,
  episodeName,
} from "./ui";
const canvas = node("canvas", "spinner");
const loader = window.createLoadingIndicator(canvas);
loader.setColors(["#ffffff", "#e4e4e7", "#a1a1aa"]);
let session, hlsLib;
export const playing = () => !!session;
function loadHls() {
  if (!hlsLib)
    hlsLib = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "hls.min.js";
      script.onload = () => resolve(window.Hls);
      script.onerror = reject;
      document.head.append(script);
    });
  return hlsLib;
}
function buffer(active) {
  canvas.hidden = !active;
  loader.setActive(active);
}
function remember(s, ended = false) {
  if (!s.video || s.movie.id === "direct") return;
  if (!ended && s.scrub?.moving) return;
  const { currentTime: position, duration } = s.video;
  const id = s.movie.id;
  const known = Number.isFinite(duration) && duration > 0;
  if (ended || (known && position > duration * 0.97)) {
    noteWatch(s.movie, 1);
    const next = nextEpisode(s);
    // Like the desktop app, a finished episode leaves "Next Up" in the row.
    if (next)
      historyItems[id] = {
        media: summary(s.movie),
        episode: next.id,
        label: "S" + next.season + " E" + next.episode,
        still: next.thumbnail,
        position: 0,
        duration: 0,
        updated: Date.now(),
      };
    else delete historyItems[id];
  } else if (position > 1 && known) {
    const e = s.episode;
    noteWatch(s.movie, position / duration);
    historyItems[id] = {
      media: summary(s.movie),
      episode: e?.id,
      label: e ? "S" + e.season + " E" + e.episode : "",
      still: e?.thumbnail,
      position,
      duration,
      updated: Date.now(),
    };
    const ordered = Object.keys(historyItems).sort(
      (a, b) => historyItems[b].updated - historyItems[a].updated,
    );
    ordered.slice(80).forEach((key) => delete historyItems[key]);
  } else return;
  save("progress", historyItems);
}
function nextEpisode(s) {
  if (!s.episode) return null;
  const list = s.movie.videos;
  const next = list[list.findIndex((v) => v.id === s.episode.id) + 1];
  const aired = !next?.released || Date.parse(next.released) <= Date.now();
  return next && aired && (next.season > 0 || s.episode.season === 0)
    ? next
    : null;
}
function unload(s) {
  s.scrub?.cancel();
  s.scrub = null;
  s.lastSeek = 0;
  clearInterval(s.timeout);
  clearInterval(s.drawing);
  s.panel = null;
  clearInterval(s.retryTimer);
  clearInterval(s.limitTimer);
  s.manualLookup?.abort();
  clearTimeout(s.hide);
  const v = s.video;
  s.video = null;
  s.hls?.destroy();
  s.hls = null;
  if (v) {
    v.pause();
    v.removeAttribute("src");
    v.load();
    v.remove();
  }
  buffer(false);
}
export function stop(ended = false) {
  const s = session;
  if (!s) return;
  s.lookup?.abort();
  session = null;
  remember(s, ended);
  unload(s);
  dismiss();
  player.onmousemove = null;
  player.classList.remove("controls");
  player.hidden = true;
  player.textContent = "";
  page.hidden = false;
  s.onExit(s.episode);
}
function again(s, e = s.episode) {
  s.lookup?.abort();
  session = null;
  remember(s);
  unload(s);
  dismiss();
  watch(s.movie, e, s.onExit, null, s.enterURL);
}
export async function watch(movie, episode, onExit, direct, enterURL) {
  const s = (session = {
    movie,
    episode,
    onExit,
    enterURL,
    links: [],
    index: -1,
  });
  s.errors = new Map();
  s.quickFailures = new Map();
  if (direct) {
    s.links = [
      {
        ...identify(direct),
        url: direct,
        label: "Direct video",
        info: new URL(direct, location.href).hostname || "Local video",
      },
    ];
    return start(s, 0);
  }
  const status = div("loadStatus", "Finding sources…");
  player.textContent = "";
  player.hidden = false;
  page.hidden = true;
  player.append(
    opening(
      s,
      status,
      btn("Cancel", () => stop(), "skipSource"),
    ),
  );
  focus(player.querySelector("button"));
  buffer(true);
  s.lookup = new AbortController();
  let launched = false;
  const report = (result) => {
    if (session !== s) return;
    const count = s.links.length;
    for (const item of result.items)
      if (!s.links.some((link) => link.url === item.url)) s.links.push(item);
    if (result.status.includes("Sign in again at pengu.uk") && !s.penguNotice) {
      s.penguNotice = true;
      toast("Reconnect PenguPlay in Settings → Stream sources.");
    }
    s.status = result.status;
    if (s.panel?.title === "Quality" && count !== s.links.length)
      s.panel.paint();
    if (!launched) status.textContent = result.status || "Finding sources…";
    // Start as soon as the first viable provider responds. Late answers
    // are appended without changing indices used by the current player.
    if (!launched && s.links.length && settings.auto) {
      launched = true;
      start(s, preferred(s));
    }
  };
  try {
    const result = await sources(
      movie,
      episode,
      settings,
      s.lookup.signal,
      report,
    );
    if (session !== s) return;
    report(result);
  } catch {
    if (session !== s) return;
    s.status = "Could not read the provider response.";
  }
  s.lookup = null;
  if (launched) {
    if (s.pendingFailure) {
      s.pendingFailure = false;
      const next = nextAuto(s);
      if (next >= 0) start(s, next);
      else selectSource(s, true);
    }
    return;
  }
  buffer(false);
  if (s.links.length) return selectSource(s);
  if (canSearch(s)) return selectSource(s);
  dialog(
    "No playable sources",
    [
      div(
        "sub",
        s.status ||
          "No source is connected. Add a stream add-on in Settings, or open a video URL.",
      ),
      s.status?.includes("HTTP 429")
        ? retryChoice(s)
        : choice("Try again", () => again(s)),
      choice("Open video URL", () => manual(s)),
      choice("Back to details", () => stop()),
    ],
    () => stop(),
  );
}
// Video elements hide the HTTP status on many TVs. If two links from the
// same source fail immediately, stop auto-trying that source.
// Keep manual selection available. The optional retry is local to this screen.
function nextAuto(s) {
  const usable = (link, i) =>
    !link.manual && !s.errors.has(i) && !(s.quickFailures.get(link.label) >= 2);
  const same = s.links.findIndex(
    (link, i) => usable(link, i) && link.height === settings.quality,
  );
  return same >= 0 ? same : s.links.findIndex(usable);
}
// The quality picked last time is used again when the source offers it.
const preferred = (s) =>
  Math.max(
    0,
    settings.quality
      ? s.links.findIndex((link) => link.height === settings.quality)
      : 0,
  );
function retryChoice(s) {
  return choice(
    "Retry in 1 minute",
    () => {
      const remaining = div("sourceStatus", "Waiting 60 seconds…");
      dialog(
        "Retry playback",
        [remaining, choice("Cancel", () => stop())],
        () => stop(),
      );
      const deadline = Date.now() + 60000;
      s.retryTimer = setInterval(() => {
        if (session !== s || !remaining.isConnected) {
          clearInterval(s.retryTimer);
          return;
        }
        const seconds = Math.ceil((deadline - Date.now()) / 1000);
        if (seconds > 0)
          remaining.textContent = "Waiting " + seconds + " seconds…";
        else if (document.hidden)
          remaining.textContent = "Return to the app to retry.";
        else again(s);
      }, 500);
    },
    "Wait for the provider and check for fresh links once.",
  );
}
function manual(s) {
  dismiss();
  s.enterURL(
    false,
    (url) => {
      if (session !== s) return;
      s.links.push({
        ...identify(url),
        url,
        label: "Direct video",
        info: new URL(url).hostname,
      });
      start(s, s.links.length - 1);
    },
    () => selectSource(s, !s.video),
  );
}
const canSearch = (s) =>
  s.movie.id !== "direct" &&
  !!manualProvider(settings) &&
  !!videoId(s.movie, s.episode);
function sourceRow(s, i) {
  const link = s.links[i];
  const el = choice(
    [link.label, link.desc].filter(Boolean).join(" · "),
    () => start(s, i),
    [s.errors.get(i), link.info].filter(Boolean).join(" — "),
    i === s.index,
  );
  const marks = badges(link, link.height);
  if (marks) {
    const button = el.querySelector("button");
    button.append(marks);
    button.setAttribute("aria-description", marks.getAttribute("aria-label"));
  }
  return el;
}
function otherSources(s) {
  dismiss();
  if (s.video) {
    if (!s.panel) show(s);
    else if (!s.panel.el.contains(document.activeElement)) s.panel.start();
    return;
  }
  selectSource(s);
}
// No polling or delayed network requests here. The countdown only redraws
// local text. Even when it expires, the viewer must choose to try again.
function waitForProvider(s, action, failed = false) {
  clearInterval(s.limitTimer);
  const limited = serverWait() > 0;
  const title = limited
    ? "111477 rate limited"
    : failed
      ? "111477 may be busy"
      : "Please wait for 111477";
  const status = div("sub");
  const other = () => otherSources(s);
  const retry = choice("Try again", () => {
    if (delayFor(action)) return;
    if (action === "lookup") return checkManual(s);
    selectSource(s);
  });
  retry.hidden = true;
  dialog(title, [status, choice("Other sources", other), retry], other);
  const tick = () => {
    if (session !== s || !status.isConnected) {
      clearInterval(s.limitTimer);
      return;
    }
    const seconds = delayFor(action);
    const countdown =
      Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
    status.textContent = seconds
      ? (limited
          ? "The provider asked us to wait. "
          : failed
            ? "111477 did not respond or the format is unsupported. "
            : "The app is spacing out requests. ") +
        "Try again in " +
        countdown +
        "."
      : "You can try 111477 again.";
    if (!seconds) {
      clearInterval(s.limitTimer);
      retry.hidden = false;
    }
  };
  tick();
  if (status.isConnected && delayFor(action))
    s.limitTimer = setInterval(tick, 500);
}
async function checkManual(s) {
  if (s.manualLookup) return;
  const controller = (s.manualLookup = new AbortController());
  const cancel = () => {
    controller.abort();
    otherSources(s);
  };
  dialog(
    "111477",
    [div("sub", "Checking for streams…"), choice("Cancel", cancel)],
    cancel,
  );
  try {
    const links = await manualLinks(
      s.movie,
      s.episode,
      settings,
      controller.signal,
    );
    if (session !== s || controller.signal.aborted) return;
    const rows = [],
      indices = new Set();
    for (const link of links) {
      let i = s.links.findIndex((l) => l.url === link.url);
      if (i < 0) {
        i = s.links.length;
        s.links.push({ ...link });
      }
      if (!indices.has(i)) {
        rows.push(sourceRow(s, i));
        indices.add(i);
      }
    }
    if (s.panel?.title === "Quality") s.panel.paint();
    const other = () => otherSources(s);
    dialog(
      "111477",
      [
        ...(rows.length
          ? rows
          : [div("sub", "No direct links for this title.")]),
        choice("Other sources", other),
      ],
      other,
    );
  } catch (err) {
    if (session !== s || controller.signal.aborted) return;
    if (delayFor("lookup"))
      return waitForProvider(
        s,
        "lookup",
        !serverWait() && !err.message.startsWith("Wait "),
      );
    const other = () => otherSources(s);
    dialog(
      "111477 unavailable",
      [
        div("sub", "The provider could not return links."),
        choice("Other sources", other),
      ],
      other,
    );
  } finally {
    if (s.manualLookup === controller) s.manualLookup = null;
  }
}
function selectSource(s, error = false) {
  if (s.video) show(s);
  const items = s.links.map((_, i) => sourceRow(s, i));
  if (canSearch(s))
    items.unshift(
      choice(
        "Check 111477",
        () => checkManual(s),
        "Proxy links · Reuses recent results",
      ),
    );
  if (!s.links.length && s.status) items.unshift(div("sub", s.status));
  if (error && s.enterURL && s.quickFailures.size)
    items.unshift(retryChoice(s));
  if (error)
    items.unshift(
      div(
        "sub",
        (s.errors.get(s.index) || "Playback stopped.") + " " + (s.status || ""),
      ),
    );
  if (s.enterURL)
    items.push(
      choice("Look for sources again", () => again(s)),
      choice("Open video URL", () => manual(s)),
    );
  items.push(choice("Close player", () => stop()));
  dialog(error ? "Playback failed" : "Sources", items, () => {
    if (!s.video || error) stop();
    else show(s);
  });
}
function show(s) {
  if (!s.overlay || !s.video || s.panel) return;
  player.classList.add("controls");
  s.overlay.classList.remove("fade");
  clearTimeout(s.hide);
  if (!s.video.paused)
    s.hide = setTimeout(() => {
      if (modal.hidden && !s.panel && !s.loading && !s.video?.paused)
        conceal(s);
    }, 4200);
}
function conceal(s) {
  s.overlay.classList.add("fade");
  player.classList.remove("controls");
}
function toggle(s) {
  const v = s.video;
  if (!v) return;
  if (v.paused) s.resume();
  else {
    s.paused = true;
    v.pause();
  }
  show(s);
}
function jumpTo(s, target, key) {
  const v = s.video;
  if (
    !Number.isFinite(v?.duration) ||
    v.duration <= 0 ||
    !Number.isFinite(target)
  ) {
    toast("Waiting for the video duration. Try again shortly.");
    return;
  }
  const at = Math.max(0, Math.min(v.duration - 0.5, target));
  if (s.scrub) s.scrub.preview(at, key);
  else {
    v.currentTime = at;
    s.paint();
  }
  show(s);
}
// Only accelerate a continuous hold, not individual taps.
function seek(s, direction, key, repeat) {
  const now = Date.now();
  s.run =
    repeat && direction === s.lastDirection && now - (s.lastSeek || 0) < 550
      ? s.run + 1
      : 0;
  s.lastDirection = direction;
  s.lastSeek = now;
  const step =
    Math.abs(direction) > 1 ? 1 : s.run > 24 ? 60 : s.run > 8 ? 30 : 10;
  jumpTo(s, (s.scrub?.target ?? s.video.currentTime) + direction * step, key);
}
document.addEventListener("keyup", (e) => session?.scrub?.release(e.keyCode));
export function playerBack() {
  if (!session?.panel) return false;
  closePanel(session);
  return true;
}
export function playerKey(k, repeat = false, fromRemote = true) {
  const s = session;
  if (!s) return false;
  const v = s.video;
  if (!v) return false;
  const hidden = s.overlay.classList.contains("fade");
  show(s);
  if (k === 413) {
    stop();
    return true;
  }
  if ([415, 19, 179, 10252].includes(k)) {
    if (k === 415 ? v.paused : k === 19 ? !v.paused : true) toggle(s);
    return true;
  }
  if (k === 412 || k === 417) {
    seek(s, k === 412 ? -30 : 30, k, repeat);
    return true;
  }
  if (s.panel) {
    if (k < 37 || k > 40) return false;
    s.panel.key(k);
    return true;
  }
  if (s.loading && !s.started) return false;
  const card = document.activeElement === s.card;
  if (
    (k === 37 || k === 39) &&
    ((hidden && !card) || document.activeElement === s.slider)
  ) {
    focus(s.slider);
    seek(s, k === 37 ? -1 : 1, fromRemote ? k : undefined, repeat);
    return true;
  }
  if (hidden && [13, 38, 40].includes(k)) {
    if (k === 13 && card) return false;
    focus(s.play);
    if (k === 13) toggle(s);
    return true;
  }
  return false;
}

// ---- panels ---------------------------------------------------------------
function openPanel(s, title, build) {
  s.panel?.el.remove();
  s.opener = document.activeElement;
  clearTimeout(s.hide);
  conceal(s);
  s.panel = createPanel(title, build);
  player.append(s.panel.el);
  s.panel.start();
}
function closePanel(s) {
  if (!s.panel) return;
  s.panel.el.remove();
  s.panel = null;
  s.labels?.();
  show(s);
  focus(s.opener?.isConnected ? s.opener : s.play);
}

// ---- quality --------------------------------------------------------------
const tierName = (h) => (h === 2160 ? "4K" : h ? h + "p" : "Other");
const tierNote = {
  2160: "Ultra HD",
  1440: "Quad HD",
  1080: "Full HD",
  720: "HD",
};
const playingTier = (s) =>
  s.video ? tier(s.video.videoWidth, s.video.videoHeight) : 0;
const linkTier = (s, i) =>
  s.links[i].height || (i === s.index ? playingTier(s) : 0);
// One level per resolution: the one with the best bitrate.
function levels(s) {
  const best = new Map();
  (s.hls?.levels || []).forEach((l, index) => {
    const h = tier(l.width, l.height);
    if (h && !(best.get(h)?.bitrate >= l.bitrate))
      best.set(h, { index, bitrate: l.bitrate });
  });
  return best.size > 1 ? best : new Map();
}
// The level chosen by hand; the picture itself follows a few seconds later.
function pickedLevel(s) {
  if (!s.hls || s.hls.autoLevelEnabled) return 0;
  const l = s.hls.levels[s.hls.manualLevel];
  return l ? tier(l.width, l.height) : 0;
}
function setQuality(h) {
  settings.quality = h;
  save("options", settings);
}
function linkBadges(s, i, shown, inStream) {
  const link = s.links[i];
  if (i !== s.index || !s.hls) return badges(link, linkTier(s, i));
  const idx = inStream.get(shown)?.index ?? s.hls.currentLevel;
  const level = s.hls.levels[idx];
  const audio = s.hls.audioTracks?.[s.hls.audioTrack];
  return badges(
    link,
    inStream.has(shown) ? shown : linkTier(s, i),
    level,
    idx === s.hls.currentLevel ? audio : null,
  );
}
function qualityPanel(s) {
  let shown;
  const useLink = (i) => {
    if (linkTier(s, i)) setQuality(linkTier(s, i));
    if (i === s.index) return s.panel.paint();
    toast("Switching source…");
    start(s, i);
  };
  const build = () => {
    const inStream = levels(s);
    const auto = inStream.size ? s.hls.autoLevelEnabled : !settings.quality;
    const current = playingTier(s);
    const chosen = inStream.size
      ? pickedLevel(s) || current
      : linkTier(s, s.index);
    const tiers = [
      ...new Set([
        ...inStream.keys(),
        ...s.links.map((_, i) => linkTier(s, i)),
      ]),
    ].sort((a, b) => b - a);
    if (shown === undefined) shown = auto ? "auto" : chosen;
    const browse = (h) => () => {
      if (shown === h) return;
      shown = h;
      s.panel?.paint(1);
    };
    const items = [];
    if (inStream.size || tiers.length > 1)
      items.push(
        option({
          key: "q-auto",
          title: "Auto",
          sub: inStream.size
            ? auto && current
              ? "Now " + tierName(current)
              : "Adjusts to your connection"
            : "Your source's first choice",
          on: auto,
          onFocus: browse("auto"),
          pick: () => {
            setQuality(0);
            if (inStream.size) s.hls.nextLevel = -1;
            else {
              const first = s.links.findIndex(
                (link, i) => !link.manual && !s.errors.has(i),
              );
              if (first >= 0 && first !== s.index) return useAuto(first);
            }
            s.panel.paint();
          },
        }),
      );
    const useAuto = (i) => {
      toast("Switching source…");
      start(s, i);
    };
    for (const h of tiers) {
      const level = inStream.get(h);
      const list = s.links.map((_, i) => i).filter((i) => linkTier(s, i) === h);
      const best =
        list.find((i) => !s.errors.has(i) && !s.links[i].manual) ??
        list.find((i) => !s.errors.has(i)) ??
        list[0];
      const size = level ? (level.bitrate / 1e6).toFixed(1) + " Mbps" : "";
      items.push(
        option({
          key: "q" + h,
          title: tierName(h),
          sub: [
            tierNote[h],
            size,
            !level && list.length > 1 ? list.length + " sources" : "",
            !level && list.length === 1 && s.links[best].specs,
          ]
            .filter(Boolean)
            .join(" · "),
          on: !auto && chosen === h,
          onFocus: browse(h),
          pick: () => {
            if (!level) {
              if (h) setQuality(h);
              return useLink(chosen === h ? s.index : best);
            }
            setQuality(h);
            // nextLevel waits for buffered video to run out and can miss a second
            // change; currentLevel refetches from here at once.
            if (current === h) s.hls.loadLevel = level.index;
            else s.hls.currentLevel = level.index;
            toast("Quality set to " + tierName(h));
            s.panel.paint();
          },
        }),
      );
    }
    const sources = s.links
      .map((link, i) => ({ link, i }))
      .filter(
        ({ i }) =>
          shown === "auto" ||
          linkTier(s, i) === shown ||
          (inStream.has(shown) && i === s.index),
      )
      .map(({ link, i }) =>
        option({
          key: "s" + i,
          marks: linkBadges(s, i, shown, inStream),
          title:
            [
              tierName(
                i === s.index && inStream.has(shown) ? shown : linkTier(s, i),
              ),
              link.specs,
            ]
              .filter((t) => t && t !== "Other")
              .join(" · ") || link.label,
          sub: [s.errors.get(i), link.label, link.info]
            .filter(Boolean)
            .join(" · "),
          on: i === s.index,
          pick: () => useLink(i),
        }),
      );
    if (canSearch(s))
      sources.unshift(
        option({
          key: "manual-111477",
          title: "Check 111477",
          sub: "Proxy links · Reuses recent results",
          pick: () => checkManual(s),
        }),
      );
    if (s.enterURL)
      sources.push(
        option({
          key: "again",
          title: "Look for sources again",
          pick: () => again(s),
        }),
        option({
          key: "url",
          title: "Open video URL",
          pick: () => {
            closePanel(s);
            manual(s);
          },
        }),
      );
    return [
      { title: "Resolution", items, cls: "narrow" },
      { title: "Sources", items: sources, cls: "broad" },
    ];
  };
  openPanel(s, "Quality", build);
}

// ---- subtitles ------------------------------------------------------------
const looks = {
  size: ["Small", "Medium", "Large", "Extra large"],
  color: ["White", "Yellow"],
  background: ["None", "Shaded", "Solid"],
};
const look = () => ({ size: 1, color: 0, background: 0, ...settings.subStyle });
function subtitleOptions(s) {
  const v = s.video,
    link = s.links[s.index];
  const list = [];
  const builtIn = (key, lang, name, load) =>
    list.push({
      key,
      lang: language(lang || name),
      name,
      note: "Built in",
      load,
    });
  if (s.hls)
    s.hls.subtitleTracks.forEach((t, i) =>
      builtIn("hls" + i, t.lang, t.name || "Track " + (i + 1), () => {
        s.hls.subtitleTrack = i;
        return () =>
          [].concat(
            ...Array.from(v.textTracks)
              .filter((track) => track.mode === "hidden")
              .map((track) => Array.from(track.cues || [])),
          );
      }),
    );
  else
    Array.from(v.textTracks)
      .filter((t) => ["subtitles", "captions"].includes(t.kind))
      .forEach((t, i) =>
        builtIn("track" + i, t.language, t.label || "Track " + (i + 1), () => {
          t.mode = "hidden";
          return () => Array.from(t.cues || []);
        }),
      );
  const file = (key, t, note) => ({
    key,
    lang: language(t.lang || t.label),
    note,
    file: true,
    name: String(
      t.subtitleFileName ||
        t.movieReleaseName ||
        t.title ||
        t.label ||
        languageName(language(t.lang)),
    ).replace(/\.(?:srt|vtt|ass|ssa|sub)$/i, ""),
    load: async () => {
      const cues = parseCues(await request(t.url, "text"));
      if (!cues.length) throw Error("Empty subtitle");
      return () => cues;
    },
  });
  for (const t of link.subs || [])
    if (webURL(t.url)) list.push(file("own" + t.url, t, "From your source"));
  if (Array.isArray(s.remote))
    s.remote
      .filter((t) => webURL(t.url))
      .map((t) => ({ t, score: releaseScore(link, t) }))
      .sort((a, b) => b.score - a.score)
      .forEach(({ t, score }) =>
        list.push({ ...file("os" + t.url, t, "OpenSubtitles"), score }),
      );
  return list;
}
async function findSubtitles(s) {
  if (s.remote || s.movie.id === "direct") return;
  s.remote = "loading";
  s.remote = await subtitles(s.movie, s.episode).catch(() => "failed");
  if (session === s) s.panel?.paint();
}
// Tries the best options in turn, because single files are often missing.
async function useSubtitles(s, options, remembered = true) {
  const turn = (s.turn = (s.turn || 0) + 1);
  const quiet = !remembered;
  for (const o of options.slice(0, 3)) {
    s.pending = o.key;
    s.panel?.paint();
    try {
      const cues = await o.load();
      if (session !== s || s.turn !== turn) return;
      s.pending = null;
      s.sub = { key: o.key, lang: o.lang, file: o.file, cues };
      if (remembered) {
        settings.subLang = o.lang;
        save("options", settings);
      }
      s.labels?.();
      s.panel?.paint();
      return;
    } catch {
      if (session !== s || s.turn !== turn) return;
    }
  }
  s.pending = null;
  s.panel?.paint();
  if (!quiet) toast("Could not load these subtitles. Try another one.");
}
function noSubtitles(s) {
  s.turn = (s.turn || 0) + 1;
  s.pending = null;
  s.sub = null;
  settings.subLang = "";
  save("options", settings);
  s.labels?.();
  s.panel?.paint();
}
// Turn on the language used last time, as the desktop app does.
async function restoreSubtitles(s) {
  if (!settings.subLang || s.sub) return;
  const matching = () =>
    subtitleOptions(s).filter((o) => o.lang === settings.subLang);
  if (!matching().length) await findSubtitles(s);
  if (session === s && s.video && !s.sub && !s.pending)
    useSubtitles(s, matching(), false);
}
function subtitlePanel(s) {
  const home = language(navigator.language);
  let shown = s.sub?.lang || settings.subLang || "off";
  const build = () => {
    const all = subtitleOptions(s);
    const byLang = new Map();
    for (const o of all) {
      if (!byLang.has(o.lang)) byLang.set(o.lang, []);
      byLang.get(o.lang).push(o);
    }
    const first = [s.sub?.lang, settings.subLang, home, "eng"];
    const order = (l) =>
      (first.indexOf(l) + first.length + 1) % (first.length + 1);
    const codes = [...byLang.keys()].sort(
      (a, b) =>
        order(a) - order(b) || languageName(a).localeCompare(languageName(b)),
    );
    const browse = (l) => () => {
      if (shown === l) return;
      shown = l;
      s.panel?.paint(1);
    };
    const languages = [
      option({
        key: "off",
        title: "Off",
        on: !s.sub && !s.pending,
        onFocus: browse("off"),
        pick: () => noSubtitles(s),
      }),
      ...codes.map((l) => {
        const list = byLang.get(l);
        return option({
          key: "l-" + l,
          title: languageName(l),
          sub: list.length > 1 ? list.length + " versions" : list[0].note,
          on: s.sub?.lang === l,
          busy: list.some((o) => o.key === s.pending),
          onFocus: browse(l),
          pick: () => s.sub?.lang !== l && useSubtitles(s, list),
        });
      }),
    ];
    if (s.remote === "loading")
      languages.push(div("panelNote", "Finding more languages…"));
    if (s.remote === "failed")
      languages.push(
        option({
          key: "retry",
          title: "Search again",
          sub: "OpenSubtitles did not respond",
          pick: () => {
            s.remote = null;
            findSubtitles(s);
            s.panel.paint();
          },
        }),
      );
    if (!codes.length && s.remote !== "loading" && s.remote !== "failed")
      languages.push(div("panelNote", "No subtitles found for this video."));
    const cols = [{ title: "Languages", items: languages, cls: "narrow" }];
    const versions = (byLang.get(shown) || []).slice(0, 20);
    if (versions.length)
      cols.push({
        title: "Versions",
        cls: "broad",
        items: versions.map((o, i) =>
          option({
            key: o.key,
            title: o.name,
            tag:
              versions.length > 1 && i === 0
                ? "Best match"
                : isSDH(o.name)
                  ? "SDH"
                  : "",
            sub: o.note,
            on: s.sub?.key === o.key,
            busy: s.pending === o.key,
            pick: () => useSubtitles(s, [o]),
          }),
        ),
      });
    if (s.sub) {
      const style = look();
      const cycle = (name) => (d) => {
        const n = looks[name].length;
        settings.subStyle = { ...style, [name]: (style[name] + d + n) % n };
        save("options", settings);
        dress(s);
        s.panel.paint();
      };
      cols.push({
        title: "Style",
        cls: "style",
        items: [
          stepper("delay", "Timing", delayText(s.delay), (d) => {
            s.delay = Math.round(((s.delay || 0) + d * 0.25) * 100) / 100;
            s.panel.paint();
          }),
          stepper("size", "Size", looks.size[style.size], cycle("size")),
          stepper("color", "Color", looks.color[style.color], cycle("color")),
          stepper(
            "background",
            "Background",
            looks.background[style.background],
            cycle("background"),
          ),
          div(
            "panelNote",
            "Text too early? Press + on Timing. Too late? Press −.",
          ),
        ],
      });
    }
    return cols;
  };
  openPanel(s, "Subtitles", build);
  findSubtitles(s);
  s.panel.paint();
}
const delayText = (d) =>
  d ? (d > 0 ? "+" : "−") + Math.abs(d).toFixed(2) + " s" : "In sync";
function dress(s) {
  const l = look();
  s.captions.className =
    "captions size" + l.size + " color" + l.color + " back" + l.background;
}
function drawSubtitles(s) {
  const at = s.video.currentTime - (s.delay || 0);
  const lines = s.sub
    ? s.sub.cues().filter((c) => c.startTime <= at && c.endTime > at)
    : [];
  const text = lines.map((c) => c.text).join("\n");
  if (text === s.drawn) return;
  s.drawn = text;
  s.captions.textContent = "";
  if (!text) return;
  const box = node("span");
  for (const r of cueRuns(text))
    box.append(node(r.italic ? "i" : "span", "", r.text));
  s.captions.append(box);
}

// ---- audio, speed, episodes -------------------------------------------------
function audioTracks(s) {
  if (s.hls)
    return s.hls.audioTracks.map((t, i) => ({
      name: t.name,
      lang: t.lang,
      on: s.hls.audioTrack === i,
      use: () => (s.hls.audioTrack = i),
    }));
  const list = Array.from(s.video.audioTracks || []);
  return list.map((t, i) => ({
    name: t.label,
    lang: t.language,
    on: t.enabled,
    use: () => list.forEach((x, j) => (x.enabled = i === j)),
  }));
}
function audioPanel(s) {
  openPanel(s, "Audio", () => [
    {
      cls: "broad",
      items: audioTracks(s).map((t, i) => {
        const lang = t.lang && languageName(language(t.lang));
        return option({
          key: "a" + i,
          title: lang || t.name || "Track " + (i + 1),
          sub: lang && t.name !== lang ? t.name : "",
          on: t.on,
          pick: () => {
            t.use();
            s.panel.paint();
          },
        });
      }),
    },
  ]);
}
function speedPanel(s) {
  openPanel(s, "Playback speed", () => [
    {
      cls: "narrow",
      items: [0.5, 0.75, 1, 1.25, 1.5, 2].map((n) =>
        option({
          key: "x" + n,
          title: n === 1 ? "Normal" : n + "×",
          on: s.video.playbackRate === n,
          pick: () => {
            s.speed = s.video.playbackRate = n;
            s.panel.paint();
          },
        }),
      ),
    },
  ]);
}
function episodePanel(s) {
  const list = s.movie.videos;
  const seasons = [...new Set(list.map((e) => e.season))].sort(
    (a, b) => (a || 999) - (b || 999),
  );
  let shown = s.episode.season;
  openPanel(s, "Episodes", () => [
    {
      title: "Seasons",
      cls: "narrow",
      items: seasons.map((n) =>
        option({
          key: "n" + n,
          title: n ? "Season " + n : "Specials",
          on: n === s.episode.season,
          onFocus: () => {
            if (shown === n) return;
            shown = n;
            s.panel?.paint(1);
          },
          pick: () => s.panel.key(39),
        }),
      ),
    },
    {
      title: "Episodes",
      cls: "broad",
      items: list
        .filter((e) => e.season === shown)
        .map((e) =>
          option({
            key: "e" + e.id,
            title:
              e.episode + ". " + (e.title || e.name || "Episode " + e.episode),
            sub: e.id === s.episode.id ? "Now playing" : "",
            on: e.id === s.episode.id,
            pick: () => (e.id === s.episode.id ? closePanel(s) : again(s, e)),
          }),
        ),
    },
  ]);
}

// Opening screen: artwork, title logo and spinner (opening-overlay).
function opening(s, status, action) {
  const m = s.movie;
  const logo = m.logo ? image(m.logo, "openingLogo") : null;
  const name = node("h1", "openingTitle", m.name);
  if (logo) {
    name.hidden = true;
    logo.onerror = () => {
      logo.hidden = true;
      name.hidden = false;
    };
  }
  return div(
    "opening",
    m.background ? image(m.background, "openingArt") : null,
    div("openingScrim"),
    div(
      "openingContent",
      logo,
      name,
      s.episode ? div("openingEpisode", episodeName(s.episode)) : null,
      canvas,
      status,
      row(action),
    ),
  );
}
function control(label, action, glyphName, value) {
  const b = btn(
    label,
    action,
    value === undefined ? "control bare" : "control",
    glyph(glyphName),
  );
  // A pointer click does not focus, and panels return to what opened them.
  b.onclick = () => {
    focus(b);
    action();
  };
  if (value !== undefined) {
    b.append(
      node("span", "", label),
      (b.value2 = node("span", "value", value)),
    );
  }
  return b;
}
async function start(s, index) {
  if (session !== s) return;
  if (s.links[index].manual) {
    if (s.video && index === s.index) {
      dismiss();
      closePanel(s);
      return;
    }
    if (reservePlay()) return waitForProvider(s, "play");
  }
  dismiss();
  remember(s);
  unload(s);
  s.pendingFailure = false;
  s.paused = false;
  s.started = false;
  s.index = index;
  // A loaded subtitle file still fits when only the source changes.
  if (!s.sub?.file) s.sub = null;
  s.pending = null;
  s.turn = (s.turn || 0) + 1;
  s.drawn = "";
  const link = s.links[index];
  player.textContent = "";
  player.hidden = false;
  page.hidden = true;
  const v = (s.video = node("video"));
  v.playsInline = true;
  v.preload = "auto";
  const play = (s.play = control("Play", () => toggle(s), "play"));
  const fill = div("fill"),
    loaded = div("loaded"),
    clock = div("time", "00:00"),
    ends = div("time ends");
  const slider = (s.slider = btn(
    "Seek",
    (e) => {
      const rect = slider.getBoundingClientRect();
      if (e.detail)
        jumpTo(s, (v.duration * (e.clientX - rect.left)) / rect.width);
      else toggle(s);
    },
    "seek",
    div("bar", loaded, fill),
    div("knob"),
  ));
  const next = nextEpisode(s);
  const quality = control("Quality", () => qualityPanel(s), "source", "");
  const subs = control("Subtitles", () => subtitlePanel(s), "subs", "");
  const audio = control("Audio", () => audioPanel(s), "audio", "");
  const speed = control("Speed", () => speedPanel(s), "speed", "");
  s.labels = () => {
    const now = pickedLevel(s) || playingTier(s) || link.height;
    const auto = levels(s).size > 1 && s.hls.autoLevelEnabled;
    quality.value2.textContent =
      [auto ? "Auto" : "", now ? tierName(now) : ""]
        .filter(Boolean)
        .join(" ") || "Original";
    subs.value2.textContent = s.sub ? languageName(s.sub.lang) : "Off";
    const tracks = audioTracks(s),
      on = tracks.find((t) => t.on);
    audio.hidden = tracks.length < 2;
    audio.value2.textContent = on
      ? on.lang
        ? languageName(language(on.lang))
        : on.name || ""
      : "";
    speed.value2.textContent = v.playbackRate + "×";
  };
  const controls = row(
    div(
      "cluster",
      play,
      control("Back 10 seconds", () => seek(s, -1), "replay10"),
      control("Forward 10 seconds", () => seek(s, 1), "forward10"),
      next ? control("Next episode", () => again(s, next), "skip-next") : null,
    ),
    clock,
    div("spacer"),
    div(
      "cluster",
      s.episode && s.movie.videos?.length > 1
        ? control("Episodes", () => episodePanel(s), "episodes", "")
        : null,
      quality,
      subs,
      audio,
      speed,
    ),
  );
  const overlay = (s.overlay = div(
    "overlay",
    row(
      div("spacer"),
      btn("Close player", () => stop(), "round", glyph("close")),
    ),
    div("spacer"),
    div(
      "playingTitle",
      node("h2", "", s.movie.name),
      s.episode ? div("playingEpisode", episodeName(s.episode)) : null,
    ),
    row(slider),
    controls,
    ends,
  ));
  s.captions = div("captions");
  dress(s);
  const cardStatus = div("cardStatus");
  const card = (s.card = next
    ? btn(
        "Play next episode",
        () => again(s, next),
        "nextCard",
        next.thumbnail ? image(next.thumbnail) : null,
        div(
          "",
          div("cardStatus", "Next episode"),
          div("cardTitle", episodeName(next)),
          cardStatus,
        ),
      )
    : null);
  const cardRow = card ? row(card) : null;
  if (cardRow) {
    cardRow.classList.add("nextRow");
    cardRow.hidden = true;
  }
  const info = div("loadStatus");
  const skip = btn("Next source", () => s.skip(), "skipSource");
  const loading = opening(s, info, skip);
  player.append(v, s.captions, overlay);
  if (cardRow) player.append(cardRow);
  player.append(loading);
  s.labels();
  focus(skip);
  buffer(true);
  player.onmousemove = () => show(s);
  overlay.onfocusin = () => show(s);
  v.onclick = () => (s.panel ? closePanel(s) : toggle(s));
  const active = () => session === s && s.video === v;
  const setLoading = (on) => {
    s.loading = on;
    if (!on && document.activeElement === skip) focus(play);
    loading.hidden = !on;
    buffer(on);
  };
  const upcoming = () => {
    const kept = s.errors.has(index);
    if (!kept) s.errors.set(index, "Skipped");
    const i = nextAuto(s);
    if (!kept) s.errors.delete(index);
    return i;
  };
  const advance = () => {
    if (!active()) return;
    const i = upcoming();
    if (i < 0) return selectSource(s);
    s.errors.set(index, "Skipped");
    start(s, i);
  };
  s.skip = advance;
  // hls.js gives quality and track choice; the TV's own player is the backup.
  const nativeHLS = () => {
    if (
      !s.hls ||
      link.native ||
      !v.canPlayType("application/vnd.apple.mpegurl")
    )
      return false;
    link.native = true;
    start(s, index);
    return true;
  };
  const fail = (reason, status) => {
    if (!active() || (!link.manual && nativeHLS())) return;
    if (link.manual) {
      // Some engines expose an HTTP responseStatus, others return 0.
      // Never send a second request to probe a stream after it fails.
      const entries = performance.getEntriesByName?.(link.url) || [];
      const limited =
        status === 429 || entries[entries.length - 1]?.responseStatus === 429;
      failedPlay(limited);
      s.errors.set(index, limited ? "Rate limited" : reason);
      remember(s);
      unload(s);
      loading.hidden = true;
      return waitForProvider(s, "play", true);
    }
    s.errors.set(index, reason);
    const other = nextAuto(s);
    if (settings.auto && other >= 0 && modal.hidden) {
      toast(reason + " Trying another source…");
      start(s, other);
      return;
    }
    remember(s);
    unload(s);
    if (s.lookup && settings.auto && modal.hidden) {
      s.pendingFailure = true;
      info.textContent = "Waiting for other sources…";
      loading.hidden = false;
      skip.hidden = true;
      buffer(true);
    } else selectSource(s, true);
  };
  const failMedia = () => {
    if (!active()) return;
    if (!firstFrame && Date.now() - stuckSince < 12000 && s.links.length > 2) {
      const failed = s.quickFailures.get(link.label) || 0;
      s.quickFailures.set(link.label, failed + 1);
      if (failed >= 1)
        return fail(
          "Two links failed quickly. " +
            link.label +
            " may be busy or limiting requests.",
        );
    }
    fail(
      [
        null,
        "Playback interrupted.",
        "The stream connection failed.",
        "Video decoding failed.",
        "The TV could not open this stream or format.",
      ][v.error?.code] || "Could not open the video.",
    );
  };
  // Only actual playback progress resets the stall timer. Repeated waiting
  // events and an early 'playing' event cannot keep a dead source alive.
  let lastTime = 0,
    stuckSince = Date.now(),
    firstFrame = false,
    received = false;
  const resetClock = () => {
    stuckSince = Date.now();
    lastTime = v.currentTime;
  };
  if (link.manual) {
    s.scrub = scrubber(v, {
      resetClock,
      paint: () => s.paint(),
      warn: toast,
      canCorrect: () =>
        !serverWait() &&
        !s.panel &&
        modal.hidden &&
        !v.ended &&
        (performance.getEntriesByName?.(link.url) || []).every(
          (entry) => entry.responseStatus !== 429,
        ),
    });
  }
  const tick = () => {
    if (!active()) return;
    s.scrub?.check();
    if (document.hidden || s.paused) {
      resetClock();
      return;
    }
    const elapsed = (Date.now() - stuckSince) / 1000;
    const picture = v.videoWidth > 0 && v.readyState >= 2;
    if (picture && !v.seeking && !v.paused && v.currentTime > lastTime + 0.02) {
      if (!firstFrame || s.loading) {
        setLoading(false);
        show(s);
      }
      if (!firstFrame) {
        s.quickFailures.delete(link.label);
        s.started = true;
        loading.classList.add("buffering");
        s.labels();
        restoreSubtitles(s);
      }
      firstFrame = true;
      resetClock();
      return;
    }
    if (!firstFrame || elapsed > 2) {
      if (!s.loading) setLoading(true);
      const phase = s.scrub?.moving
        ? "Seeking to " + time(s.scrub.target) + "…"
        : firstFrame
          ? "Buffering…"
          : v.readyState > 0
            ? "Starting video…"
            : received
              ? "Reading video…"
              : "Connecting…";
      info.textContent =
        phase + (link.desc && !firstFrame ? "   " + link.desc : "");
      // Offer a way out only once the wait is noticeable.
      skip.parentNode.classList.toggle("waiting", elapsed < 5);
      skip.textContent = upcoming() >= 0 ? "Try another source" : "Sources";
      skip.setAttribute("aria-label", skip.textContent);
    }
    // Slow range servers often need separate header, index and media reads.
    const slowStart = received || v.readyState > 0 || link.manual;
    const limit = s.scrub?.moving ? 65 : firstFrame ? 20 : slowStart ? 65 : 26;
    if (elapsed >= limit)
      fail(
        firstFrame
          ? "Playback stalled."
          : v.currentTime > 1 && !picture
            ? "No video track was decoded."
            : "Video startup timed out.",
      );
  };
  s.timeout = setInterval(tick, 500);
  s.loading = true;
  tick();
  v.onprogress = () => {
    received = true;
  };
  v.onerror = failMedia;
  v.onwaiting = () => {
    if (active() && !s.paused) setLoading(true);
  };
  v.onplaying = () => {
    if (active()) show(s);
  };
  v.onpause = () => {
    if (!active()) return;
    if (s.paused || document.hidden) {
      setLoading(false);
      remember(s);
    }
    show(s);
    play.textContent = "";
    play.append(glyph("play"));
    play.setAttribute("aria-label", "Play");
  };
  v.onplay = () => {
    if (!active()) return;
    s.paused = false;
    play.textContent = "";
    play.append(glyph("pause"));
    play.setAttribute("aria-label", "Pause");
    show(s);
  };
  v.onended = () => {
    if (!active()) return;
    if (next && settings.auto) {
      toast("Next up · " + episodeName(next));
      again(s, next);
    } else stop(true);
  };
  let initialMetadata = true;
  v.onloadedmetadata = () => {
    if (!active()) return;
    if (s.speed) v.playbackRate = s.speed;
    s.labels();
    // A range reopen can emit loadedmetadata again. Never restore the old
    // resume bookmark over a seek in progress.
    if (!initialMetadata) return;
    initialMetadata = false;
    const p = historyItems[s.movie.id];
    if (p && p.episode === s.episode?.id && p.position < v.duration - 1)
      v.currentTime = p.position;
  };
  let updated = 0;
  s.paint = () => {
    const duration = v.duration;
    const at = s.scrub?.target ?? v.currentTime;
    clock.textContent = time(at);
    if (!Number.isFinite(duration) || duration <= 0) return;
    clock.textContent = time(at) + " / " + time(duration);
    slider.style.setProperty("--at", (100 * at) / duration + "%");
    const n = v.buffered.length;
    loaded.style.width =
      (n ? (100 * v.buffered.end(n - 1)) / duration : 0) + "%";
    const left = (duration - at) / v.playbackRate;
    ends.textContent =
      "Ends at " +
      new Date(Date.now() + left * 1000).toLocaleTimeString([], {
        hour: "numeric",
        minute: "2-digit",
      });
    if (!cardRow || s.scrub?.pending) return;
    const due = left < Math.min(30, duration * 0.1);
    cardStatus.textContent = settings.auto
      ? "Starts in " + Math.ceil(left) + " s"
      : "Press OK to play";
    if (due !== cardRow.hidden) return;
    cardRow.hidden = !due;
    if (due && !s.panel && overlay.classList.contains("fade")) focus(card);
    else if (!due && document.activeElement === document.body) focus(play);
  };
  v.ontimeupdate = () => {
    if (!active()) return;
    s.paint();
    if (v.duration > 0 && Date.now() - updated > 5000) {
      remember(s);
      updated = Date.now();
    }
  };
  v.onresize = () => {
    if (!active()) return;
    s.labels();
    s.panel?.paint();
  };
  s.drawing = setInterval(() => active() && drawSubtitles(s), 100);
  const rejectPlay = (err) => {
    if (!active()) return;
    if (err.name === "NotAllowedError") {
      s.paused = true;
      setLoading(false);
      show(s);
      toast("Press OK to play.");
    } else if (err.name !== "AbortError") failMedia();
  };
  s.resume = () => {
    if (!active()) return;
    s.paused = false;
    resetClock();
    try {
      Promise.resolve(v.play()).catch(rejectPlay);
    } catch (err) {
      rejectPlay(err);
    }
  };
  try {
    const isHLS = link.hls || /\.m3u8(?:$|[?#])/i.test(link.url);
    const Hls = isHLS && !link.native ? await loadHls() : null;
    if (!active()) return;
    if (Hls?.isSupported()) {
      const hls = (s.hls = new Hls({ maxBufferLength: 25 }));
      hls.subtitleDisplay = false; // drawn by drawSubtitles
      hls.on(Hls.Events.ERROR, (_, data) => {
        if (data.fatal || (link.manual && data.response?.code === 429))
          fail("HLS playlist or segment failed.", data.response?.code);
      });
      const relabel = () => {
        if (!active()) return;
        s.labels();
        s.panel?.paint();
      };
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        const level = levels(s).get(settings.quality);
        if (level) hls.startLevel = hls.loadLevel = level.index;
        relabel();
      });
      for (const e of [
        "LEVEL_SWITCHED",
        "AUDIO_TRACKS_UPDATED",
        "AUDIO_TRACK_SWITCHED",
        "SUBTITLE_TRACKS_UPDATED",
      ])
        hls.on(Hls.Events[e], relabel);
      hls.loadSource(link.url);
      hls.attachMedia(v);
    } else v.src = link.url;
    s.resume();
  } catch (err) {
    rejectPlay(err);
  }
}
document.addEventListener("visibilitychange", () => {
  if (document.hidden && session?.video) {
    remember(session);
    session.scrub?.cancel();
    session.paused = true;
    session.video.pause();
  }
});
window.addEventListener("pagehide", () => {
  if (session) remember(session);
});
