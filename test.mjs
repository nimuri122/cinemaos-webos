// Offline integration checks. Every network request is intercepted; ffmpeg makes
// silent test clips outside the packaged folder.
import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
const ff = (...a) => execFileSync("ffmpeg", ["-v", "error", "-y", ...a]);
ff(
  "-f",
  "lavfi",
  "-i",
  "testsrc2=s=320x180:r=10:d=45",
  "-an",
  "-c:v",
  "libx264",
  "-preset",
  "veryfast",
  "-movflags",
  "+faststart",
  "build/test.mp4",
);
ff(
  "-i",
  "build/test.mp4",
  "-c",
  "copy",
  "-f",
  "hls",
  "-hls_list_size",
  "0",
  "build/silent.m3u8",
);
for (const [name, size] of [
  ["hd", "1280x720"],
  ["fhd", "1920x1080"],
])
  // prettier-ignore
  ff("-f", "lavfi", "-i", `testsrc2=s=${size}:r=5:d=30`, "-an", "-c:v", "libx264", "-preset", "ultrafast",
    "-g", "10", "-f", "hls", "-hls_time", "2", "-hls_list_size", "0", `build/${name}.m3u8`);
const master = `#EXTM3U
#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="s",NAME="English",LANGUAGE="en",DEFAULT=NO,AUTOSELECT=NO,URI="subs.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=1280x720,CODECS="avc1.4d401f",SUBTITLES="s"
hd.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=2900000,RESOLUTION=1920x1080,CODECS="avc1.4d4028",SUBTITLES="s"
fhd.m3u8
`;
const subsList =
  "#EXTM3U\n#EXT-X-TARGETDURATION:30\n#EXT-X-MEDIA-SEQUENCE:0\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXTINF:30,\nhls.vtt\n#EXT-X-ENDLIST\n";
const vtt = (text) => `WEBVTT\n\n00:00:00.000 --> 00:00:44.000\n${text}\n`;
const bytes = readFileSync("build/test.mp4");
const shots = process.env.SHOTS;
const headers = { "Access-Control-Allow-Origin": "*" };
const day = (n) => new Date(Date.now() - n * 864e5).toISOString();
const make = (id, name, type, genres, extra = {}) => ({
  id,
  name,
  type,
  genres,
  poster: "data:,",
  background: "data:,",
  description: "Text",
  imdbRating: "7.0",
  popularity: 5,
  releaseInfo: "2020",
  moviedb_id: 400,
  released: day(1500),
  cast: ["Actor " + id],
  director: ["Director " + id],
  country: "US",
  runtime: "100 min",
  ...extra,
});
const horror = Array.from({ length: 14 }, (_, i) =>
  make("tt20" + i, "Horror " + i, "movie", ["Horror"], { imdbRating: "6.5" }),
);
const comedy = Array.from({ length: 14 }, (_, i) =>
  make("tt30" + i, "Comedy " + i, "movie", ["Comedy"], {
    imdbRating: "7.4",
    popularity: 9,
  }),
);
const fresh = make("tt400", "Fresh One", "movie", ["Comedy"], {
  released: day(10),
  releaseInfo: "2026",
});
const show = make("tt500", "Test series", "series", ["Drama"], {
  status: "Continuing",
});
const videos = [1, 2].flatMap((season) =>
  Array.from({ length: 12 }, (_, n) => ({
    season,
    episode: n + 1,
    title: `Part ${season}.${n + 1}`,
    id: `tt500:${season}:${n + 1}`,
    released: day(100),
  })),
);
const all = [...horror, ...comedy, fresh, show];

const browser = await chromium.launch({
  channel: process.env.CHROME_CHANNEL || "chrome",
  headless: true,
});
// Keep file:// contexts small. Chrome occasionally loses their localStorage
// on reload when many isolated profiles and video decoders start together.
const session = (options, body) => () => runSession(options, body);
async function runSession(options, body) {
  // ONLY="quality" node test.mjs runs just the matching checks.
  if (process.env.ONLY && !options.name.includes(process.env.ONLY)) return;
  const context = await browser.newContext({
    viewport: { width: 1920, height: 1080 },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const state = { offline: false, requests: [], errors: [] };
  page.on("pageerror", (e) => state.errors.push(e.stack));
  await page.route(/^https?:/, (route) => {
    const url = new URL(route.request().url()),
      path = url.pathname;
    state.requests.push(url.host + path);
    const json = (data) => route.fulfill({ headers, json: data });
    if (state.offline) return route.abort();
    if (url.hostname === "pengu.uk") {
      if (path === "/test-config/manifest.json")
        return json({ id: "com.penguplay", resources: [{ name: "stream" }] });
      if (options.expired)
        return json({
          streams: [
            {
              name: "PenguPlay",
              title: "You must sign in",
              url: "https://pengu.uk/signin.mp4",
            },
          ],
        });
      return json({
        streams: [
          {
            name: "PenguPlay · Arctic",
            title: "4K Dolby Vision Atmos",
            url: "https://cdn.invalid/other.mp4",
          },
          {
            name: "PenguPlay · Cinejoy",
            title: "1080p",
            url: "https://cdn.invalid/master.m3u8",
          },
          { name: "magnet", url: "magnet:?xt=invalid" },
          { name: "P2P", url: "https://cdn.invalid/p2p.mp4" },
          { infoHash: "test", url: "https://cdn.invalid/invalid.mp4" },
          { url: "https://cdn.invalid/file.torrent" },
          {
            url: "https://cdn.invalid/proxy.mp4",
            behaviorHints: { proxyHeaders: { request: {} } },
          },
          { name: "External", externalUrl: "https://external.invalid" },
        ],
      });
    }
    if (path.startsWith("/catalog/")) {
      const series = path.includes("/series/") || path.includes("/anime/");
      if (path.includes("search="))
        return json({ metas: series ? [show] : [comedy[3]] });
      if (path.endsWith("/nfx.json"))
        return json({
          metas: series ? [show] : [comedy[1], horror[2], fresh, comedy[2]],
        });
      if (path.endsWith("/top.json"))
        return json({ metas: series ? [show] : [...horror, ...comedy, fresh] });
      return json({ metas: [] });
    }
    if (path.startsWith("/meta/")) {
      const id = path.split("/").pop().replace(".json", "");
      const m = all.find((x) => x.id === id);
      return json({ meta: m.type === "series" ? { ...m, videos } : m });
    }
    if (
      options.providers &&
      (path.includes("/stream/") || path === "/api/hubcloud")
    ) {
      if (url.hostname === "st.111477.xyz") {
        if (options.warning)
          return json({
            streams: [
              {
                title:
                  "⚠ Slow down — rate limit reached — st.111477.xyz/slowdown",
                url: "https://st.111477.xyz/slowdown",
              },
            ],
          });
        if (options.rate)
          return route.fulfill({
            status: 429,
            headers: {
              ...headers,
              "Retry-After": "120",
              "Access-Control-Expose-Headers": "Retry-After",
            },
            body: "",
          });
        return json({
          streams: [
            {
              url: "https://cdn.invalid/other.mp4",
              title:
                "Horror.4.2020.2160p.DV.HDR10+.TrueHD.Atmos.7.1.HEVC.mkv [9 GB]",
            },
            {
              url: "https://cdn.invalid/bad.mp4",
              title: "Horror.4.1080p.DTS-HD.MA.5.1.mkv [5 GB]",
            },
          ],
        });
      }
      if (url.hostname === "manifest.desitvhub.eu.org")
        return json({
          streams: [
            {
              url: "https://cdn.invalid/wrong.mp4",
              behaviorHints: { filename: "Other.Title.2020.1080p.mkv" },
            },
            {
              url: "https://cdn.invalid/wrong-year.mp4",
              behaviorHints: { filename: "Horror.4.2000.1080p.mkv" },
            },
            {
              url: "https://cdn.invalid/d.mkv",
              behaviorHints: {
                filename: "Horror.4.2020.1080p.DTS-HD.MA.5.1.mkv",
                videoSize: 4 * 1024 ** 3,
              },
            },
          ],
        });
      if (url.hostname === "4movie.in")
        return json({
          streams: [
            {
              rawUrl: "https://cdn.invalid/a4.mp4",
              quality: "1080p",
              languageName: "English",
              name: "Dual audio",
            },
          ],
        });
      if (url.hostname === "mc.masoko.net")
        return json({
          streams: [
            {
              url: "https://cdn.invalid/good.mp4",
              title: "Horror 4 (2020)",
              name: "WebStreamr 1080p",
              behaviorHints: {
                filename: "Horror.4.2020.1080p.DDP5.1.Atmos.H264.mp4",
              },
            },
            {
              url: "https://cdn.invalid/movie_3840x1600_DOVI_HDR10Plus_TrueHD_Atmos.mkv",
              title: "Dolby Vision edition [12 GB]",
            },
            {
              url: "https://cdn.invalid/hd.mkv",
              name: "720p",
              description: "H.264 · DTS",
            },
            {
              url: "https://cdn.invalid/unknown?tag=DV.Atmos.4K",
              title: "No release tags",
            },
            { url: "https://cdn.invalid/good.mp4", title: "Duplicate" },
          ],
        });
    }
    if (path.includes("/stream/")) return json({ streams: options.streams });
    if (path === "/manifest.json") return json({ resources: ["stream"] });
    if (path.startsWith("/subtitles/"))
      return json({
        subtitles: [
          {
            lang: "eng",
            url: "https://subs.invalid/wrong.vtt",
            subtitleFileName: "Other.Cut.HDTV-ZZ.srt",
          },
          {
            lang: "eng",
            url: "https://subs.invalid/right.vtt",
            subtitleFileName: "Test.Series.1080p.WEB-DL-GRP.srt",
            releaseGroup: "GRP",
          },
          {
            lang: "spa",
            url: "https://subs.invalid/broken.vtt",
            subtitleFileName: "Roto-GRP.srt",
            releaseGroup: "GRP",
          },
          {
            lang: "spa",
            url: "https://subs.invalid/hola.vtt",
            subtitleFileName: "Hola.srt",
          },
        ],
      });
    if (path === "/broken.vtt")
      return route.fulfill({ status: 404, headers, body: "" });
    if (path === "/subs.m3u8")
      return route.fulfill({ headers, body: subsList });
    if (path === "/master.m3u8")
      return route.fulfill({ headers, body: master });
    if (path.endsWith(".vtt"))
      return route.fulfill({
        headers,
        body: vtt(path.slice(1, -4) + " <i>line</i>"),
      });
    if (/^\/(silent|hd|fhd)(\d+\.ts|\.m3u8)$/.test(path))
      return route.fulfill({ headers, body: readFileSync("build" + path) });
    if (/^\/(good|other)\.mp4$/.test(path)) {
      const start = Number(
        route
          .request()
          .headers()
          .range?.match(/bytes=(\d+)/)?.[1] || 0,
      );
      return route.fulfill({
        status: 206,
        contentType: "video/mp4",
        body: bytes.subarray(start),
        headers: {
          ...headers,
          "Accept-Ranges": "bytes",
          "Content-Range": `bytes ${start}-${bytes.length - 1}/${bytes.length}`,
        },
      });
    }
    return route.fulfill({ status: 404, headers, body: "" });
  });
  await page.addInitScript(
    ({ addon, providers, auto, onlyManual }) => {
      if (!localStorage.getItem("cos.options"))
        localStorage.setItem(
          "cos.options",
          JSON.stringify({
            auto,
            addon,
            builtins: providers,
            sourceFlags: onlyManual
              ? { webstreamr: false, desiflix: false }
              : {},
          }),
        );
    },
    {
      addon: options.streams ? "https://addon.invalid" : "",
      providers: !!options.providers,
      auto: options.auto !== false,
      onlyManual: !!options.onlyManual,
    },
  );
  const t = {
    page,
    state,
    key: async (...ks) => {
      for (const k of ks) await page.keyboard.press(k);
    },
    remote: (code) =>
      page.evaluate(
        (c) =>
          document.activeElement.dispatchEvent(
            new KeyboardEvent("keydown", { bubbles: true, keyCode: c }),
          ),
        code,
      ),
    active: () =>
      page.evaluate(() => document.activeElement.getAttribute("aria-label")),
    button: (name) => page.getByRole("button", { name, exact: true }).first(),
    tab: (name) => page.locator(`#rail button[aria-label="${name}"]`).click(),
    shelf: (title) =>
      page.locator(".shelf", {
        has: page.getByRole("heading", { name: title, exact: true }),
      }),
    caption: (text) =>
      page.waitForFunction(
        (x) => document.querySelector(".captions").textContent === x,
        text,
      ),
    started: () =>
      page.waitForFunction(() => {
        const v = document.querySelector("video");
        return v && !v.paused && v.currentTime > 0.1;
      }),
    names: (loc) => loc.locator(".caption").allInnerTexts(),
  };
  try {
    await page.goto(
      pathToFileURL(process.env.TEST_APP || "build/app/index.html").href,
    );
    await page.waitForSelector(".card");
    await body(t);
    assert.deepEqual(state.errors, []);
    if (!options.providers)
      assert(
        !state.requests.some((r) => /111477|desitv|masoko|4movie/.test(r)),
        "disabled providers must never be contacted",
      );
  } catch (e) {
    console.error(
      "Saved data:",
      await page.evaluate(() =>
        Object.keys(localStorage).map(
          (k) =>
            k +
            " " +
            (k === "cos.options" ? "[private]" : localStorage[k].slice(0, 160)),
        ),
      ),
    );
    console.error(
      options.name,
      state.errors,
      await page.evaluate(() => document.body.innerText.slice(0, 700)),
    );
    throw e;
  } finally {
    await context.close();
  }
  console.log("Passed:", options.name);
}
const good = {
  url: "https://cdn.invalid/good.mp4",
  title: "[1 GB]",
  subtitles: [{ lang: "en", url: "https://cdn.invalid/en.vtt" }],
};

const cases = [
  session(
    { name: "remote navigation, sidebar, focus return, pointer" },
    async (t) => {
      await t.key("ArrowDown");
      assert.equal(await t.active(), "Netflix");
      await t.key("ArrowLeft");
      assert.equal(await t.active(), "Home");
      await t.key("ArrowRight");
      assert.equal(await t.active(), "Netflix");
      await t.key("ArrowDown", "ArrowRight", "ArrowRight");
      const opened = await t.active();
      await t.key("Enter");
      await t.page.waitForSelector(".detailCopy");
      await t.remote(461);
      await t.page.waitForSelector(".card");
      assert.equal(await t.active(), opened);
      const box = await t.page.locator(":focus").boundingBox();
      assert(
        box.y > 0 && box.y + box.height < 1080,
        "focused card is on screen",
      );
      const card = t.page.locator(".card").nth(9);
      await card.click();
      await t.page.waitForSelector(".detailCopy");
      await t.button("Play").click();
      await t.page.getByText("No playable sources").waitFor();
      await t.page.getByText(/No source is connected/).waitFor();
    },
  ),
  session(
    { name: "recommendations adapt to ratings, saves and dislikes" },
    async (t) => {
      await t.shelf("Start here").waitFor();
      const before = (await t.names(t.shelf("Start here"))).slice(0, 6);
      assert(
        before.filter((n) => n.startsWith("Horror")).length < 3,
        "neutral start favours rating",
      );
      for (const i of [4, 5]) {
        await t
          .shelf("Popular Movies")
          .locator(`[aria-label="Horror ${i}"]`)
          .click();
        await t.button("More like this").click();
        await t.button("Add to Library").click();
        await t.remote(461);
        await t.page.waitForSelector(".card");
      }
      await t.shelf("Because you liked Horror 5").waitFor();
      const after = await t.names(t.shelf("Recommended for you"));
      const because = await t.names(t.shelf("Because you liked Horror 5"));
      assert(
        because.every((n) => n.startsWith("Horror")),
        because.join(),
      );
      assert(
        !after.includes("Horror 4"),
        "saved titles are not recommended again",
      );
      await t
        .shelf("Popular Movies")
        .locator('[aria-label="Horror 6"]')
        .click();
      await t.button("Not for me").click();
      await t.remote(461);
      await t.page.waitForSelector(".card");
      for (const s of ["Recommended for you", "Because you liked Horror 5"])
        assert(
          !(await t.names(t.shelf(s))).includes("Horror 6"),
          "disliked title is hidden",
        );
      // Distinguish a failed save from a failure to restore after reload.
      await t.page.waitForFunction(() =>
        localStorage.getItem("cos.library")?.includes("Horror 5"),
      );
      await t.page.reload();
      await t.shelf("Recommended for you").waitFor();
      await t.tab("Library");
      await t.page.locator('.card[aria-label="Horror 5"]').waitFor();
    },
  ),
  session({ name: "browse and sort by streaming service" }, async (t) => {
    await t.tab("Providers");
    await t.button("Netflix").click();
    await t.page.waitForSelector(".gridRow");
    const list = () => t.names(t.page.locator(".grid"));
    await t.button("Newest").click();
    await t.page.waitForSelector(".gridRow");
    assert.equal((await list())[0], "Fresh One");
    await t.button("Top Rated").click();
    await t.page.waitForSelector(".gridRow");
    assert.equal((await list()).pop(), "Horror 2", "lowest rated last");
    await t.button("Series").click();
    await t.page.locator('.gridRow [aria-label="Test series"]').waitFor();
    assert.equal(await t.active(), "Series");
    await t.page.locator('.gridRow [aria-label="Test series"]').click();
    await t.page.getByText("Streaming on Netflix").waitFor();
    await t.remote(461);
    await t.page.waitForSelector(".gridRow");
    assert.equal(await t.active(), "Test series");
    await t.remote(461);
    assert.equal(await t.active(), "Netflix");
  }),
  session(
    {
      name: "episodes, fallback, seek, captions, resume, next episode",
      streams: [
        { url: "https://cdn.invalid/bad.mp4", title: "[0.5 GB]" },
        good,
      ],
    },
    async (t) => {
      await t
        .shelf("Popular Series")
        .locator('[aria-label="Test series"]')
        .click();
      await t.page.waitForSelector(".episode");
      assert.equal(await t.active(), "Play S1 E1");
      await t.key("ArrowDown", "ArrowRight", "Enter");
      await t.page
        .locator(".episode", { hasText: "Part 2.1" })
        .first()
        .waitFor();
      await t.key("ArrowDown");
      for (let i = 0; i < 12; i++) await t.key("ArrowRight");
      assert.match(await t.active(), /E12/);
      await t.page.waitForTimeout(400);
      const box = await t.page.locator(":focus").boundingBox();
      assert(
        box.x >= 0 && box.x + box.width <= 1925,
        "last episode is on screen",
      );
      await t.button("Season 1").click();
      await t.page.locator(".episode").first().click();
      await t.started();
      assert(t.state.requests.includes("cdn.invalid/bad.mp4"));
      await t.remote(19);
      assert(await t.page.locator("video").evaluate((v) => v.paused));
      await t.key("ArrowUp", "ArrowRight");
      await t.page.waitForFunction(
        () => document.querySelector("video").currentTime > 9,
      );
      await t.button("Subtitles").click();
      assert.equal(await t.active(), "Off");
      await t.key("ArrowDown", "Enter");
      await t.caption("en line");
      await t.remote(461);
      assert.equal(await t.active(), "Subtitles");
      await t.remote(461);
      await t.page.getByRole("button", { name: /^Resume S1 E1/ }).click();
      await t.started();
      assert(
        (await t.page.locator("video").evaluate((v) => v.currentTime)) > 9,
      );
      await t.page.locator("video").evaluate((v) => (v.currentTime = 44.5));
      await t.page.locator(".playingTitle", { hasText: "Part 1.2" }).waitFor();
      await t.started();
      await t.remote(413);
      await t.remote(461);
      await t.shelf("Continue Watching").getByText("S1 E2").waitFor();
    },
  ),
  session(
    {
      name: "subtitle panel: best match, style, timing, broken file, remembered language",
      streams: [
        {
          url: "https://cdn.invalid/good.mp4",
          title: "Test.Series.1080p.WEB-DL-GRP [2 GB]",
        },
      ],
    },
    async (t) => {
      const open = async () => {
        await t
          .shelf("Popular Series")
          .locator('[aria-label="Test series"]')
          .click();
        await t.page.waitForSelector(".episode");
        await t.page.locator(".episode").first().click();
        await t.started();
      };
      await open();
      await t.button("Subtitles").click();
      await t.page.locator('[data-key="l-eng"]').waitFor();
      await t.key("ArrowDown");
      assert.equal(await t.active(), "English");
      assert.match(
        await t.page
          .locator(".column")
          .nth(1)
          .locator(".option")
          .first()
          .innerText(),
        /WEB-DL-GRP[^]*Best match/,
      );
      await t.key("Enter");
      await t.caption("right line");
      assert.equal(await t.page.locator(".captions i").innerText(), "line");
      assert(
        !(await t.page.locator("video").evaluate((v) => v.paused)),
        "video keeps playing behind the panel",
      );
      if (shots) await t.page.waitForTimeout(400);
      if (shots) await t.page.screenshot({ path: shots + "/subs.png" });
      await t.key("ArrowRight", "ArrowDown", "Enter");
      await t.caption("wrong line");
      await t.key("ArrowRight");
      assert.equal(await t.active(), "Timing down");
      await t.key("ArrowRight", "Enter");
      await t.page.getByText("+0.25 s").waitFor();
      assert.equal(await t.active(), "Timing up");
      await t.key("ArrowDown", "Enter");
      await t.page.waitForSelector(".captions.size2");
      await t.key("ArrowLeft", "ArrowLeft", "ArrowLeft");
      assert.equal(await t.active(), "English");
      await t.page.locator('[data-key="l-spa"]').click();
      await t.caption("hola line");
      await t.remote(461);
      await t.remote(461);
      await t.page.waitForSelector(".detailCopy");
      await t.remote(461);
      await t.page.waitForSelector(".card");
      await open();
      await t.caption("hola line");
      await t.button("Subtitles").click();
      await t.button("Off").click();
      await t.caption("");
    },
  ),
  session(
    {
      name: "PenguPlay: masked setup, individual labels, filtering and disconnect",
      providers: true,
      onlyManual: true,
      auto: false,
      streams: [],
    },
    async (t) => {
      await t.tab("Settings");
      await t.button("Stream sources").click();
      await t.button("PenguPlay").click();
      const input = t.page.getByLabel("PenguPlay add-on URL");
      assert.equal(await input.getAttribute("type"), "password");
      await input.fill("https://pengu.uk.invalid/private/manifest.json");
      await t.button("Connect PenguPlay").click();
      await t.page.getByText(/^Use Copy Addon URL/).waitFor();
      assert(!t.state.requests.some((u) => u.includes("pengu.uk")));
      await input.fill("stremio://pengu.uk/test-config/manifest.json");
      await t.button("Connect PenguPlay").click();
      await t.page
        .getByText(/PenguPlay +· +On/)
        .first()
        .waitFor();
      await t.remote(461);
      await t.page.reload();
      await t
        .shelf("Popular Movies")
        .locator('[aria-label="Horror 4"]')
        .click();
      await t.button("Play").click();
      const list = t.page.locator("#modal .choice", {
        hasText: "PenguPlay · ",
      });
      await list.first().waitFor();
      assert.equal(await list.count(), 2);
      assert.match(
        await list.allInnerTexts().then((a) => a.join(" ")),
        /PenguPlay · Cinejoy/,
      );
      assert.equal(
        await list
          .filter({ hasText: "Arctic" })
          .locator(".formatMarks")
          .getAttribute("aria-label"),
        "4K, Dolby Vision, Dolby Atmos",
      );
      assert(
        t.state.requests.includes(
          "pengu.uk/test-config/stream/movie/tt204.json",
        ),
      );
      assert(
        t.state.requests.includes("addon.invalid/stream/movie/tt204.json"),
      );
      assert(
        !(await t.page.locator("body").innerText()).includes("test-config"),
      );
      await list.filter({ hasText: "Cinejoy" }).click();
      await t.started();
      await t.remote(413);
      await t.remote(461);
      await t.tab("Settings");
      await t.button("Stream sources").click();
      await t.button("PenguPlay").click();
      assert.equal(await input.inputValue(), "");
      await t.button("Turn off PenguPlay").click();
      await t.button("PenguPlay").click();
      await t.button("Disconnect PenguPlay").click();
      const prefs = await t.page.evaluate(() =>
        JSON.parse(localStorage.getItem("cos.options")),
      );
      assert(!prefs.pengu);
      assert.equal(prefs.addon, "https://addon.invalid");
    },
  ),
  session(
    {
      name: "PenguPlay: sign-in response is never played",
      providers: true,
      onlyManual: true,
      expired: true,
    },
    async (t) => {
      await t.tab("Settings");
      await t.button("Stream sources").click();
      await t.button("PenguPlay").click();
      await t.page
        .getByLabel("PenguPlay add-on URL")
        .fill("https://pengu.uk/test-config/manifest.json");
      await t.button("Connect PenguPlay").click();
      await t.page
        .getByText(/PenguPlay +· +On/)
        .first()
        .waitFor();
      await t.remote(461);
      await t.tab("Home");
      await t
        .shelf("Popular Movies")
        .locator('[aria-label="Horror 4"]')
        .click();
      await t.button("Play").click();
      await t.page
        .locator("#modal")
        .getByText(/Sign in again at pengu.uk/)
        .waitFor();
      assert(!t.state.requests.some((a) => a.includes("signin.mp4")));
      assert.equal(await t.page.locator("video").count(), 0);
    },
  ),
  session(
    {
      name: "111477 scrubbing: one jump per burst, paused and slow seeks",
      providers: true,
      onlyManual: true,
    },
    async (t) => {
      await t
        .shelf("Popular Movies")
        .locator('[aria-label="Horror 4"]')
        .click();
      await t.button("Play").click();
      await t.button("Check 111477").click();
      await t.page.locator("#modal .choice", { hasText: "2160p" }).click();
      await t.started();
      await t.page.waitForSelector(".opening", { state: "hidden" });
      await t.remote(19);
      const video = t.page.locator("video");
      // Count actual requests to the media element, independently of Chrome's cache.
      await video.evaluate((v) => {
        const prop = Object.getOwnPropertyDescriptor(
          HTMLMediaElement.prototype,
          "currentTime",
        );
        v.jumps = [];
        Object.defineProperty(v, "currentTime", {
          get() {
            return prop.get.call(v);
          },
          set(n) {
            this.jumps.push(n);
            prop.set.call(v, n);
          },
        });
      });
      const jumps = () => video.evaluate((v) => v.jumps);
      const settled = async (n) =>
        t.page.waitForFunction((count) => {
          const v = document.querySelector("video");
          return v?.jumps?.length === count && !v.seeking;
        }, n);
      await t.button("Seek").focus();
      await t.key("ArrowRight", "ArrowRight", "ArrowRight", "ArrowLeft");
      assert.deepEqual(
        await jumps(),
        [],
        "taps must preview without making individual range requests",
      );
      assert.match(await t.page.locator(".time").first().innerText(), /00:2\d/);
      await settled(1);
      assert(
        await video.evaluate(
          (v) => v.paused && v.currentTime >= 20 && v.currentTime < 23,
        ),
      );
      await t.page.keyboard.down("ArrowLeft");
      await t.page.waitForTimeout(460);
      await t.page.keyboard.down("ArrowLeft");
      assert.equal((await jumps()).length, 1);
      await t.page.keyboard.up("ArrowLeft");
      await settled(2);
      assert(await video.evaluate((v) => v.currentTime < 3));
      await t.button("Forward 10 seconds").click();
      await t.button("Forward 10 seconds").click();
      await settled(3);
      assert(
        await video.evaluate((v) => v.currentTime >= 20 && v.currentTime < 23),
      );
      await t.button("Seek").click({ position: { x: 200, y: 15 } });
      await settled(4);
      assert(
        await video.evaluate((v) => v.currentTime > 2 && v.currentTime < 9),
      );
      await t.remote(415);
      await t.started();
      // Emulate a slow range fetch across the previous 20-second stall limit.
      await video.evaluate((v) => {
        Object.defineProperty(v, "seeking", {
          get: () => true,
          configurable: true,
        });
      });
      await t.remote(417);
      await t.page.waitForFunction(
        () => document.querySelector("video").jumps.length === 5,
      );
      await t.page.evaluate(() => {
        const original = Date.now;
        Date.now = () => original() + 26000;
      });
      await t.page.waitForTimeout(750);
      assert.equal(
        await video.count(),
        1,
        "a slow seek should keep the selected link",
      );
      await t.page
        .getByText(/Seeking to /)
        .first()
        .waitFor();
      await video.evaluate((v) => delete v.seeking);
      await t.page.waitForSelector(".opening", { state: "hidden" });
      await t.remote(412);
      await t.remote(413);
      await t.page.waitForTimeout(900);
      assert.equal(await video.count(), 0);
      assert.equal(
        t.state.requests.filter((a) => a.includes("111477")).length,
        1,
      );
    },
  ),
  session(
    {
      name: "111477 snapback: verify landing and bound correction",
      providers: true,
      onlyManual: true,
    },
    async (t) => {
      await t
        .shelf("Popular Movies")
        .locator('[aria-label="Horror 4"]')
        .click();
      await t.button("Play").click();
      await t.button("Check 111477").click();
      await t.page.locator("#modal .choice", { hasText: "2160p" }).click();
      await t.started();
      await t.page.waitForSelector(".opening", { state: "hidden" });
      const video = t.page.locator("video");
      await video.evaluate((v) => {
        const prop = Object.getOwnPropertyDescriptor(
          HTMLMediaElement.prototype,
          "currentTime",
        );
        v.jumps = [];
        Object.defineProperty(v, "currentTime", {
          get() {
            return prop.get.call(v);
          },
          set(n) {
            this.jumps.push(n);
            if (this.jumps.length === 1) {
              // A range reopen reports fresh metadata and returns to the old time.
              const old = prop.get.call(v);
              prop.set.call(v, n);
              this.dispatchEvent(new Event("waiting"));
              setTimeout(() => {
                this.dispatchEvent(new Event("loadedmetadata"));
                prop.set.call(v, old);
              }, 250);
            } else if (this.jumps.length === 2) prop.set.call(v, n);
            // Reject subsequent attempts so we can test the error and retry cap.
          },
        });
      });
      const jumps = () => video.evaluate((v) => v.jumps);
      await t.button("Seek").focus();
      await t.key("ArrowRight", "ArrowRight");
      await t.page.waitForFunction(
        () =>
          document.querySelector("video")?.currentTime >= 20 &&
          document.querySelector("video").jumps.length >= 2,
      );
      let targets = await jumps();
      assert.equal(targets.length, 2);
      assert.equal(targets[0], targets[1]);
      await t.page.waitForTimeout(1700);
      assert.equal((await jumps()).length, 2);
      await t.remote(19);
      await t.button("Back 10 seconds").click();
      await t.page.getByText(/couldn't seek there/).waitFor();
      targets = await jumps();
      assert.equal(targets.length, 4);
      assert.equal(targets[2], targets[3]);
      assert(await video.evaluate((v) => v.paused && v.currentTime >= 20));
      assert.equal(
        t.state.requests.filter((a) => a.includes("111477")).length,
        1,
      );
      assert(!t.state.requests.some((a) => a.includes("bad.mp4")));
    },
  ),
  session(
    { name: "providers: quality badges and manual 111477", providers: true },
    async (t) => {
      await t
        .shelf("Popular Movies")
        .locator('[aria-label="Horror 4"]')
        .click();
      await t.button("Play").click();
      await t.started();
      await t.button("Quality").click();
      const manual = () => t.state.requests.filter((a) => a.includes("111477"));
      assert.equal(manual().length, 0);
      const panel = t.page.locator(".column.broad");
      const marks = panel.locator(".formatMarks");
      await t.page.waitForFunction(
        () => document.querySelectorAll(".broad .formatMarks").length >= 4,
      );
      const labels = await marks.evaluateAll((els) =>
        els.map((e) => e.getAttribute("aria-label")),
      );
      assert(
        labels.includes("4K, Dolby Vision, HDR10+, Dolby Atmos, Dolby TrueHD"),
        labels,
      );
      assert(labels.includes("FHD, DTS"), labels);
      assert(labels.includes("FHD, Dolby Atmos, Dolby Digital Plus"), labels);
      assert(labels.includes("HD, DTS"), labels);
      assert.equal(await panel.locator("[data-key^=s]").count(), 5);
      assert.equal(
        await panel
          .locator(".option", { hasText: "No release tags" })
          .locator(".formatMarks")
          .count(),
        0,
      );
      assert(!(await panel.innerText()).includes("Other.Title"));
      await t.page.waitForFunction(() =>
        [...document.querySelectorAll(".formatLogo")].every(
          (i) => i.naturalWidth > 0,
        ),
      );
      assert(
        await marks.evaluateAll((els) =>
          els.every((e) => e.scrollWidth <= e.clientWidth + 1),
        ),
      );
      if (shots) {
        await t.page.waitForTimeout(380);
        await t.page.screenshot({ path: shots + "/sources.png" });
      }
      await t.button("Check 111477").click();
      await t.page.locator("#modal .formatMarks").first().waitFor();
      assert.equal(manual().length, 1);
      assert(manual()[0].endsWith("/stream/movie/tt204.json"));
      assert.match(
        Buffer.from(manual()[0].split("/")[2], "base64url").toString(),
        /::limit=2$/,
      );
      assert.equal(
        t.state.requests.filter((a) => a.includes("/other.mp4")).length,
        0,
      );
      await t.remote(461);
      await t.button("Check 111477").click();
      await t.page.locator("#modal .formatMarks").first().waitFor();
      assert.equal(manual().length, 1);
      await t.page.locator("#modal .choice", { hasText: "2160p" }).click();
      await t.page.waitForFunction(() =>
        document.querySelector("video")?.src.endsWith("/other.mp4"),
      );
      await t.started();
      await t.button("Quality").click();
      await t.button("Check 111477").click();
      await t.page.locator("#modal .choice", { hasText: "1080p" }).click();
      await t.page.getByText("Please wait for 111477").waitFor();
      assert(!t.state.requests.some((u) => u.includes("bad.mp4")));
      assert.equal(manual().length, 1);
    },
  ),
  session(
    {
      name: "providers: 429 countdown, no retries and persisted backoff",
      providers: true,
      rate: true,
      onlyManual: true,
    },
    async (t) => {
      const play = async () => {
        await t
          .shelf("Popular Movies")
          .locator('[aria-label="Horror 4"]')
          .click();
        await t.button("Play").click();
        await t.button("Check 111477").click();
        await t.page.getByText("111477 rate limited").waitFor();
      };
      await play();
      assert.match(
        await t.page.locator("#modal .sub").first().innerText(),
        /2:00|1:5/,
      );
      if (shots) await t.page.screenshot({ path: shots + "/limit.png" });
      await t.page.reload();
      await play();
      assert.equal(
        t.state.requests.filter((a) => a.includes("111477")).length,
        1,
      );
      await t.page.evaluate(() => {
        const now = Date.now();
        Date.now = () => now + 121000;
      });
      await t.button("Try again").waitFor();
      assert.equal(
        t.state.requests.filter((a) => a.includes("111477")).length,
        1,
      );
      await t.remote(461);
      await t.remote(461);
    },
  ),
  session(
    {
      name: "providers: proxy quota warning inside HTTP 200",
      providers: true,
      warning: true,
      onlyManual: true,
    },
    async (t) => {
      await t
        .shelf("Popular Movies")
        .locator('[aria-label="Horror 4"]')
        .click();
      await t.button("Play").click();
      await t.button("Check 111477").click();
      await t.page.getByText("111477 rate limited").waitFor();
      assert.match(
        await t.page.locator("#modal .sub").first().innerText(),
        /5:00|4:5/,
      );
      await t.button("Other sources").click();
      await t.button("Check 111477").click();
      await t.page.getByText("111477 rate limited").waitFor();
      assert.equal(
        t.state.requests.filter((a) => a.includes("111477")).length,
        1,
      );
      assert.equal(await t.page.locator("video").count(), 0);
    },
  ),
  session(
    {
      name: "providers: local quota, series lookup and failed playback",
      providers: true,
      onlyManual: true,
    },
    async (t) => {
      await t.page.evaluate(() =>
        localStorage.setItem(
          "cos.a11.wait",
          JSON.stringify({ fullAt: Date.now() + 48 * 300000 }),
        ),
      );
      await t.page.reload();
      await t
        .shelf("Popular Series")
        .locator('[aria-label="Test series"]')
        .click();
      await t.button("Play S1 E1").click();
      await t.button("Check 111477").click();
      await t.page.getByText("Please wait for 111477").waitFor();
      assert(!t.state.requests.some((u) => u.includes("111477")));
      await t.page.evaluate(() => {
        const now = Date.now();
        Date.now = () => now + 601000;
      });
      await t.button("Try again").click();
      await t.page.locator("#modal .choice", { hasText: "1080p" }).click();
      await t.page.getByText("111477 may be busy").waitFor();
      assert(
        t.state.requests.some((u) =>
          u.endsWith("/stream/series/tt500:1:1.json"),
        ),
      );
      assert(!t.state.requests.some((u) => u.endsWith("other.mp4")));
      await t.button("Other sources").click();
      await t.button("Check 111477").click();
      await t.page.locator("#modal .choice", { hasText: "2160p" }).click();
      await t.page.getByText("Please wait for 111477").waitFor();
      assert(!t.state.requests.some((u) => u.endsWith("other.mp4")));
      assert.equal(
        t.state.requests.filter((a) => a.includes("111477")).length,
        1,
      );
    },
  ),
  session(
    {
      name: "providers: settings persistence and picker with autoplay off",
      providers: true,
      auto: false,
    },
    async (t) => {
      await t.tab("Settings");
      await t.button("Stream sources").click();
      await t.button("4Movies").click();
      await t.button("111477").click();
      await t.remote(461);
      await t.page.reload();
      await t
        .shelf("Popular Movies")
        .locator('[aria-label="Horror 4"]')
        .click();
      await t.button("Play").click();
      await t.page.locator("#modal .choice", { hasText: "4Movies" }).waitFor();
      assert.equal(await t.button("Check 111477").count(), 0);
      assert.equal(await t.page.locator("#modal .formatMarks").count(), 5);
      assert.equal(await t.page.locator("video").count(), 0);
      assert(t.state.requests.includes("4movie.in/api/hubcloud"));
      assert(!t.state.requests.some((a) => a.includes("111477")));
    },
  ),
  session(
    {
      name: "quality panel: adaptive levels, other sources, built-in subtitles",
      streams: [
        { url: "https://cdn.invalid/master.m3u8", name: "Adaptive" },
        {
          url: "https://cdn.invalid/good.mp4",
          name: "Addon\n4K",
          title: "Test HDR [9 GB]",
        },
        {
          url: "https://cdn.invalid/other.mp4",
          name: "Addon",
          title: "Test 480p [0.4 GB]",
        },
      ],
    },
    async (t) => {
      await t
        .shelf("Popular Movies")
        .locator('[aria-label="Horror 4"]')
        .click();
      await t.button("Play").click();
      await t.started();
      const value = (name) => t.button(name).locator(".value").innerText();
      await t.page.waitForFunction(() =>
        /^Auto \d+p$/.test(
          document.querySelector('[aria-label="Quality"] .value').textContent,
        ),
      );
      if (shots) await t.page.waitForTimeout(1200);
      if (shots) await t.page.screenshot({ path: shots + "/controls.png" });
      await t.button("Quality").click();
      assert.equal(await t.active(), "Auto");
      const titles = await t.page
        .locator(".column")
        .first()
        .locator(".option")
        .evaluateAll((l) => l.map((e) => e.getAttribute("aria-label")));
      assert.deepEqual(titles, ["Auto", "4K", "1080p", "720p", "480p"]);
      if (shots) await t.page.waitForTimeout(400);
      if (shots) await t.page.screenshot({ path: shots + "/quality.png" });
      for (const [name, width] of [
        ["720p", 1280],
        ["1080p", 1920],
      ]) {
        await t.page
          .locator(".column")
          .first()
          .getByRole("button", { name, exact: true })
          .click();
        await t.page.waitForFunction(
          (w) => document.querySelector("video").videoWidth === w,
          width,
        );
        await t.page.waitForFunction(
          (n) =>
            document
              .querySelector(".narrow .on")
              ?.getAttribute("aria-label") === n,
          name,
        );
      }
      await t.remote(461);
      assert.equal(await value("Quality"), "1080p");
      await t.button("Subtitles").click();
      await t.page.locator('[data-key="l-eng"]').click();
      await t.caption("hls line");
      await t.remote(461);
      const at = await t.page
        .locator("video")
        .evaluate((v) => (v.currentTime = 12));
      await t.page.waitForTimeout(400);
      await t.button("Quality").click();
      await t.button("4K").click();
      await t.page.waitForFunction(() =>
        document.querySelector("video")?.src.endsWith("good.mp4"),
      );
      await t.started();
      assert(
        (await t.page.locator("video").evaluate((v) => v.currentTime)) >=
          at - 1,
        "keeps the position",
      );
      await t.caption("right line").catch(() => t.caption("wrong line"));
      assert.equal(
        await t.page.evaluate(
          () => JSON.parse(localStorage.getItem("cos.options")).quality,
        ),
        2160,
      );
    },
  ),
  session(
    { name: "search, URL validation, MP4, HLS, local test, add-on, offline" },
    async (t) => {
      await t.tab("Search");
      await t.page.locator("input").fill("test");
      await t.key("Enter");
      await t.page
        .locator('.results .card[aria-label="Test series"]')
        .first()
        .waitFor();
      await t.tab("Settings");
      const openURL = async (url) => {
        await t.button("Open video URL").click();
        await t.page.locator(".url").fill(url);
        await t.key("Enter");
      };
      await openURL("javascript:alert(1)");
      await t.page.getByText("Enter a valid HTTP or HTTPS URL.").waitFor();
      await t.remote(461);
      for (const file of ["good.mp4", "silent.m3u8"]) {
        await openURL("https://cdn.invalid/" + file);
        await t.started();
        await t.remote(461);
      }
      await t.button("Test playback").click();
      await t.started();
      await t.remote(461);
      await t.button("Stream add-on").click();
      await t.page.locator(".url").fill("https://addon.invalid/manifest.json");
      await t.key("Enter");
      await t.page.getByText("addon.invalid", { exact: true }).waitFor();
      t.state.offline = true;
      await t.page.reload();
      await t.button("Try again").waitFor();
      t.state.offline = false;
      await t.button("Try again").click();
      await t.page.waitForSelector(".card");
    },
  ),
];
const results = [];
while (cases.length)
  results.push(
    ...(await Promise.allSettled(cases.splice(0, 3).map((run) => run()))),
  );
await browser.close();
const failed = results.filter((r) => r.status === "rejected");
failed.forEach((f) => console.error(f.reason));
process.exitCode = failed.length ? 1 : 0;
