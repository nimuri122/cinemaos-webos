export const byId = (id) => document.getElementById(id);
export const page = byId("page"),
  rail = byId("rail"),
  player = byId("player"),
  modal = byId("modal");
export function node(tag, cls = "", ...children) {
  const el = document.createElement(tag);
  el.className = cls;
  el.append(
    ...children.filter((c) => c !== null && c !== undefined && c !== false),
  );
  return el;
}
export const div = (cls, ...content) => node("div", cls, ...content);
export const row = (...content) => div("row", ...content);
export function btn(label, action, cls = "", ...children) {
  const el = node("button", cls, ...(children.length ? children : [label]));
  el.setAttribute("aria-label", label);
  el.onclick = action;
  return el;
}
export function image(url, cls = "") {
  const img = node("img", cls);
  img.alt = "";
  img.onerror = () => (img.hidden = true);
  // An update can carry pictures the installed package does not have.
  if (url) img.src = window.cosUpdate?.assets[url] || url;
  else img.hidden = true;
  return img;
}
const outlines = {
  plus: "M12 4v16M4 12h16",
  check: "m4 12 5 5L20 6",
  info: "M12 11v6M12 7v.1M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0",
  left: "m15 5-7 7 7 7",
  right: "m9 5 7 7-7 7",
  back: "M20 12H4m7-7-7 7 7 7",
  close: "M5 5l14 14M19 5 5 19",
  down: "m5 9 7 7 7-7",
  up: "M7 11v9H4v-9zm0 0 4-8a2.500 2.500 0 0 1 2.500 3L13 9h5.500a2 2 0 0 1 2 2.400l-1.300 7a2 2 0 0 1-2 1.600H7",
  dislike:
    "M17 13V4h3v9zm0 0-4 8a2.500 2.500 0 0 1-2.500-3L11 15H5.500a2 2 0 0 1-2-2.400l1.300-7a2 2 0 0 1 2-1.600H17",
  watched:
    "m8 12.500 2.700 2.700L16.500 9.500M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0",
};
export function icon(name) {
  if (!outlines[name]) return image("assets/" + name + ".svg", "icon");
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", "icon");
  svg.innerHTML =
    '<path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="' +
    outlines[name] +
    '"/>';
  return svg;
}
export function focus(el) {
  if (!el) return;
  el.focus({ preventScroll: true });
  reveal(el);
}
function reveal(el) {
  const track = el.closest(".track");
  if (track) {
    let x = Number(track.dataset.shift || 0);
    const left = el.offsetLeft,
      right = left + el.offsetWidth;
    if (left < x) x = left;
    if (right > x + track.clientWidth) x = right - track.clientWidth;
    track.dataset.shift = x;
    track.style.transform = "translate3d(" + -x + "px,0,0)";
  }
  const list = el.closest(".list");
  if (list) {
    const y = el.getBoundingClientRect(),
      box = list.getBoundingClientRect();
    if (y.top < box.top + 10) list.scrollTop += y.top - box.top - 10;
    if (y.bottom > box.bottom - 10)
      list.scrollTop += y.bottom - box.bottom + 10;
  }
  if (!page.contains(el)) return;
  const block = el.closest("[data-block]");
  if (!block) {
    page.scrollTop = 0;
    return;
  }
  let top = 0;
  for (let n = block; n && n !== page; n = n.offsetParent) top += n.offsetTop;
  const height = block.offsetHeight;
  // Shelves rest at a fixed line; list and grid rows only move when needed.
  if (block.dataset.block === "shelf")
    page.scrollTop = Math.max(0, top - Math.max(70, (1080 - height) * 0.42));
  else if (top < page.scrollTop + 170) page.scrollTop = Math.max(0, top - 330);
  else if (top + height > page.scrollTop + 1020)
    page.scrollTop = top + height - 1020;
}
document.addEventListener("focusin", (e) => reveal(e.target));
const controls = (r) =>
  [...r.querySelectorAll("button:not(:disabled),input")].filter(
    (el) => el.offsetWidth,
  );
// Pointer (Magic Remote): focusing on press would scroll the page and move the
// button away before the click completes, so leave focus to the click handler.
document.addEventListener("mousedown", (e) => {
  if (e.target.closest("button")) e.preventDefault();
});
let lastContent;
export function enterContent() {
  const first = controls(page).find((el) => el.closest(".row"));
  focus(lastContent?.isConnected ? lastContent : first);
}
export function navigate(code) {
  const el = document.activeElement;
  if (modal.hidden && player.hidden && rail.contains(el)) {
    const items = controls(rail);
    if (code === 39) enterContent();
    else if (code !== 37)
      focus(items[items.indexOf(el) + (code === 38 ? -1 : 1)]);
    return;
  }
  const root = !modal.hidden ? modal : !player.hidden ? player : page;
  const rows = [...root.querySelectorAll(".row")]
    .map(controls)
    .filter((r) => r.length);
  const i = rows.findIndex((r) => r.includes(el));
  if (i < 0) {
    focus(rows[0]?.[0] || (root === page && rail.querySelector(".current")));
    return;
  }
  const j = rows[i].indexOf(el);
  if (code === 37 || code === 39) {
    const target = rows[i][j + (code === 37 ? -1 : 1)];
    if (target) focus(target);
    else if (code === 37 && root === page && !rail.hidden) {
      lastContent = el;
      focus(rail.querySelector(".current"));
    }
    return;
  }
  const next = rows[i + (code === 38 ? -1 : 1)];
  if (!next) return;
  // Each shelf remembers where it was left, as the desktop focus engine does.
  const kept = next.find((b) => b === next[0].closest(".track")?.last);
  if (kept) return focus(kept);
  const middle = (b) => {
    const r = b.getBoundingClientRect();
    return r.left + r.width / 2;
  };
  const d = (b) => Math.abs(middle(b) - middle(el));
  focus(next.reduce((a, b) => (d(a) <= d(b) ? a : b)));
}
document.addEventListener("focusin", (e) => {
  const track = e.target.closest(".track");
  if (track) track.last = e.target;
});
let previous, cancel;
export function dismiss() {
  if (modal.hidden) return;
  modal.hidden = true;
  modal.textContent = "";
  const target = previous;
  previous = null;
  cancel = null;
  if (target?.isConnected) focus(target);
}
export function closeModal() {
  const fn = cancel;
  dismiss();
  fn?.();
}
export function dialog(title, content, onCancel, initial) {
  if (modal.hidden) previous = document.activeElement;
  cancel = onCancel;
  modal.hidden = false;
  modal.textContent = "";
  const close = btn("Close", closeModal, "round", icon("close"));
  modal.append(
    div("panel", row(node("h2", "", title), close), div("list", ...content)),
  );
  focus(initial || modal.querySelector(".list button,.list input") || close);
}
export function choice(label, fn, sub = "", selected = false) {
  return row(
    btn(
      label,
      fn,
      "choice" + (selected ? " selected" : ""),
      div("choiceTitle", label),
      sub ? div("sub", sub) : null,
    ),
  );
}
let notice;
export function toast(text) {
  const t = byId("toast");
  t.hidden = false;
  t.textContent = text;
  clearTimeout(notice);
  notice = setTimeout(() => (t.hidden = true), 3200);
}
export function read(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem("cos." + key)) ?? fallback;
  } catch {
    return fallback;
  }
}
export function save(key, data) {
  try {
    localStorage.setItem("cos." + key, JSON.stringify(data));
  } catch {
    toast("Could not save on this TV.");
  }
}
export const settings = read("options", {
  auto: true,
  addon: "",
});
export const historyItems = read("progress", {});
export const library = read("library", {});
export const time = (t) => {
  t = Math.max(0, Math.floor(t) || 0);
  return (
    (t >= 3600 ? Math.floor(t / 3600) + ":" : "") +
    String(Math.floor(t / 60) % 60).padStart(2, "0") +
    ":" +
    String(t % 60).padStart(2, "0")
  );
};
export const episodeName = (e) =>
  e
    ? "S" +
      e.season +
      "  E" +
      e.episode +
      "  ·  " +
      (e.title || e.name || "Episode " + e.episode)
    : "";

page.addEventListener("scroll", () =>
  page.classList.toggle("scrolled", page.scrollTop > 15),
);
