// Subtitle languages, parsing and release matching.
const table =
  "eng en English|spa es Spanish|spl es-419 Spanish (Latin America)|fre fr French|ger de German|ita it Italian|por pt Portuguese|pob pt-br Portuguese (Brazil)|dut nl Dutch|swe sv Swedish|nor no Norwegian|dan da Danish|fin fi Finnish|ice is Icelandic|pol pl Polish|cze cs Czech|slo sk Slovak|hun hu Hungarian|rum ro Romanian|bul bg Bulgarian|gre el Greek|tur tr Turkish|rus ru Russian|ukr uk Ukrainian|srp sr Serbian|scc sr Serbian|hrv hr Croatian|bos bs Bosnian|slv sl Slovenian|mac mk Macedonian|alb sq Albanian|est et Estonian|lav lv Latvian|lit lt Lithuanian|ara ar Arabic|heb he Hebrew|per fa Persian|kur ku Kurdish|urd ur Urdu|hin hi Hindi|ben bn Bengali|tam ta Tamil|tel te Telugu|mal ml Malayalam|sin si Sinhala|tha th Thai|vie vi Vietnamese|ind id Indonesian|may ms Malay|tgl tl Filipino|chi zh Chinese|zht zh-tw Chinese (Traditional)|zhc zh-cn Chinese (Simplified)|zhe ze Chinese and English|jpn ja Japanese|kor ko Korean|geo ka Georgian|arm hy Armenian|aze az Azerbaijani|kaz kk Kazakh|cat ca Catalan|baq eu Basque|glg gl Galician|epo eo Esperanto"
    .split("|")
    .map((line) => {
      const [code, short, ...name] = line.split(" ");
      return { code, short, name: name.join(" ") };
    });
const alias = {
  ell: "gre",
  fra: "fre",
  deu: "ger",
  nld: "dut",
  ces: "cze",
  slk: "slo",
  ron: "rum",
  fas: "per",
  zho: "chi",
  msa: "may",
  isl: "ice",
  mkd: "mac",
  sqi: "alb",
  hye: "arm",
  kat: "geo",
  eus: "baq",
  scc: "srp",
  nob: "nor",
  nb: "nor",
  fil: "tgl",
};
const names = {};
for (const l of table) names[l.code] = names[l.code] || l.name;
export function language(raw) {
  const text = String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/_/g, "-");
  const code = alias[text] || text;
  if (names[code]) return code;
  const find = (t) =>
    table.find((l) => l.short === t || l.name.toLowerCase() === t)?.code;
  const word = text.split(/[^a-z]/)[0];
  return (
    find(text) ||
    alias[word] ||
    (names[word] && word) ||
    find(word) ||
    text ||
    "und"
  );
}
export const languageName = (code) =>
  names[code] ||
  (code === "und" ? "Unknown" : code.charAt(0).toUpperCase() + code.slice(1));

const words = (text) =>
  new Set(
    String(text || "")
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length > 1),
  );
const sourceKind = (text) =>
  /blu-?ray|b[dr]rip|remux/i.test(text)
    ? "disc"
    : /web-?(?:dl|rip)?\b/i.test(text)
      ? "web"
      : /hdtv/i.test(text)
        ? "tv"
        : "";
// Subtitles made for the same release are the ones that stay in sync.
export function releaseScore(link, sub) {
  const video = link.file || link.info || "";
  const release = [sub.movieReleaseName, sub.subtitleFileName].join(" ");
  const have = words(video);
  let score = 0;
  for (const w of words(release)) if (have.has(w)) score++;
  const kind = sourceKind(video);
  if (kind && kind === sourceKind(release)) score += 3;
  const group = String(sub.releaseGroup || "").toLowerCase();
  if (group.length > 1 && have.has(group)) score += 6;
  return score;
}
export const isSDH = (text) =>
  /\bsdh\b|[._ -]hi[._ -]|\bcc\b/i.test(text || "");

export function parseCues(raw) {
  const seconds = (str) =>
    str
      .replace(",", ".")
      .split(":")
      .reduce((n, t) => n * 60 + Number(t), 0);
  const cues = [];
  for (const block of raw
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .split(/\n\s*\n/)) {
    const match = block.match(/([\d:.,]+)\s+-->\s+([\d:.,]+)[^\n]*\n([\s\S]+)/);
    if (!match) continue;
    const startTime = seconds(match[1]),
      endTime = seconds(match[2]);
    if (startTime >= 0 && endTime > startTime)
      cues.push({ startTime, endTime, text: match[3].trim() });
  }
  return cues;
}
// Split a cue into plain and italic runs; every other tag is dropped.
export function cueRuns(text) {
  const runs = [];
  let italic = false;
  for (const part of text.replace(/\{\\[^}]*\}/g, "").split(/(<[^>]*>)/)) {
    if (/^<i[\s.>]/i.test(part)) italic = true;
    else if (/^<\/i>/i.test(part)) italic = false;
    else if (part && !/^<[^>]*>$/.test(part))
      runs.push({
        italic,
        text: part
          .replace(/&lt;/g, "<")
          .replace(/&gt;/g, ">")
          .replace(/&nbsp;/g, " ")
          .replace(/&lrm;|&rlm;/g, "")
          .replace(/&amp;/g, "&"),
      });
  }
  return runs;
}
