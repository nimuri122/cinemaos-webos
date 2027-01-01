import { builtins, enabled, limitedURL, penguBase } from "./providers";
// Screens ported from CinemaOS Desktop (composeApp/src/commonMain): HomeScreen,
// HomeHeroSection, HomeContinueWatchingSection, HomeProvidersRow, ProviderScreen,
// DesktopDetailHero, DetailSeriesContent, LibraryScreen and DesktopHoverSidebar.
import {
  catalog,
  details,
  providers,
  providerCatalog,
  providersOf,
  isAnime,
  typeName,
  summary,
  addonBase,
  webURL,
  request,
} from "./catalog";
import {
  page,
  rail,
  modal,
  node,
  div,
  row,
  btn,
  icon,
  image,
  focus,
  navigate,
  dialog,
  choice,
  dismiss,
  closeModal,
  toast,
  settings,
  historyItems,
  library,
  save,
  time,
  episodeName,
} from "./ui";
import {
  createEngine,
  vote,
  voteOf,
  isWatched,
  setWatched,
  clearTaste,
  touch,
  tasteVersion,
} from "./taste";
import { watch, playerKey, playerBack, stop, playing } from "./player";

// Move a previously pasted PenguPlay manifest out of the visible add-on
// editor. Leave unrelated add-ons alone.
if (penguBase(settings.addon)) {
  if (!settings.pengu) settings.pengu = settings.addon;
  settings.addon = "";
  save("options", settings);
}

// ---- navigation -----------------------------------------------------------
const tabs = {
  Home: home,
  Anime: anime,
  Search: search,
  Library: libraryScreen,
  Providers: providersScreen,
  Settings: preferences,
};
let tab = "Home",
  token = 0,
  searchTimer,
  heroTimer,
  query = "";
// Views above the current tab: a provider page or details screens.
const stack = [];
const railButtons = {};
rail.append(
  div("brand", image("assets/mark.png", "logo"), node("span", "", "CinemaOS")),
  ...Object.keys(tabs).map((t) => {
    const slot = div("slot", icon("sidebar_" + t.toLowerCase()));
    railButtons[t] = btn(t, () => go(t), "", slot, node("span", "", t));
    return railButtons[t];
  }),
);
function blank(showRail = true) {
  const id = ++token;
  clearTimeout(searchTimer);
  clearInterval(heroTimer);
  observer?.disconnect();
  page.textContent = "";
  page.scrollTop = 0;
  rail.hidden = !showRail;
  page.classList.toggle("full", !showRail);
  for (const t in railButtons)
    railButtons[t].classList.toggle("current", t === tab);
  return id;
}
function current() {
  return stack.length
    ? stack[stack.length - 1]
    : (base ||= { show: tabs[tab] });
}
let base;
function refresh() {
  const view = current();
  view.show(view);
}
function go(t) {
  tab = t;
  stack.length = 0;
  base = null;
  refresh();
}
function open(show, origin) {
  const from = current();
  const key = (origin || document.activeElement)?.dataset?.key;
  if (key) from.key = key;
  stack.push({ show });
  refresh();
}
// Land on the card that was opened, or the same title if rows have changed.
function land(view, fallback) {
  const all = [...page.querySelectorAll("[data-key]")];
  const id = view.key?.split("|")[1];
  const target =
    view.key &&
    (all.find((el) => el.dataset.key === view.key) ||
      all.find((el) => el.dataset.key.split("|")[1] === id));
  const pick = target || fallback;
  if (pick) focus(pick);
  else focus(railButtons[tab]);
}

// ---- shared pieces --------------------------------------------------------
const observer = window.IntersectionObserver
  ? new IntersectionObserver(
      (entries) => {
        for (const x of entries)
          if (x.isIntersecting) {
            x.target.load();
            observer.unobserve(x.target);
          }
      },
      { root: page, rootMargin: "500px 600px" },
    )
  : null;
function lazy(box, url, backup) {
  if (!url && !backup) return;
  box.load = () => {
    const img = image(url || backup);
    if (backup && url !== backup)
      img.onerror = () => {
        img.onerror = () => (img.hidden = true);
        img.src = backup;
      };
    box.prepend(img);
  };
  if (observer) observer.observe(box);
  else box.load();
}
function bar(f) {
  const fill = div("fill");
  fill.style.width = Math.max(0, Math.min(100, f * 100)) + "%";
  return div("bar", fill);
}
function runtime(m) {
  const n = parseInt(m.runtime, 10);
  if (!n) return "";
  return n < 60 ? n + "m" : Math.floor(n / 60) + "h " + (n % 60) + "m";
}
function rating(m) {
  const r = parseFloat(m.imdbRating);
  if (!r) return null;
  return div(
    "rating",
    isAnime(m) ? "★" : image("assets/rating_imdb.png"),
    r.toFixed(1),
  );
}
function titleArt(m) {
  const text = node("h1", m.name.length > 30 ? "long" : "", m.name);
  if (!m.logo) return text;
  const art = image(m.logo, "titleLogo");
  art.alt = m.name;
  art.onerror = () => art.replaceWith(text);
  return art;
}
function backdrop(m) {
  const img = image(m.background || m.poster, "backdrop");
  img.onerror = () => {
    img.onerror = () => (img.hidden = true);
    if (m.poster && m.background) img.src = m.poster;
    else img.hidden = true;
  };
  return img;
}
const message = (title, body) =>
  div("message", node("h2", "", title), node("p", "", body));
function failure(fn) {
  return div(
    "failure",
    message(
      "Couldn’t load titles",
      "Check the TV’s internet connection and try again.",
    ),
    row(btn("Try again", fn, "primary")),
  );
}
function skeleton() {
  return div(
    "skeleton",
    div("bone heroBone"),
    div("bones", ...Array.from({ length: 7 }, () => div("bone"))),
  );
}
function shelf(label, items, make, sub) {
  const track = div("row track");
  const section = div(
    "shelf",
    div("shelfTitle", node("h2", "", label), sub ? node("p", "", sub) : null),
    track,
  );
  section.dataset.block = "shelf";
  track.append(...items.map((m) => make(m, label)));
  return section;
}
function card(m, label) {
  const art = div("poster", div("fallback", m.name));
  lazy(art, m.poster);
  if (isWatched(m.id)) art.append(div("tick", icon("check")));
  const p = historyItems[m.id];
  if (p?.duration) art.append(bar(p.position / p.duration));
  const el = btn(
    m.name,
    () => open(detailScreen(m), el),
    "card",
    art,
    div("caption", m.name),
    div("captionSub", m.releaseInfo || ""),
  );
  el.dataset.key = label + "|" + m.id;
  return el;
}
function continueCard(p, label) {
  const m = p.media;
  const art = div("wide", div("wideShade"));
  lazy(art, p.still || m.background, m.background || m.poster);
  const minutes = Math.round((p.duration - p.position) / 60);
  const left = !p.duration
    ? "Next Up"
    : minutes >= 60
      ? Math.floor(minutes / 60) + "h " + (minutes % 60) + "m left"
      : Math.max(1, minutes) + "m left";
  art.append(
    div("badge", left),
    div(
      "wideText",
      node("strong", "", m.name),
      p.label ? node("span", "", p.label) : null,
    ),
  );
  if (p.duration) art.append(bar(p.position / p.duration));
  const el = btn(
    m.name + ", " + left,
    () => open(detailScreen(m), el),
    "card wideCard",
    art,
  );
  el.dataset.key = label + "|" + m.id;
  return el;
}
function providerTile(p, label) {
  const art = p.logo
    ? image("assets/provider_logo_" + p.logo + ".png", p.white ? "white" : "")
    : node("strong", "", p.name);
  const el = btn(
    p.name,
    () => open(providerScreen(p), el),
    "providerTile",
    art,
  );
  el.style.background = p.bg;
  el.dataset.key = label + "|" + p.id;
  return el;
}
const recent = () =>
  Object.values(historyItems)
    .filter((p) => p.media)
    .sort((a, b) => b.updated - a.updated);
const saved = () => Object.values(library).reverse();
function toggleSaved(m) {
  if (library[m.id]) delete library[m.id];
  else library[m.id] = summary(m);
  save("library", library);
  touch();
  toast(library[m.id] ? "Added to Library" : "Removed from Library");
}

// ---- title pool and recommendations ---------------------------------------
const settle = (jobs) =>
  Promise.all(
    jobs.map((j) =>
      j.then(
        (v) => v,
        () => null,
      ),
    ),
  );
let poolJob;
function pool() {
  if (poolJob) return poolJob;
  poolJob = (async () => {
    const [movies, series, topMovies, topSeries, ...rest] = await settle([
      catalog("movie", "top"),
      catalog("series", "top"),
      catalog("movie", "imdbRating"),
      catalog("series", "imdbRating"),
      ...providers.flatMap((p) => [
        providerCatalog(p.id, "movie"),
        providerCatalog(p.id, "series"),
      ]),
    ]);
    const byProvider = {};
    providers.forEach((p, i) => {
      byProvider[p.id] = { movie: rest[i * 2], series: rest[i * 2 + 1] };
    });
    const titles = [movies, series, topMovies, topSeries, ...rest].flatMap(
      (l) => l || [],
    );
    if (!titles.length) throw Error("No catalogs");
    return { movies, series, topMovies, topSeries, byProvider, titles };
  })();
  poolJob.catch(() => (poolJob = null));
  return poolJob;
}
let engine, engineVersion;
async function recommender() {
  const data = await pool();
  if (!engine || engineVersion !== tasteVersion()) {
    engine = createEngine(data.titles);
    engineVersion = tasteVersion();
  }
  return engine;
}
function mix(a, b) {
  const out = [];
  for (let i = 0; i < Math.max(a?.length || 0, b?.length || 0); i++) {
    if (a?.[i]) out.push(a[i]);
    if (b?.[i]) out.push(b[i]);
  }
  return out;
}

// ---- home -----------------------------------------------------------------
function hero(picks, view) {
  let slide = Math.max(0, view.slide || 0) % picks.length;
  const art = div("heroArt"),
    copy = div("heroCopy"),
    dots = div("dots", ...picks.map(() => div("")));
  const play = btn(
    "Play",
    () => open(detailScreen(picks[slide], true), play),
    "primary",
    icon("ic_player_play"),
    "Play",
  );
  play.dataset.key = "hero|play";
  const more = btn("View Details", () =>
    open(detailScreen(picks[slide]), more),
  );
  more.dataset.key = "hero|details";
  function paint() {
    slide = (slide + picks.length) % picks.length;
    view.slide = slide;
    const m = picks[slide];
    const old = art.firstChild;
    const layer = backdrop(m);
    art.append(layer);
    if (old) setTimeout(() => old.remove(), 600);
    while (art.children.length > 2) art.firstChild.remove();
    const facts = [
      typeName(m),
      m.genres?.[0],
      runtime(m),
      m.releaseInfo,
    ].filter(Boolean);
    const status =
      m.type === "movie"
        ? Date.parse(m.released) > Date.now()
          ? "UPCOMING"
          : "RELEASED"
        : /contin/i.test(m.status || "")
          ? "ONGOING"
          : (m.status || "").toUpperCase();
    copy.textContent = "";
    copy.append(
      div("eyebrow", image("assets/mark.png"), "CINEMAOS"),
      div("logoSlot", titleArt(m)),
      div("facts", ...facts.map((f) => node("span", "", f))),
      div(
        "facts",
        status ? div("certificate", status) : null,
        rating(m),
        ...providersOf(m.id)
          .slice(0, 1)
          .map((p) => node("span", "", "On " + p.name)),
      ),
      node("p", "synopsis", m.description || ""),
    );
    [...dots.children].forEach((d, i) =>
      d.classList.toggle("active", i === slide),
    );
  }
  const step = (n) => {
    slide += n;
    paint();
  };
  // Right on the last button turns the page, as the desktop pager does.
  more.addEventListener("keydown", (e) => {
    if (e.keyCode !== 39) return;
    e.preventDefault();
    e.stopPropagation();
    step(1);
  });
  paint();
  heroTimer = setInterval(() => {
    if (!page.scrollTop && !document.hidden && !playing() && modal.hidden)
      step(1);
  }, 9000);
  return div("hero", art, div("shade"), copy, row(play, more), dots);
}
const heroReady = (m) => m.background && m.logo && m.description;
const heroPicks = (list) => {
  const best = list.filter(heroReady);
  return (best.length ? best : list.filter((m) => m.background)).slice(0, 8);
};
async function home(view) {
  const id = blank();
  const bones = skeleton();
  page.append(bones);
  if (!poolJob) focus(railButtons.Home);
  let data, engine;
  try {
    engine = await recommender();
    data = await pool();
  } catch {
    if (id !== token) return;
    bones.remove();
    const error = failure(refresh);
    page.append(error);
    focus(error.querySelector("button"));
    return;
  }
  if (id !== token) return;
  const wasOnRail = rail.contains(document.activeElement) && view.painted;
  const key = tasteVersion();
  if (view.plan?.key !== key) {
    const picks = engine.picks(32);
    view.plan = {
      key,
      picks,
      hero: heroPicks(picks),
      because: engine.because(2),
      fresh: engine
        .fresh(48)
        .filter((m) => !picks.includes(m))
        .slice(0, 24),
      different: engine.personal ? engine.different(20) : [],
    };
    view.slide = 0;
  }
  const plan = view.plan;
  bones.remove();
  if (plan.hero.length) page.append(hero(plan.hero, view));
  if (recent().length)
    page.append(
      shelf("Continue Watching", recent().slice(0, 20), continueCard),
    );
  page.append(shelf("Providers", providers, providerTile));
  const add = (title, list, sub) => {
    if (list?.length) page.append(shelf(title, list, card, sub));
  };
  add(
    engine.personal ? "Recommended for you" : "Start here",
    plan.picks.filter((m) => !plan.hero.includes(m)),
    engine.personal
      ? "Based on what you watch, save and rate"
      : "Watch, save or rate a few titles and this becomes yours",
  );
  for (const { seed, list } of plan.because)
    add(
      (seed.s.vote > 0 && seed.s.watched < 0.1
        ? "Because you liked "
        : "Because you watched ") + seed.media.name,
      list,
    );
  add("New for you", plan.fresh, "Recent releases, best matches first");
  for (const p of providers.slice(0, 5)) {
    const { movie, series } = data.byProvider[p.id];
    add("Popular on " + p.name, mix(movie, series).slice(0, 24));
  }
  add(
    "Something different",
    plan.different,
    "Highly rated, outside your usual",
  );
  add("Popular Movies", data.movies);
  add("Popular Series", data.series);
  add("Top Rated Movies", data.topMovies);
  add("Top Rated Series", data.topSeries);
  view.painted = true;
  if (!wasOnRail) land(view, page.querySelector(".row button"));
}

// ---- anime ----------------------------------------------------------------
async function anime(view) {
  const id = blank();
  const bones = skeleton();
  page.append(bones);
  focus(railButtons.Anime);
  const rows = [
    ["Trending Anime", "trending"],
    ["Now Airing", "airing"],
    ["Highest Rated", "rating"],
    ["All-Time Favorites", "popular"],
  ];
  const lists = await settle([
    ...rows.map((r) => catalog("anime", r[1])),
    providerCatalog("cru", "series"),
  ]);
  if (id !== token) return;
  bones.remove();
  if (!lists.some((l) => l?.length)) {
    const error = failure(refresh);
    page.append(error);
    focus(error.querySelector("button"));
    return;
  }
  const crunchyroll = lists.pop() || [];
  const featured = crunchyroll.filter(heroReady).slice(0, 8);
  const top = featured.length ? featured : (lists[0] || []).slice(0, 6);
  if (top.length) page.append(hero(top, view));
  rows.forEach(([title], i) => {
    if (lists[i]?.length) page.append(shelf(title, lists[i], card));
  });
  if (crunchyroll.length)
    page.append(
      shelf("Popular on Crunchyroll", crunchyroll.slice(0, 40), card),
    );
  land(view, page.querySelector(".row button"));
}

// ---- grids ----------------------------------------------------------------
const COLUMNS = 7;
function grid(items, label, host, view) {
  let shown = 0;
  function more(count) {
    for (; shown < items.length && count > 0; shown += COLUMNS, count--) {
      const line = row(
        ...items.slice(shown, shown + COLUMNS).map((m) => card(m, label)),
      );
      line.classList.add("gridRow");
      line.dataset.block = "row";
      const index = shown;
      line.addEventListener("focusin", () => {
        if (index + COLUMNS * 3 >= shown) more(3);
      });
      host.append(line);
    }
  }
  const at = items.findIndex((m) => label + "|" + m.id === view?.key);
  more(Math.max(5, Math.floor(at / COLUMNS) + 4));
}

// ---- providers ------------------------------------------------------------
function providersScreen(view) {
  blank();
  const area = div(
    "inner",
    node("h1", "display", "Every service."),
    node("h1", "display dim", "One place."),
    node("p", "lead", "Browse what’s popular on each streaming service."),
  );
  for (let i = 0; i < providers.length; i += 5) {
    const line = row(
      ...providers.slice(i, i + 5).map((p) => providerTile(p, "directory")),
    );
    line.classList.add("providerRow");
    area.append(line);
  }
  page.append(area);
  land(view, area.querySelector("button"));
}
const sorts = {
  "For You": null,
  Popular: (list) => list,
  "Top Rated": (list) =>
    [...list].sort(
      (a, b) =>
        (parseFloat(b.imdbRating) || 0) - (parseFloat(a.imdbRating) || 0),
    ),
  Newest: (list) =>
    list
      .filter((m) => !(Date.parse(m.released) > Date.now()))
      .sort(
        (a, b) => (Date.parse(b.released) || 0) - (Date.parse(a.released) || 0),
      ),
};
function providerScreen(p) {
  let type = "movie",
    sort = "For You";
  return async function show(view, focusOn) {
    const id = blank();
    const tile = providerTile(p, "header");
    const logo = div("providerLogo", ...tile.childNodes);
    logo.style.background = p.bg;
    const pill = (label, on, act) => {
      const el = btn(label, act, "pill" + (on ? " on" : ""));
      el.dataset.key = "option|" + label;
      return el;
    };
    const set = (label, change) => () => {
      change();
      view.key = null;
      show(view, label);
    };
    const options = row(
      pill(
        "Movies",
        type === "movie",
        set("Movies", () => (type = "movie")),
      ),
      pill(
        "Series",
        type === "series",
        set("Series", () => (type = "series")),
      ),
      div("divider"),
      ...Object.keys(sorts).map((s) =>
        pill(
          s,
          s === sort,
          set(s, () => (sort = s)),
        ),
      ),
    );
    const host = div("grid");
    page.append(
      div(
        "inner",
        div(
          "providerHead",
          logo,
          div("", div("over", "STREAMING ON"), node("h1", "", p.name)),
        ),
        options,
      ),
      host,
    );
    const chosen = () =>
      [...options.children].find(
        (b) => b.textContent === (focusOn || "Movies"),
      );
    focus(chosen());
    host.append(div("busy", "Loading " + p.name + "…"));
    let list;
    try {
      list = await providerCatalog(p.id, type);
      if (sort === "For You") {
        const engine = await recommender().catch(() => null);
        if (engine) list = engine.order(list);
      } else list = sorts[sort](list);
    } catch {
      if (id !== token) return;
      host.textContent = "";
      host.append(failure(refresh));
      return;
    }
    if (id !== token) return;
    host.textContent = "";
    if (!list.length)
      host.append(message("Nothing here yet", "Try another sort or type."));
    grid(list, p.id, host, view);
    if (view.key) land(view, chosen());
  };
}

// ---- search ---------------------------------------------------------------
function search(view) {
  blank();
  const input = node("input", "search");
  input.type = "text";
  input.placeholder = "Search movies, series and anime";
  input.value = query;
  input.maxLength = 100;
  input.setAttribute("aria-label", "Search titles");
  const results = div("results");
  page.append(
    div(
      "inner",
      node("h1", "", "Search"),
      row(
        input,
        btn("Search", () => run(true)),
      ),
    ),
    results,
  );
  let run_ = 0;
  async function run(move) {
    clearTimeout(searchTimer);
    const id = ++run_;
    query = input.value.trim();
    results.textContent = "";
    if (!query) {
      const engine = await recommender().catch(() => null);
      if (id !== run_ || !input.isConnected || !engine) return;
      results.append(
        shelf(
          engine.personal ? "You might be looking for" : "Popular searches",
          engine.picks(14),
          card,
        ),
      );
      if (view.key) land(view, input);
      return;
    }
    results.append(div("busy", "Searching…"));
    const filter = "search=" + encodeURIComponent(query);
    const lists = await settle([
      catalog("movie", "top", filter),
      catalog("series", "top", filter),
      catalog("anime", "list", filter),
    ]);
    if (id !== run_ || !input.isConnected) return;
    results.textContent = "";
    lists.forEach((list, i) => {
      if (list?.length)
        results.append(shelf(["Movies", "Series", "Anime"][i], list, card));
    });
    if (!results.children.length)
      results.append(
        lists.every((x) => x === null)
          ? failure(() => run(true))
          : message("No results", "Try another title or spelling."),
      );
    if (view.key) {
      land(view, input);
      view.key = null;
    } else if (move) focus(results.querySelector("button"));
  }
  input.oninput = () => {
    view.key = null;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => run(false), 450);
  };
  input.onkeydown = (e) => {
    if (e.keyCode === 13) {
      e.preventDefault();
      e.stopPropagation();
      run(true);
    }
  };
  if (!view.key) focus(input);
  run(false);
}

// ---- library --------------------------------------------------------------
function libraryScreen(view) {
  blank();
  const area = div("inner", node("h1", "", "Library"));
  page.append(area);
  if (saved().length) {
    const host = div("grid");
    page.append(host);
    grid(saved(), "Library", host, view);
  } else
    area.append(
      div(
        "emptyCard",
        node("h3", "", "Your library is empty"),
        node(
          "p",
          "",
          "Saved titles will appear here after you select Save on a details screen.",
        ),
      ),
    );
  if (recent().length)
    page.append(shelf("Continue Watching", recent(), continueCard));
  land(view, page.querySelector(".card"));
}

// ---- settings -------------------------------------------------------------
function penguSetup(done) {
  const input = node("input", "url");
  input.type = "password";
  input.autocomplete = "off";
  input.spellcheck = false;
  input.placeholder = "Paste your PenguPlay add-on URL";
  input.setAttribute("aria-label", "PenguPlay add-on URL");
  let busy = false;
  const finish = (base, on) => {
    if (!input.isConnected) return;
    if (base) settings.pengu = base;
    else delete settings.pengu;
    settings.sourceFlags = { ...settings.sourceFlags, pengu: on };
    save("options", settings);
    input.value = "";
    dismiss();
    done();
  };
  const submit = async () => {
    if (busy) return;
    const base = addonBase(input.value);
    if (
      !base ||
      !penguBase(base) ||
      !/\/manifest\.json\/?$/i.test(input.value.trim())
    )
      return toast("Use Copy Addon URL on pengu.uk after signing in.");
    busy = true;
    try {
      const data = await request(
        base + "/manifest.json",
        "json",
        12000,
        undefined,
        true,
      );
      if (
        data?.id !== "com.penguplay" ||
        !data.resources?.some((r) => (r.name || r) === "stream")
      )
        throw Error();
      if (!input.isConnected) return;
      finish(base, true);
      toast("PenguPlay saved. Sign-in is checked on Play.");
    } catch {
      if (input.isConnected)
        toast("Could not verify the PenguPlay add-on. Check the URL.");
    } finally {
      busy = false;
    }
  };
  input.onkeydown = (e) => {
    if (e.keyCode === 13) {
      e.preventDefault();
      e.stopPropagation();
      submit();
    }
  };
  const connected = settings.pengu,
    on = settings.sourceFlags?.pengu !== false;
  dialog("PenguPlay", [
    div(
      "sub",
      "Sign in at pengu.uk, select your providers and quality, then choose Copy Addon URL. Paste it below. This private link is saved on this TV.",
    ),
    ...(connected
      ? [
          choice(
            on ? "Turn off PenguPlay" : "Turn on PenguPlay",
            () => finish(connected, !on),
            "Keep the saved link on this TV",
          ),
        ]
      : []),
    row(input),
    row(
      btn(connected ? "Replace link" : "Connect PenguPlay", submit, "primary"),
    ),
    ...(connected
      ? [
          choice(
            "Disconnect PenguPlay",
            () => finish("", false),
            "Remove the link from this TV",
          ),
        ]
      : []),
  ]);
}

function preferences() {
  blank();
  const item = (el) => {
    el.dataset.block = "row";
    return el;
  };
  const sourceMenu = choice(
    "Stream sources",
    () => {
      const options = builtins.map((p) => {
        const item = choice(
          p.label,
          () => {
            if (p.key === "pengu")
              return penguSetup(() => {
                updateSources();
                sourceMenu.querySelector("button").click();
              });
            settings.sourceFlags = {
              ...settings.sourceFlags,
              [p.key]: !enabled(p, settings),
            };
            save("options", settings);
            paintSource();
            updateSources();
          },
          p.note,
        );
        function paintSource() {
          const on = enabled(p, settings);
          item.querySelector(".choiceTitle").textContent =
            p.label +
            "   ·   " +
            (p.key === "pengu" && !settings.pengu
              ? "Set up"
              : on
                ? p.manual
                  ? "Manual"
                  : "On"
                : "Off");
          item.querySelector("button").setAttribute("aria-pressed", String(on));
        }
        paintSource();
        return item;
      });
      dialog("Stream sources", [
        ...options,
        div(
          "sub",
          "Automatic sources receive the title ID on Play. Choose Check 111477 in Sources or Quality to search it manually.",
        ),
      ]);
    },
    " ",
  );
  function updateSources() {
    const active = builtins
      .filter((p) => enabled(p, settings))
      .map((p) => p.label + (p.manual ? " (manual)" : ""));
    sourceMenu.querySelector(".sub").textContent =
      active.join("   ·   ") || "All built-in sources are off";
  }
  updateSources();
  const autoplay = choice(
    "Autoplay",
    () => {
      settings.auto = !settings.auto;
      save("options", settings);
      paint();
    },
    "Start the first source, try the next if it fails, and continue to the next episode",
  );
  const paint = () =>
    (autoplay.querySelector(".choiceTitle").textContent =
      "Autoplay   ·   " + (settings.auto ? "On" : "Off"));
  paint();
  const updates = window.cosUpdate;
  const version = choice(
    "App updates",
    async () => {
      if (updates.state === "ready") return updates.restart();
      const state = await updates.check();
      if (state === "current") toast("You have the latest version.");
      if (state === "none") toast("No update feed is available.");
    },
    " ",
  );
  updates.onchange = () => {
    const next = updates.next;
    version.querySelector(".choiceTitle").textContent =
      updates.state === "ready"
        ? "Restart to update to " + next
        : "App updates   ·   Version " + updates.version;
    version.querySelector(".sub").textContent =
      {
        checking: "Checking…",
        current: "Up to date",
        none: "Update feed unavailable. Install updates manually",
        ready: "Press OK to restart now, or wait until the next launch.",
        offline: "Could not reach the update server. Press to try again",
        invalid:
          "The update was not signed by this app's owner, so it was ignored",
        failed:
          "Version " + next + " did not start on this TV, so it was undone",
        reinstall: "Version " + next + " needs a new package to be installed",
      }[updates.state] ||
      "Updates download automatically. Press OK to check now.";
  };
  updates.onchange();
  const confirm = (title, keep, label, act, done) => () =>
    dialog(title, [
      choice(keep, dismiss),
      choice(label, () => {
        act();
        dismiss();
        toast(done);
      }),
    ]);
  const area = div(
    "inner settings",
    node("h1", "", "Settings"),
    ...[
      sourceMenu,
      choice(
        "Stream add-on",
        () => urlDialog(true),
        settings.addon
          ? new URL(settings.addon).host
          : "Connect a Stremio-compatible add-on",
      ),
      choice(
        "Open video URL",
        () => urlDialog(false),
        "Play a direct HTTP or HTTPS video or HLS playlist",
      ),
      autoplay,
      version,
      choice(
        "Test playback",
        (e) => {
          const target = e.currentTarget;
          watch(
            { id: "direct", name: "Playback test", type: "movie" },
            null,
            () => focus(target),
            "assets/playback.mp4",
          );
        },
        "Play a six-second color test on this TV without an internet connection",
      ),
      choice(
        "Reset recommendations",
        confirm(
          "Reset recommendations?",
          "Keep recommendations",
          "Reset on this TV",
          clearTaste,
          "Recommendations reset",
        ),
        "Forget ratings and viewing signals. Your library is kept",
      ),
      choice(
        "Clear watch history",
        confirm(
          "Clear watch history?",
          "Keep history",
          "Clear on this TV",
          () => {
            for (const id in historyItems) delete historyItems[id];
            save("progress", historyItems);
          },
          "Watch history cleared",
        ),
        "Clears Continue Watching. Your library is kept",
      ),
    ].map(item),
    div("version", "CinemaOS   /   webOS TV   ·   Community port"),
  );
  page.append(area);
  focus(area.querySelector("button"));
}
function urlDialog(addon, play, onCancel) {
  const input = node("input", "url");
  input.type = "url";
  input.placeholder = addon
    ? "https://example.org/manifest.json"
    : "https://example.org/video.mp4";
  if (addon) input.value = settings.addon;
  const submit = async () => {
    if (!addon) {
      const url = webURL(input.value);
      if (!url) return toast("Enter a valid HTTP or HTTPS URL.");
      dismiss();
      if (play) play(url);
      else
        watch(
          { name: "Direct video", type: "movie", id: "direct" },
          null,
          () => focus(page.querySelector(".settings button")),
          url,
        );
      return;
    }
    const base = addonBase(input.value);
    if (base && new URL(base).hostname === "pengu.uk")
      return toast("Connect PenguPlay under Settings → Stream sources.");
    if (base && limitedURL(base))
      return toast("Use Stream sources → 111477 for manual searches.");
    if (!base) return toast("Enter a manifest URL without a query string.");
    try {
      toast("Checking add-on…");
      const manifest = await request(base + "/manifest.json");
      if (!input.isConnected) return;
      if (!manifest.resources?.some((r) => (r.name || r) === "stream"))
        throw Error();
      settings.addon = base;
      save("options", settings);
      dismiss();
      refresh();
      toast("Stream add-on connected");
    } catch {
      if (input.isConnected)
        toast("Could not read a compatible stream manifest.");
    }
  };
  input.onkeydown = (e) => {
    if (e.keyCode === 13) {
      e.preventDefault();
      e.stopPropagation();
      submit();
    }
  };
  dialog(
    addon ? "Stream add-on" : "Open video URL",
    [
      div(
        "sub",
        addon
          ? "The add-on URL is stored on this TV and receives title IDs when you play."
          : "Use a direct media link that this TV can access.",
      ),
      row(input),
      row(btn(addon ? "Connect" : "Play", submit, "primary")),
      ...(addon && settings.addon
        ? [
            choice("Remove add-on", () => {
              settings.addon = "";
              save("options", settings);
              dismiss();
              refresh();
            }),
          ]
        : []),
    ],
    onCancel,
  );
}

// ---- details --------------------------------------------------------------
function detailScreen(seed, autoplay) {
  let m = seed,
    loaded = false,
    season;
  return async function show(view) {
    const id = blank(false);
    if (!loaded) {
      page.append(div("detailHero", backdrop(m), div("detailShade")));
      page.append(div("busy", "Loading details…"));
      try {
        m = await details(seed);
        loaded = true;
      } catch {
        if (id === token) toast("Full details are unavailable.");
      }
      if (id !== token) return;
      page.textContent = "";
    }
    const eps = m.videos || [];
    const p = historyItems[m.id];
    const upcoming =
      eps.find((e) => e.id === p?.episode) ||
      eps.find((e) => e.season > 0) ||
      eps[0];
    const seasons = [...new Set(eps.map((v) => v.season))].sort(
      (a, b) => (a || 1e6) - (b || 1e6),
    );
    if (season === undefined) season = upcoming?.season;
    const start = (e) =>
      watch(
        m,
        e,
        (last) => {
          if (last) {
            season = last.season;
            view.key = "episode|" + last.id;
          }
          show(view);
        },
        null,
        urlDialog,
      );
    const code = upcoming
      ? " S" + upcoming.season + " E" + upcoming.episode
      : "";
    const label =
      p?.duration && p.position > 5
        ? "Resume" + code + " · " + time(p.position)
        : "Play" + code;
    const missing = m.type === "series" && !eps.length;
    const play = missing
      ? btn("Retry episodes", () => show(view), "primary playWide")
      : btn(
          label,
          () => start(upcoming),
          "primary playWide",
          icon("ic_player_play"),
          label,
        );
    play.dataset.key = "action|play";
    const action = (off, on, glyph, state, act) => {
      const el = btn(
        "",
        () => {
          act(!state());
          paint();
        },
        "round",
      );
      const paint = () => {
        el.textContent = "";
        el.append(icon(glyph[state() ? 1 : 0]));
        el.classList.toggle("on", !!state());
        el.setAttribute("aria-label", state() ? on : off);
        el.dataset.tip = state() ? on : off;
      };
      paint();
      return el;
    };
    const rate = (value) => (on) => {
      vote(m, on ? value : 0);
      if (on)
        toast(
          value > 0
            ? "You’ll see more like this"
            : "We’ll recommend less like this",
        );
      buttons.replaceWith((buttons = actions()));
      focus(buttons.querySelectorAll("button")[value > 0 ? 3 : 4]);
    };
    const actions = () =>
      row(
        play,
        action(
          "Add to Library",
          "Remove from Library",
          ["plus", "check"],
          () => library[m.id],
          () => toggleSaved(m),
        ),
        action(
          "Mark watched",
          "Mark unwatched",
          ["watched", "watched"],
          () => isWatched(m.id),
          (on) => setWatched(m, on),
        ),
        action(
          "More like this",
          "Remove rating",
          ["up", "up"],
          () => voteOf(m.id) > 0,
          rate(1),
        ),
        action(
          "Not for me",
          "Remove rating",
          ["dislike", "dislike"],
          () => voteOf(m.id) < 0,
          rate(-1),
        ),
      );
    let buttons = actions();
    const count = seasons.filter((s) => s > 0).length;
    const on = providersOf(m.id);
    const facts = [
      (m.releaseInfo || "").slice(0, 4),
      count ? count + (count === 1 ? " Season" : " Seasons") : "",
      runtime(m),
    ].filter(Boolean);
    const copy = div(
      "detailCopy",
      titleArt(m),
      div("facts bold", ...facts.map((f) => node("span", "", f)), rating(m)),
      div("genres", (m.genres || []).slice(0, 4).join(" • ")),
      node("p", "synopsis", m.description || ""),
      on.length
        ? div("where", "Streaming on " + on.map((x) => x.name).join(", "))
        : null,
      buttons,
    );
    page.append(
      div("detailBackdrop", backdrop(m), div("detailShade")),
      div("detailHero", copy),
    );
    if (missing)
      page.append(
        message(
          "Episodes unavailable",
          "No episode list was returned for this title.",
        ),
      );
    if (eps.length) {
      const episodesHost = div("");
      // Text chips: the desktop app's alternative to season posters, which need TMDB.
      const seasonCard = (s) => {
        const name = s === 0 ? "Specials" : "Season " + s;
        const el = btn(
          name,
          () => {
            season = s;
            view.key = null;
            for (const c of el.parentNode.children)
              c.classList.toggle("on", c === el);
            paintEpisodes();
          },
          "pill" + (s === season ? " on" : ""),
        );
        el.dataset.key = "season|" + s;
        return el;
      };
      if (seasons.length > 1)
        page.append(shelf("Seasons", seasons, seasonCard));
      page.append(episodesHost);
      const paintEpisodes = () => {
        const list = eps.filter((e) => e.season === season);
        const wanted = view.key?.startsWith("episode|") && view.key.slice(8);
        const at = list.findIndex((e) => e.id === (wanted || p?.episode));
        // Long-running shows: keep a window around the current episode.
        const size = 60;
        let from = Math.max(0, Math.floor(Math.max(0, at) / size) * size);
        const paintPage = () => {
          const items = list.slice(from, from + size);
          const block = shelf("Episodes", items, episodeCard);
          const track = block.querySelector(".track");
          const jump = (text, to) =>
            btn(
              text,
              () => {
                from = to;
                paintPage();
                focus(episodesHost.querySelector(".episode"));
              },
              "jump",
            );
          if (from > 0) track.prepend(jump("Earlier episodes", from - size));
          if (from + size < list.length)
            track.append(jump("More episodes", from + size));
          episodesHost.textContent = "";
          episodesHost.append(block);
          const here = items.findIndex((e) => e.id === (wanted || p?.episode));
          if (here > 0) track.last = track.querySelectorAll(".episode")[here];
        };
        paintPage();
      };
      const episodeCard = (e) => {
        const art = div("wide");
        lazy(art, e.thumbnail, m.background);
        art.append(div("badge", "E" + e.episode));
        const h = historyItems[m.id];
        if (h?.episode === e.id && h.duration)
          art.append(bar(h.position / h.duration));
        const el = btn(
          episodeName(e),
          () => start(e),
          "card episode",
          art,
          div("caption", e.title || e.name || "Episode " + e.episode),
          node("p", "", e.overview || e.description || ""),
        );
        el.dataset.key = "episode|" + e.id;
        return el;
      };
      paintEpisodes();
    }
    if (m.cast?.length)
      page.append(
        div(
          "cast",
          node("h2", "", "Cast"),
          node("p", "", m.cast.slice(0, 8).join("   ·   ")),
        ),
      );
    if (view.key?.startsWith("episode|") || view.key?.includes("More like"))
      land(view, play);
    else focus(play);
    if (autoplay && !missing) {
      autoplay = false;
      start(upcoming);
      return;
    }
    const engine = await recommender().catch(() => null);
    if (id !== token || !engine) return;
    const like = engine.similar(summary(m), 20);
    if (like.length) page.append(shelf("More like this", like, card));
    if (view.key?.startsWith("More like")) land(view, play);
  };
}

page.addEventListener("scroll", () =>
  page.classList.toggle("scrolled", page.scrollTop > 60),
);

// ---- keys -----------------------------------------------------------------
function back() {
  if (!modal.hidden) return closeModal();
  if (playing()) return playerBack() || stop();
  if (stack.length) {
    stack.pop();
    return refresh();
  }
  if (rail.contains(document.activeElement)) {
    if (tab !== "Home") return go("Home");
    if (window.webOS?.platformBack) window.webOS.platformBack();
    else if (window.PalmSystem || window.webOSSystem) window.close();
    return;
  }
  if (page.scrollTop) {
    focus(page.querySelector(".row button"));
    return;
  }
  focus(railButtons[tab]);
}
document.addEventListener("keydown", (e) => {
  const k = e.keyCode;
  const input = e.target.tagName === "INPUT";
  if (k === 13 && e.repeat) {
    e.preventDefault();
    return;
  }
  if (input && [37, 39, 8, 13].includes(k)) return;
  if ([461, 27, 8].includes(k)) {
    e.preventDefault();
    if (!e.repeat) back();
    return;
  }
  if (playing() && modal.hidden && playerKey(k, e.repeat)) {
    e.preventDefault();
    return;
  }
  if (k >= 37 && k <= 40) {
    e.preventDefault();
    navigate(k);
  }
  if (k === 13) {
    e.preventDefault();
    if (!e.repeat && e.target.tagName === "BUTTON") e.target.click();
  }
});
document.addEventListener(
  "wheel",
  (e) => {
    e.preventDefault();
    const k = e.deltaY > 0 ? 40 : 38;
    if (e.deltaY && !(playing() && modal.hidden && playerKey(k, false, false)))
      navigate(k);
  },
  { passive: false },
);
function fit() {
  document.getElementById("screen").style.transform =
    "scale(" + Math.min(innerWidth / 1920, innerHeight / 1080) + ")";
}
window.addEventListener("resize", fit);
fit();
refresh();
// Tells the updater this version works, so it is kept.
setTimeout(() => {
  if (page.childElementCount && rail.childElementCount)
    window.cosUpdate.ready();
}, 1500);
