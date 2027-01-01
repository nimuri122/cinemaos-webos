// The desktop player's track panel (player-rail-modal): columns over the
// left of the picture. The video keeps playing, so every change is visible.
import { div, node, btn, focus } from "./ui";
import glyphs from "./player-icons";
export function glyph(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", "icon");
  svg.setAttribute("fill", "currentColor");
  svg.innerHTML = glyphs[name];
  return svg;
}
export function option({
  key,
  title,
  sub,
  tag,
  marks,
  on,
  busy,
  pick,
  onFocus,
}) {
  const el = btn(
    title,
    pick,
    "option" + (on ? " on" : ""),
    div(
      "optionText",
      div(
        "optionTitle",
        node("span", "name", title),
        tag ? node("span", "tag", tag) : null,
      ),
      sub ? div("optionSub", sub) : null,
      marks,
    ),
    busy ? node("span", "optionBusy", "Loading…") : on ? glyph("check") : null,
  );
  if (marks)
    el.setAttribute("aria-description", marks.getAttribute("aria-label"));
  el.dataset.key = key;
  if (on) el.setAttribute("aria-current", "true");
  if (onFocus) el.onfocus = onFocus;
  return div("optionRow", el);
}
export function stepper(key, label, value, change) {
  const step = (name, d) => {
    const b = btn(
      label + " " + name,
      () => change(d),
      "step",
      glyph(d < 0 ? "remove" : "add"),
    );
    b.dataset.key = key + name;
    return b;
  };
  return div(
    "optionRow stepRow",
    div("optionTitle", label),
    div("stepper", step("down", -1), div("stepValue", value), step("up", 1)),
  );
}
// `build` returns [{ title, items, cls }]; paint() calls it again after a change.
export function createPanel(title, build) {
  const columns = div("columns");
  const el = div("trackPanel", node("h2", "", title), columns);
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-label", title);
  const buttons = (n) => [...n.querySelectorAll("button")];
  const cols = () => [...columns.children].filter((c) => buttons(c).length);
  const go = (b) => {
    if (!b) return;
    focus(b);
    const list = b.closest(".options"),
      row = b.closest(".optionRow");
    const top = row.offsetTop - list.offsetTop;
    if (top < list.scrollTop + 8) list.scrollTop = Math.max(0, top - 8);
    else if (top + row.offsetHeight > list.scrollTop + list.clientHeight - 8)
      list.scrollTop = top + row.offsetHeight - list.clientHeight + 8;
  };
  function column(data) {
    const c = div(
      "column " + (data.cls || ""),
      data.title ? div("columnTitle", data.title) : null,
      div("options", ...data.items),
    );
    c.dataset.name = data.title || "";
    return c;
  }
  function paint(from = 0) {
    const key = document.activeElement?.dataset?.key;
    const held = el.contains(document.activeElement);
    const scroll = [...columns.children].map(
      (c) => c.querySelector(".options").scrollTop,
    );
    const next = build();
    while (columns.children.length > from) columns.lastChild.remove();
    next.slice(from).forEach((data, i) => {
      const c = column(data);
      columns.append(c);
      c.querySelector(".options").scrollTop = scroll[i + from] || 0;
    });
    if (held && !el.contains(document.activeElement))
      go(buttons(columns).find((b) => b.dataset.key === key) || first());
  }
  const first = () => columns.querySelector(".on") || buttons(columns)[0];
  function key(k) {
    const at = document.activeElement;
    if (!el.contains(at)) return go(first());
    const row = at.closest(".optionRow"),
      col = at.closest(".column");
    const side = buttons(row),
      i = side.indexOf(at);
    if (k === 37 || k === 39) {
      const d = k === 37 ? -1 : 1;
      if (side[i + d]) return go(side[i + d]);
      const list = cols(),
        target = list[list.indexOf(col) + d];
      if (target) go(target.querySelector(".on") || buttons(target)[0]);
      return;
    }
    const rows = [...col.querySelectorAll(".optionRow")].filter(
      (r) => buttons(r).length,
    );
    const next = rows[rows.indexOf(row) + (k === 38 ? -1 : 1)];
    if (next) go(buttons(next)[i] || buttons(next)[0]);
  }
  paint();
  return { el, paint, key, title, start: () => go(first()) };
}
