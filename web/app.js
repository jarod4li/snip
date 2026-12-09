"use strict";

const $ = (id) => document.getElementById(id);
const ORIGIN = location.origin;
const RECENT_KEY = "snip.recent";
const shortUrl = (code) => `${ORIGIN}/r/${code}`;

// ── Recent links (this browser only) ────────────────────────────────────
function loadRecent() {
  try { return JSON.parse(localStorage.getItem(RECENT_KEY)) || []; } catch { return []; }
}
function saveRecent(link) {
  const list = [link, ...loadRecent().filter((l) => l.code !== link.code)].slice(0, 8);
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(list)); } catch {}
}
function renderRecent() {
  const list = loadRecent();
  $("recentWrap").hidden = list.length === 0;
  const ul = $("recent");
  ul.replaceChildren(
    ...list.map((l) => {
      const li = document.createElement("li");
      li.innerHTML = `<div class="meta"><a class="code" target="_blank" rel="noopener"></a><span class="dest"></span></div><a class="stats">Stats →</a>`;
      const a = li.querySelector(".code");
      a.href = shortUrl(l.code);
      a.textContent = `/r/${l.code}`;
      li.querySelector(".dest").textContent = l.url;
      li.querySelector(".stats").href = `/?s=${encodeURIComponent(l.code)}`;
      return li;
    }),
  );
}

// ── Shorten ─────────────────────────────────────────────────────────────
$("shorten").addEventListener("submit", async (e) => {
  e.preventDefault();
  const err = $("formError");
  err.hidden = true;
  $("submit").disabled = true;
  try {
    const body = { url: $("url").value.trim() };
    const alias = $("alias").value.trim();
    if (alias) body.alias = alias;
    const res = await fetch("/api/links", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || data.message || `Request failed (${res.status})`);

    const link = shortUrl(data.code);
    $("shortLink").href = link;
    $("shortLink").textContent = link.replace(/^https?:\/\//, "");
    $("statsLink").href = `/?s=${encodeURIComponent(data.code)}`;
    $("result").hidden = false;
    saveRecent({ code: data.code, url: data.url });
    renderRecent();
    $("shorten").reset();
  } catch (ex) {
    err.textContent = ex.message;
    err.hidden = false;
  } finally {
    $("submit").disabled = false;
  }
});

$("copy").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText($("shortLink").href);
    $("copy").textContent = "Copied!";
    setTimeout(() => ($("copy").textContent = "Copy"), 1500);
  } catch {}
});

// ── Stats ───────────────────────────────────────────────────────────────
const fmt = new Intl.NumberFormat();
const flag = (cc) =>
  /^[A-Z]{2}$/.test(cc) && cc !== "XX"
    ? String.fromCodePoint(...[...cc].map((c) => 0x1f1a5 + c.charCodeAt(0)))
    : "🌐";

function renderChart(daily) {
  const W = 600, H = 160, pad = 18, gap = 3;
  const max = Math.max(1, ...daily.map((d) => d.clicks));
  const bw = (W - gap * (daily.length - 1)) / daily.length;
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", `0 0 ${W} ${H + pad}`);
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "Daily clicks over the last 30 days");

  daily.forEach((d, i) => {
    const h = d.clicks ? Math.max(3, (d.clicks / max) * H) : 3;
    const r = document.createElementNS(ns, "rect");
    r.setAttribute("x", i * (bw + gap));
    r.setAttribute("y", H - h);
    r.setAttribute("width", bw);
    r.setAttribute("height", h);
    r.setAttribute("rx", 2);
    if (!d.clicks) r.setAttribute("class", "zero");
    const t = document.createElementNS(ns, "title");
    t.textContent = `${d.date}: ${fmt.format(d.clicks)} click${d.clicks === 1 ? "" : "s"}`;
    r.append(t);
    svg.append(r);
  });

  for (const [i, anchor] of [[0, "start"], [daily.length - 1, "end"]]) {
    const t = document.createElementNS(ns, "text");
    t.setAttribute("x", anchor === "start" ? 0 : W);
    t.setAttribute("y", H + pad - 2);
    t.setAttribute("text-anchor", anchor);
    t.setAttribute("class", "axis");
    t.textContent = new Date(daily[i].date + "T00:00:00Z").toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
    svg.append(t);
  }
  $("chart").replaceChildren(svg);
}

function renderCountries(countries) {
  const ul = $("countries");
  if (!countries.length) {
    ul.innerHTML = `<li class="empty">No clicks yet — share your link!</li>`;
    return;
  }
  const max = countries[0].clicks;
  ul.replaceChildren(
    ...countries.map((c) => {
      const li = document.createElement("li");
      li.innerHTML = `<span></span><div class="track"><div class="fill"></div></div><span class="n"></span>`;
      li.children[0].textContent = `${flag(c.country)} ${c.country === "XX" ? "??" : c.country}`;
      li.querySelector(".fill").style.width = `${(c.clicks / max) * 100}%`;
      li.querySelector(".n").textContent = fmt.format(c.clicks);
      return li;
    }),
  );
}

async function loadStats(code) {
  $("sCode").textContent = `/r/${code}`;
  const res = await fetch(`/api/links/${encodeURIComponent(code)}/stats`);
  if (!res.ok) {
    $("sUrl").textContent = res.status === 404 ? "This link doesn't exist." : "Couldn't load stats.";
    $("sUrl").removeAttribute("href");
    return;
  }
  const s = await res.json();
  $("sUrl").textContent = s.url;
  $("sUrl").href = s.url;
  $("tTotal").textContent = fmt.format(s.clicks);
  $("tWeek").textContent = fmt.format(s.daily.slice(-7).reduce((n, d) => n + d.clicks, 0));
  $("tCreated").textContent = new Date(s.createdAt).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  renderChart(s.daily);
  renderCountries(s.countries);
}

// ── Router ──────────────────────────────────────────────────────────────
const params = new URLSearchParams(location.search);
const statsCode = params.get("s");
const missing = params.get("missing");

$("prefix").textContent = `${location.host}/r/`;
if (missing) {
  $("banner").textContent = `There's no short link called “${missing}”. Want to create it?`;
  $("banner").hidden = false;
  $("alias").value = missing;
}
if (statsCode) {
  $("home").hidden = true;
  $("stats").hidden = false;
  document.title = `Stats for /r/${statsCode} — Snip`;
  loadStats(statsCode);
  $("refresh").addEventListener("click", () => loadStats(statsCode));
} else {
  renderRecent();
}
