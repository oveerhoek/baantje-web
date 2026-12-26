"use strict";
const $ = id => document.getElementById(id);
const DAY = 864e5, FIRST = 6, LAST = 24;
let data = null, city = null, day = null, opened = null, message = "", offline = false, busy = false;

// ---- kept on this phone ----
const keep = {
  get: k => { try { return localStorage.getItem("baantje." + k); } catch { return null; } },
  set: (k, v) => { try { v === null ? localStorage.removeItem("baantje." + k) : localStorage.setItem("baantje." + k, v); } catch { /* private window */ } },
};

async function download() {
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 15000);
  try {
    const r = await fetch("times.json", {cache: "no-cache", signal: stop.signal});
    if (!r.ok) throw new Error(r.status);
    const found = await r.json();
    if (!Array.isArray(found.pools)) throw new Error("not the times");
    return found;
  } finally { clearTimeout(timer); }
}

async function refresh(asked) {
  if (busy) return;
  busy = true;
  $("refresh").classList.add("busy");
  try {
    const found = await download();
    if (asked) say(data && found.checked === data.checked ? "No newer times yet" : "Up to date");
    data = found;
    keep.set("times", JSON.stringify(data));
    offline = false;
  } catch { offline = true; }
  busy = false;
  $("refresh").classList.remove("busy");
  show();
}

function say(text) {
  message = text;
  setTimeout(() => { message = ""; if (data) heading(); }, 2500);
}

// ---- dates; the pools' own clock, wherever the phone is ----
function now() {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", {timeZone: "Europe/Amsterdam", hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit"})
    .formatToParts(new Date()).map(x => [x.type, x.value]));
  return {date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}`};
}
const later = (date, n) => new Date(Date.parse(date) + n * DAY).toISOString().slice(0, 10);
const format = (date, options) => new Intl.DateTimeFormat("en-GB", {timeZone: "UTC", ...options}).format(new Date(date)).replace(",", "");
const long = date => format(date, {weekday: "long", day: "numeric", month: "long"});
const short = date => format(date, {weekday: "short"});
const stamp = iso => `${format(iso.slice(0, 10), {day: "numeric", month: "short"})}, ${iso.slice(11, 16)}`;
const week = () => Array.from({length: 8}, (_, n) => later(now().date, n));

// ---- what the times mean ----
function tag(s) {
  const over = /adults (\d\d\+)/.exec(s.note);
  if (over && !s.note.includes("women")) return (s.note.includes("families and") ? "fam&" : "") + over[1];
  for (const [word, short] of [["women", "women"], ["girls", "girls"], ["older adults", "older"], ["family", "family"], ["holders", "pass"], ["parents", "parents"],
    ["adults", "adults"], ["low-stimulus", "quiet"], ["warm", "warm"], ["small pool", "small"]]) if (s.note.includes(word)) return short;
  return "";
}

/** Sessions that touch or overlap, as one; those for some people only are left out when everyone can swim then.
 *  The same as Timetable.spans() in the app. */
function merged(sessions) {
  const open = [], some = [];
  const join = (all, s) => {
    const t = tag(s), same = all.find(x => (!s.restricted || x.tag === t) && s.start >= x.start && s.start <= x.end);
    if (!same) return all.push({start: s.start, end: s.end, restricted: s.restricted, tag: t});
    if (s.end > same.end) same.end = s.end;
    if (!s.restricted && same.tag !== t) same.tag = "";
  };
  for (const s of sessions) if (!s.restricted) join(open, s);
  for (const s of sessions) if (s.restricted && !open.some(x => s.start >= x.start && s.end <= x.end)) join(some, s);
  return [...open, ...some].sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end));
}

const everyone = d => [...d.lanes, ...d.recreational].filter(s => !s.restricted).map(s => s.start).sort();

/** When everyone can swim again after this day; null when a day in between is not known. */
function again(pool, date) {
  for (let n = 1; n <= 8; n++) {
    const on = later(date, n), d = pool.days[on];
    if (!d || d.unknown) return null;
    if (!d.closed && everyone(d).length) return {date: on, time: everyone(d)[0]};
  }
  return null;
}
const nextText = a => `Next: ${short(a.date)} ${a.time}`;

/** One pool's line: rank 0 open, 1 later, 2 for some people only, 3 not known, 4 closed. */
function line(pool, date) {
  const n = now(), d = pool.days[date], time = date === n.date ? n.time : "";
  if (!d || d.unknown) return {pool, rank: 3, order: "", said: d ? d.unknown : "Not known yet"};
  const next = again(pool, date), shut = said => ({pool, rank: 4, order: next ? next.date + next.time : "9", said, next});
  if (d.closed) return shut(d.closed.replace(/^The pool says: /, ""));
  const left = list => merged(list).filter(s => !time || s.end > time);
  const lanes = left(d.lanes), recreational = left(d.recreational), all = [...lanes, ...recreational];
  if (!all.length) return shut(d.lanes.length + d.recreational.length ? "No more swimming today" : "No swimming");
  const free = all.filter(s => !s.restricted), open = time && free.some(s => s.start <= time);
  const starts = free.map(s => s.start).sort()[0];
  return {pool, lanes, recreational, time, rank: open ? 0 : free.length ? 1 : 2, order: time && !open && starts || ""};
}

// ---- drawing ----
function el(name, attributes = {}, ...inside) {
  const e = document.createElement(name);
  for (const [k, v] of Object.entries(attributes)) {
    if (k === "onclick") e.addEventListener("click", v);
    else if (v !== undefined && v !== false) e.setAttribute(k, v);
  }
  e.append(...inside.filter(x => x !== null && x !== undefined && x !== ""));
  return e;
}

const live = (s, time) => time && s.start <= time && s.end > time;

function cell(sessions, time) {
  if (!sessions.length) return el("span", {class: "soft"}, "–");
  return el("span", {}, ...sessions.map(s => el("span", {class: "t " + (s.restricted ? "some" : live(s, time) ? "on" : "")},
    `${s.start}–${s.end}`, s.tag ? el("small", {}, " " + s.tag) : "")));
}

function heading() {
  $("title").textContent = long(day);
  $("checked").textContent = message || "Checked " + stamp(data.checked);
}

const pools = () => data.pools.filter(p => p.cities.includes(city));

/** Which city? Also when the chosen one is no longer there. */
function choose() {
  $("ask").textContent = data ? "Where do you want to swim?" : offline
    ? "Can’t get the times. Is there an internet connection?" : "Loading the times…";
  $("cities").replaceChildren(...(data ? data.cities : []).map(c => {
    const n = data.pools.filter(p => p.cities.includes(c)).length;
    return el("button", {onclick: () => pick(c)}, c, el("small", {}, n === 1 ? "1 pool" : `${n} pools`));
  }), ...(!data && offline ? [el("button", {onclick: () => { offline = false; choose(); refresh(); }}, "Try again")] : []));
}

function pick(c) {
  city = c;
  if (c) keep.set("city", c);
  show();
  scrollTo(0, 0);
}

function show() {
  const known = !!data && data.cities.includes(city);
  $("choice").hidden = known;
  $("app").hidden = !known;
  if (!known) return choose();
  const days = week();
  if (!days.includes(day)) day = days[0];
  heading();
  $("days").replaceChildren(...days.map((d, n) => {
    const none = pools().every(p => p.days[d] && !p.days[d].unknown && (p.days[d].closed || !(p.days[d].lanes.length + p.days[d].recreational.length)));
    return el("button", {class: none ? "none" : "", "aria-current": d === day ? "date" : undefined,
      "aria-label": long(d) + (none ? ", no swimming" : ""), onclick: () => go(d)}, n ? short(d) : "Today", el("b", {}, String(+d.slice(8))));
  }));
  const strip = $("days"), chosen = strip.querySelector("[aria-current]");
  if (strip.scrollWidth > strip.clientWidth) strip.scrollLeft = chosen.offsetLeft - strip.offsetLeft - strip.clientWidth / 2 + chosen.offsetWidth / 2;
  const old = data.checked.slice(0, 10) < days[0];
  $("notice").hidden = !offline && !old;
  const from = data.checked.slice(0, 10), ago = Math.round((Date.parse(days[0]) - Date.parse(from)) / DAY);
  const when = `${format(from, {day: "numeric", month: "long"})}, ${ago} days ago`;
  $("notice").textContent = ago >= 2
    ? offline ? `No connection. These times are from ${when}, and may have changed.`
      : `The pools’ websites were last checked on ${when}. Times may have changed.`
    : offline ? "No connection, so these are the last times this phone got."
      : "The pools’ websites haven’t been checked yet today. Times may have changed.";

  const lines = pools().map(p => line(p, day)).sort((a, b) => a.rank - b.rank || a.order.localeCompare(b.order));
  const open = lines.filter(l => l.rank === 0).length;
  $("list").replaceChildren(
    el("div", {class: "heads"}, el("button", {id: "city", "aria-label": city + ", choose another city", onclick: () => pick(null)}, city), el("span", {}, "Lanes"), el("span", {}, "Recreational")),
    ...lines.map((l, n) => {
      const last = open && n === open - 1 && n < lines.length - 1;
      return el("button", {class: "line" + (l.rank > 2 ? " shut" : "") + (last ? " last-open" : ""), "aria-haspopup": "dialog", onclick: () => details(l.pool)},
        el("span", {class: "pool"}, l.pool.name, el("small", {}, l.pool.place)),
        ...(l.said ? [el("span", {class: "said"}, l.said, l.next ? el("b", {}, nextText(l.next)) : "")]
          : [cell(l.lanes, l.time), cell(l.recreational, l.time)]));
    }));
  if (opened) fill();
}

function go(date, side) {
  if (!week().includes(date)) return;
  side = side ?? Math.sign(Date.parse(date) - Date.parse(day));
  day = date;
  show();
  if (side && !matchMedia("(prefers-reduced-motion: reduce)").matches && $("list").animate) {
    $("list").animate([{transform: `translateX(${side * 35}%)`, opacity: 0}, {transform: "none", opacity: 1}], {duration: 180, easing: "ease-out"});
  }
}

// ---- one pool ----
function svg(name, attributes, text) {
  const e = document.createElementNS("http://www.w3.org/2000/svg", name);
  for (const [k, v] of Object.entries(attributes)) e.setAttribute(k, v);
  if (text) e.textContent = text;
  return e;
}

function bar(sessions, time) {
  const at = t => (Math.min(LAST, Math.max(FIRST, +t.slice(0, 2) + t.slice(3) / 60)) - FIRST) / (LAST - FIRST) * 100;
  const s = svg("svg", {class: "bar", "aria-hidden": "true"});
  s.append(svg("rect", {class: "track", x: 0, y: 4, width: "100%", height: 10, rx: 3}));
  for (const x of [...sessions].sort((a, b) => b.restricted - a.restricted)) {
    const over = time && x.end <= time;
    s.append(svg("rect", {class: x.restricted || over ? "part" : live(x, time) ? "live" : "free", x: at(x.start) + "%",
      y: x.restricted ? 7 : 4, width: at(x.end) - at(x.start) + "%", height: x.restricted ? 4 : 10, rx: x.restricted ? 1 : 3}));
  }
  for (const h of [9, 12, 15, 18, 21]) s.append(svg("text", {x: at(String(h).padStart(2, "0") + ":00") + "%", y: 29}, h));
  if (time && +time.slice(0, 2) >= FIRST) s.append(svg("rect", {class: "clock", x: at(time) + "%", y: 0, width: 2, height: 18}));
  return s;
}

function details(pool) {
  opened = pool.name;
  fill();
  $("details").showModal();
  $("name").focus();
  $("details").scrollTop = 0;
}

function fill() {
  const pool = data.pools.find(p => p.name === opened);
  if (!pool) return $("details").close();
  const d = pool.days[day], n = now(), time = day === n.date ? n.time : "", parts = [
    el("h2", {id: "name", tabindex: "-1"}, pool.name), el("p", {class: "soft"}, `${pool.place} · ${long(day)}`)];
  const swims = d && !d.unknown && !d.closed && d.lanes.length + d.recreational.length;
  if (!swims) parts.push(el("h3", {}, !d ? "The times for this day aren’t known yet." : d.unknown || d.closed || "No swimming"));
  else for (const [name, list] of [["Lanes", d.lanes], ["Recreational", d.recreational]]) {
    parts.push(el("h3", {}, name));
    if (!list.length) { parts.push(el("p", {class: "soft"}, "None")); continue; }
    parts.push(bar(list, time), ...list.map(s => {
      const on = live(s, time), gone = time && s.end <= time;
      return el("p", {class: "session " + (gone || s.restricted ? "gone" : on ? "on" : "")}, `${s.start}–${s.end}`,
        el("small", {}, [on ? "now" : gone ? "over" : "", s.note].filter(Boolean).join(" · ")));
    }));
  }
  if (pool.notice && !(d && (d.closed + d.unknown).includes(pool.notice))) { // not twice
    parts.push(el("div", {class: "announced"}, el("small", {}, "On the pool’s website"), el("p", {lang: "nl"}, pool.notice)));
  }
  const next = line(pool, day).next;
  if (next) parts.push(el("div", {class: "pills"}, el("button", {class: "pill", onclick: () => go(next.date)}, nextText(next))));
  parts.push(el("div", {class: "pills"},
    link("Website", pool.url), link("Directions", pool.directions),
    d && !d.unknown ? el("button", {class: "pill", onclick: e => share(pool, d, e.currentTarget)}, "Share") : ""),
    el("p", {class: "soft checked"}, "Checked " + stamp(pool.checked)));
  $("content").replaceChildren(...parts);
}

const link = (text, url) => el("a", {class: "pill", href: /^https:\/\//.test(url) ? url : "#", target: "_blank", rel: "noopener noreferrer"}, text);

async function share(pool, d, button) {
  const list = (name, all) => all.length ? `${name}: ${all.map(s => `${s.start}–${s.end}${s.note ? ` (${s.note})` : ""}`).join(", ")}\n` : "";
  const text = `${pool.name}, ${long(day)}\n` + (d.closed ? d.closed + "\n" : list("Lanes", d.lanes) + list("Recreational", d.recreational) || "No swimming\n") + pool.url;
  try {
    if (navigator.share) await navigator.share({text});
    else { await navigator.clipboard.writeText(text); button.textContent = "Copied"; }
  } catch { /* cancelled */ }
}

$("close").addEventListener("click", () => $("details").close());
$("details").addEventListener("close", () => { opened = null; });
for (const d of [$("details"), $("looks")]) {
  d.addEventListener("click", e => { // next to it
    const r = d.getBoundingClientRect();
    if (e.target === d && (e.clientY < r.top || e.clientY > r.bottom || e.clientX < r.left || e.clientX > r.right)) d.close();
  });
}

// ---- light or dark ----
const dark = matchMedia("(prefers-color-scheme: dark)");
function paint() {
  const look = keep.get("look") || "", on = look ? look === "dark" : dark.matches;
  document.documentElement.classList.toggle("dark", on);
  document.querySelector("meta[name=theme-color]").content = on ? "#0f1417" : "#ffffff";
  for (const b of $("looks").children) b.setAttribute("aria-pressed", b.dataset.look === look);
}
dark.addEventListener("change", paint);
$("look").addEventListener("click", () => $("looks").showModal());
$("looks").addEventListener("click", e => {
  if (e.target.dataset.look === undefined) return;
  keep.set("look", e.target.dataset.look || null);
  paint();
  $("looks").close();
});

// ---- fingers ----
function swipes(area, done) {
  let from = null;
  area.addEventListener("touchstart", e => {
    const t = e.touches[0];
    // the edge is the phone's own way back
    const strip = $("days");
    if (strip.contains(e.target) && strip.scrollWidth > strip.clientWidth) { from = null; return; } // it scrolls itself
    from = e.touches.length === 1 && t.clientX > 22 && t.clientX < innerWidth - 22 ? {x: t.clientX, y: t.clientY, at: Date.now()} : null;
  }, {passive: true});
  area.addEventListener("touchend", e => {
    if (!from) return;
    const t = e.changedTouches[0], x = t.clientX - from.x, y = t.clientY - from.y;
    if (Date.now() - from.at < 900) done(x, y);
    from = null;
  }, {passive: true});
  area.addEventListener("touchcancel", () => { from = null; }, {passive: true});
}
swipes($("app"), (x, y) => { if (Math.abs(x) > 50 && Math.abs(x) > 1.6 * Math.abs(y)) go(later(day, x < 0 ? 1 : -1), x < 0 ? 1 : -1); });
let top0 = 0;
$("details").addEventListener("touchstart", () => { top0 = $("details").scrollTop; }, {passive: true});
swipes($("details"), (x, y) => { if (top0 <= 0 && y > 70 && y > 1.6 * Math.abs(x)) $("details").close(); });

// ---- start ----
$("refresh").addEventListener("click", () => refresh(true));
let left = Date.now();
document.addEventListener("visibilitychange", () => {
  if (document.hidden) { left = Date.now(); return; }
  if (data && Date.now() - left > 30 * 6e4) day = null; // after a while away: today
  if (data) show();
  refresh();
});
setInterval(() => { if (data && !document.hidden) show(); }, 60000);
addEventListener("online", () => refresh());

(() => {
  paint();
  keep.set("key", null); // from when the page had a password
  keep.set("box", null);
  city = keep.get("city");
  try { data = JSON.parse(keep.get("times")); } catch { data = null; }
  show();
  refresh();
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
})();
