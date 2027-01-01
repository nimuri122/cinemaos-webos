// Display only formats advertised for this release or HLS rendition. Dolby
// Vision, Atmos and DTS cannot be inferred from resolution or channel count.
import { div, image, node } from "./ui";

export function fileName(url) {
  const name = new URL(url, location.href).pathname.split("/").pop();
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

export function tier(width, height) {
  // Many movies use 1920x800 or 3840x1600 to omit the letterbox bars.
  if (!width) return height || 0;
  for (const [w, h] of [
    [7000, 4320],
    [3200, 2160],
    [2200, 1440],
    [1600, 1080],
    [1100, 720],
    [800, 480],
  ])
    if (width >= w) return Math.max(h, height || 0);
  return height || 0;
}

export function formats(text) {
  const t = text.replace(/_/g, " ");
  const dims = t.match(/\b(\d{3,4})[x×](\d{3,4})\b/i);
  const height =
    Number(t.match(/\b(4320|2160|1440|1080|720|576|480|360)[pi]\b/i)?.[1]) ||
    (dims
      ? tier(+dims[1], +dims[2])
      : /\b8k\b/i.test(t)
        ? 4320
        : /\b(?:4k|uhd|ultra[ .-]?hd)\b/i.test(t)
          ? 2160
          : /\b(fhd|full[ .-]?hd)\b/i.test(t)
            ? 1080
            : 0);
  const marks = [];
  if (/\b(?:dolby[ .-]?vision|dovi|dv|dvh1|dvhe|dva1|dvav|dav1)\b/i.test(t))
    marks.push("dv");
  if (/\bhdr[ .-]?10(?:\+|[ .-]?plus\b)/i.test(t)) marks.push("hdr10p");
  else if (/\bhdr[ .-]?10\b/i.test(t)) marks.push("hdr10");
  else if (/\bhdr\b/i.test(t)) marks.push("HDR");
  else if (/\bhlg\b/i.test(t)) marks.push("HLG");
  if (/\batmos\b|\b(?:e[ .-]?ac[ .-]?3|ddp|ec-3)[ .-]?joc\b/i.test(t))
    marks.push("atmos");
  if (/\b(?:dts(?:hd|x|ma|c|h|l|e)?|dts-hd)\b/i.test(t)) marks.push("dts");
  if (/\b(?:true[ .-]?hd|mlpa)\b/i.test(t)) marks.push("truehd");
  if (
    /\b(?:dd\+|ddp(?=\d|\b)|dolby[ .-]?digital[ .-]?(?:plus|\+)|e[ .-]?ac[ .-]?3\b|ec-3\b)/i.test(
      t,
    )
  )
    marks.push("ddp");
  if (/\bimax\b/i.test(t)) marks.push("imax");
  if (!height && /\bhd\b/i.test(t.replace(/\b(?:dts|true)[ .-]+hd\b/gi, "")))
    marks.push("HD");
  return { height, marks };
}

const logos = {
  dv: "Dolby Vision",
  hdr10p: "HDR10+",
  hdr10: "HDR10",
  atmos: "Dolby Atmos",
  dts: "DTS",
  truehd: "Dolby TrueHD",
  ddp: "Dolby Digital Plus",
  imax: "IMAX",
};
export function badges(link, height, level, audio) {
  let marks = link.marks || [];
  if (level) {
    const attrs = level.attrs || {};
    const tags = [
      level.videoCodec,
      level.audioCodec,
      attrs.CODECS,
      level.videoRange,
      attrs["VIDEO-RANGE"],
      audio?.name,
      audio?.attrs?.CHANNELS?.endsWith("/JOC") ? "EC-3 JOC" : "",
    ]
      .filter(Boolean)
      .join(" ");
    const current = formats(tags).marks;
    if (
      /\bPQ\b/i.test(tags) &&
      !current.includes("dv") &&
      !marks.some((m) => /^hdr/i.test(m) || m === "dv")
    )
      current.push("HDR");
    marks = [...new Set([...marks, ...current])];
  }
  const res =
    height >= 4320
      ? "8K"
      : height >= 2160
        ? "4K"
        : height >= 1440
          ? "QHD"
          : height >= 1080
            ? "FHD"
            : height >= 720
              ? "HD"
              : "";
  const list = [...new Set([res, ...marks].filter(Boolean))];
  if (!list.length) return null;
  const strip = div("formatMarks");
  const names = [];
  for (const key of list) {
    const name = logos[key] || key;
    names.push(name);
    if (logos[key]) {
      const mark = image("assets/" + key + ".svg", "formatLogo mark-" + key);
      mark.alt = name;
      mark.onerror = () => mark.replaceWith(node("span", "formatText", name));
      strip.append(mark);
    } else strip.append(node("span", "formatText", key));
  }
  strip.setAttribute("aria-label", names.join(", "));
  return strip;
}
