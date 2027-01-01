// Over-the-air updates: install, tampering, wrong key, rollback, reinstall notice.
import { chromium } from "playwright-core";
import { pathToFileURL } from "node:url";
import { readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import nacl from "tweetnacl";
import { build } from "./build.mjs";
import { makeUpdate } from "./scripts/shell.mjs";
const keys = nacl.sign.keyPair();
const shared = {
  url: "https://updates.invalid/update.json",
  key: Buffer.from(keys.publicKey).toString("base64"),
  shell: 1,
};
const dir = await build("build/update-old", { ...shared, version: "1.0.0" });
const next = await build("build/update-new", { ...shared, version: "1.0.1" });
writeFileSync(
  next + "/style.css",
  readFileSync(next + "/style.css", "utf8") +
    "\n#rail{outline:3px solid rgb(1, 2, 3)}",
);
const update = (version, extra = {}) =>
  makeUpdate({
    dir: next,
    version,
    shell: 1,
    assets: {},
    secret: keys.secretKey,
    ...extra,
  });
const good = update("1.0.1");
const alter = (change) => {
  const u = JSON.parse(good);
  change(u);
  return JSON.stringify(u);
};
const broken = (js, version) => {
  writeFileSync(next + "/main.js", js);
  return update(version);
};

const browser = await chromium.launch({
  channel: process.env.CHROME_CHANNEL || "chrome",
  headless: true,
});
async function check(name, body) {
  const context = await browser.newContext({
    viewport: { width: 1920, height: 1080 },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const server = { file: null };
  await page.route(/^https?:/, (route) => {
    const headers = { "Access-Control-Allow-Origin": "*" };
    if (!route.request().url().startsWith(shared.url)) return route.abort();
    return server.file
      ? route.fulfill({ headers, body: server.file })
      : route.fulfill({ status: 404, headers, body: "" });
  });
  await page.goto(pathToFileURL(dir + "/index.html").href);
  const t = {
    page,
    server,
    version: () => page.evaluate(() => window.cosUpdate.version),
    check: (file) => {
      server.file = file;
      return page.evaluate(() => window.cosUpdate.check());
    },
    started: () =>
      page.waitForFunction(
        () =>
          document.querySelector("#rail button") &&
          localStorage.getItem("cos.updateTries") === null,
      ),
  };
  await t.started();
  try {
    await body(t);
  } finally {
    await context.close();
  }
  console.log("Passed:", name);
}
const results = await Promise.allSettled([
  check("update installs from Settings and keeps user data", async (t) => {
    assert.equal(await t.check(null), "none");
    await t.page.evaluate(() =>
      localStorage.setItem(
        "cos.library",
        '{"x":{"id":"x","name":"Kept","type":"movie"}}',
      ),
    );
    await t.page.locator('#rail [aria-label="Settings"]').click();
    await t.page.getByText(/Update feed unavailable/).waitFor();
    t.server.file = good;
    await t.page.getByRole("button", { name: "App updates" }).click();
    await t.page.getByText("Restart to update to 1.0.1").waitFor();
    await t.page.getByRole("button", { name: "App updates" }).click();
    await t.page.waitForFunction(() => window.cosUpdate?.version === "1.0.1");
    await t.started();
    assert.match(
      await t.page
        .locator("#rail")
        .evaluate((e) => getComputedStyle(e).outlineColor),
      /1, 2, 3/,
    );
    await t.page.locator('#rail [aria-label="Library"]').click();
    await t.page.getByText("Kept").first().waitFor();
    assert.equal(await t.check(good), "current");
    await t.page.reload();
    await t.started();
    assert.equal(await t.version(), "1.0.1");
  }),
  check("tampered, foreign and older updates are refused", async (t) => {
    assert.equal(
      await t.check(alter((u) => (u.body = u.body.replace("1.0.1", "1.0.2")))),
      "invalid",
    );
    assert.equal(
      await t.check(update("1.0.1", { secret: nacl.sign.keyPair().secretKey })),
      "invalid",
    );
    assert.equal(await t.check(update("0.9.0")), "current");
    assert.equal(await t.check("<html>not json"), "offline");
    assert.equal(await t.check(update("2.0.0", { shell: 2 })), "reinstall");
    await t.page.reload();
    await t.started();
    assert.equal(await t.version(), "1.0.0");
  }),
  ...[
    ["crashes", 'throw Error("boom")', "1.0.5", 1],
    ["hangs blank", "/* never starts */", "1.0.6", 3],
  ].map(([how, js, version, reloads]) => {
    const file = broken(js, version);
    return check("an update that " + how + " is undone", async (t) => {
      assert.equal(await t.check(file), "ready");
      for (let i = 0; i < reloads; i++) {
        await t.page.reload();
        await t.page.waitForTimeout(500);
      }
      await t.started();
      assert.equal(await t.version(), "1.0.0");
      assert.equal(await t.check(file), "failed");
      assert.equal(await t.check(good.replace(/1\.0\.1/, "1.0.1")), "ready");
    });
  }),
]);
await browser.close();
const failed = results.filter((r) => r.status === "rejected");
failed.forEach((f) => console.error(f.reason));
process.exitCode = failed.length ? 1 : 0;
