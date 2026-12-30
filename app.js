"use strict";
(() => {
const CATEGORY_ORDER = ["AI", "비즈니스", "투자", "개발", "생산성", "그린 에너지", "미래 전망"];
const COLORS = ["var(--c0)", "var(--c1)", "var(--c2)", "var(--c3)", "var(--c4)", "var(--c5)"];
const KEY_STORE = "cl.key.v1";
const $ = (id) => document.getElementById(id);
const te = new TextDecoder();
let KEY = null, DB = null, imgCache = new Map(), io = null;

const b64 = (u8) => btoa(String.fromCharCode(...u8));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const catColor = (c) => { const i = CATEGORY_ORDER.indexOf(c); return COLORS[(i < 0 ? CATEGORY_ORDER.length : i) % COLORS.length]; };

async function getBin(path) {
  const r = await fetch(path, { cache: "no-cache" });
  if (!r.ok) throw new Error("fetch " + r.status);
  return new Uint8Array(await r.arrayBuffer());
}
async function decrypt(key, blob) {
  return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: blob.slice(0, 12) }, key, blob.slice(12)));
}
async function deriveKey(pw, meta) {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(pw), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: unb64(meta.salt), iterations: meta.iter }, base, 256);
  return new Uint8Array(bits);
}
const importRaw = (raw) => crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]);

async function tryOpen(raw) {
  const key = await importRaw(raw);
  const idx = await decrypt(key, await getBin("data/index.bin"));
  DB = JSON.parse(te.decode(idx));
  KEY = key;
}

// ---------- 잠금 화면 ----------
async function boot() {
  if (!window.crypto || !crypto.subtle) { showLock("이 브라우저는 암호 해제(WebCrypto)를 지원하지 않아요. HTTPS 주소로 열어 주세요."); return; }
  const saved = localStorage.getItem(KEY_STORE) || sessionStorage.getItem(KEY_STORE);
  if (saved) {
    try { await tryOpen(unb64(saved)); return start(); }
    catch (e) { localStorage.removeItem(KEY_STORE); sessionStorage.removeItem(KEY_STORE); }
  }
  showLock("");
}
function showLock(msg) {
  $("app").hidden = true; $("lock").hidden = false; $("lockMsg").textContent = msg || "";
  setTimeout(() => $("pw").focus(), 50);
}
async function unlock() {
  const pw = $("pw").value;
  if (!pw) return;
  $("unlock").disabled = true; $("lockMsg").style.color = "var(--sub)"; $("lockMsg").textContent = "여는 중…";
  try {
    const meta = await (await fetch("meta.json", { cache: "no-cache" })).json();
    const raw = await deriveKey(pw, meta);
    await tryOpen(raw);
    (($("remember").checked) ? localStorage : sessionStorage).setItem(KEY_STORE, b64(raw));
    $("pw").value = "";
    start();
  } catch (e) {
    $("lockMsg").style.color = ""; $("lockMsg").textContent = "비밀번호가 맞지 않아요.";
  } finally { $("unlock").disabled = false; }
}
$("unlock").addEventListener("click", unlock);
$("pw").addEventListener("keydown", (e) => { if (e.key === "Enter") unlock(); });
$("lockBtn").addEventListener("click", () => {
  localStorage.removeItem(KEY_STORE); sessionStorage.removeItem(KEY_STORE);
  KEY = null; DB = null; imgCache.forEach((u) => URL.revokeObjectURL(u)); imgCache.clear();
  $("main").innerHTML = ""; $("listPanel").innerHTML = ""; history.replaceState(null, "", location.pathname);
  showLock("잠갔어요.");
});

// ---------- 이미지 ----------
async function imgUrl(f) {
  if (imgCache.has(f)) return imgCache.get(f);
  const info = DB.images[f] || { m: "image/jpeg" };
  const bytes = await decrypt(KEY, await getBin("data/img/" + f + ".bin"));
  const url = URL.createObjectURL(new Blob([bytes], { type: info.m }));
  imgCache.set(f, url);
  return url;
}
function figure(f, alt, cls) {
  const info = DB.images[f] || {};
  const ratio = info.w && info.h ? `aspect-ratio:${info.w}/${info.h}` : "min-height:160px";
  return `<figure class="img ${cls || ""}"><div class="ph" data-img="${esc(f)}" data-alt="${esc(alt || "")}" style="${ratio}">이미지 여는 중…</div></figure>`;
}
function hydrateImages(root) {
  if (io) io.disconnect();
  io = new IntersectionObserver((ents) => {
    ents.forEach((en) => { if (en.isIntersecting) { io.unobserve(en.target); loadImg(en.target); } });
  }, { rootMargin: "800px 0px" });
  root.querySelectorAll("[data-img]").forEach((el) => io.observe(el));
}
async function loadImg(ph) {
  try {
    const url = await imgUrl(ph.dataset.img);
    const im = new Image(); im.src = url; im.alt = ph.dataset.alt; im.decoding = "async";
    ph.replaceWith(im);
  } catch (e) { ph.textContent = "이미지를 열지 못했어요"; }
}

// ---------- 마크다운 ----------
function inline(s) {
  const re = /\*\*(.+?)\*\*|\*([^*\s][^*]*?)\*|`([^`]+)`|\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)|<(https?:\/\/[^>\s]+)>|(https?:\/\/[^\s<>()\]]+[^\s<>()\].,!?;:'"])/g;
  let out = "", last = 0, m;
  while ((m = re.exec(s))) {
    out += esc(s.slice(last, m.index)); last = re.lastIndex;
    if (m[1] !== undefined) out += "<strong>" + inline(m[1]) + "</strong>";
    else if (m[2] !== undefined) out += "<em>" + inline(m[2]) + "</em>";
    else if (m[3] !== undefined) out += "<code>" + esc(m[3]) + "</code>";
    else if (m[4] !== undefined) out += `<a href="${esc(m[5])}" target="_blank" rel="noopener noreferrer">${inline(m[4])}</a>`;
    else { const u = m[6] || m[7]; out += `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(u)}</a>`; }
  }
  return out + esc(s.slice(last));
}
const IMG = /^\s*!\[([^\]]*)\]\(img:([0-9a-f]+)\)\s*$/;
const VIDEO = /^\s*\[(▶[^\]]*)\]\((https?:\/\/[^)\s]+)\)\s*$/;
const LI = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
function md(text) {
  const L = (text || "").split("\n"); let h = "", i = 0;
  while (i < L.length) {
    const line = L[i], t = line.trim();
    if (!t) { i++; continue; }
    if (/^(```|~~~)/.test(t)) {
      const f = t.slice(0, 3); const buf = []; i++;
      while (i < L.length && !L[i].trim().startsWith(f)) buf.push(L[i++]);
      i++; h += `<pre><code>${esc(buf.join("\n"))}</code></pre>`; continue;
    }
    let m;
    if ((m = IMG.exec(line))) { h += figure(m[2], m[1]); i++; continue; }
    if ((m = VIDEO.exec(line))) { h += `<a class="video-link" href="${esc(m[2])}" target="_blank" rel="noopener noreferrer">${esc(m[1])}</a>`; i++; continue; }
    if ((m = /^(#{1,6})\s+(.*)$/.exec(t))) { const lv = Math.min(4, Math.max(2, m[1].length)); h += `<h${lv}>${inline(m[2])}</h${lv}>`; i++; continue; }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(t)) { h += "<hr>"; i++; continue; }
    if (t.startsWith(">")) {
      const buf = []; while (i < L.length && L[i].trim().startsWith(">")) buf.push(L[i++].trim().replace(/^>\s?/, ""));
      h += `<blockquote>${md(buf.join("\n"))}</blockquote>`; continue;
    }
    if (t.startsWith("|")) {
      const rows = []; while (i < L.length && L[i].trim().startsWith("|")) rows.push(L[i++].trim());
      const cells = (r) => r.replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
      let th = "", tb = "";
      rows.forEach((r, k) => {
        if (/^\|?\s*:?-{2,}/.test(r) && /^[|:\-\s]+$/.test(r)) return;
        const tag = k === 0 && rows[1] && /^[|:\-\s]+$/.test(rows[1]) ? "th" : "td";
        const tr = "<tr>" + cells(r).map((c) => `<${tag}>${inline(c)}</${tag}>`).join("") + "</tr>";
        if (tag === "th") th += tr; else tb += tr;
      });
      h += `<div class="tbl"><table>${th ? "<thead>" + th + "</thead>" : ""}<tbody>${tb}</tbody></table></div>`; continue;
    }
    if ((m = LI.exec(line))) {
      const ordered = /\d/.test(m[2]); const items = [];
      while (i < L.length) {
        const l = L[i]; const mm = LI.exec(l);
        if (mm && !IMG.test(l)) { items.push({ lvl: Math.floor(mm[1].length / 2), lines: [mm[3]] }); i++; continue; }
        if (l.trim() && /^\s{2,}/.test(l) && items.length) { items[items.length - 1].lines.push(l.trim()); i++; continue; }
        if (!l.trim() && i + 1 < L.length && (LI.test(L[i + 1]) && !IMG.test(L[i + 1]) || (/^\s{2,}\S/.test(L[i + 1]) && !IMG.test(L[i + 1])))) { i++; continue; }
        break;
      }
      const tag = ordered ? "ol" : "ul";
      h += `<${tag}>` + items.map((it) => `<li${it.lvl ? ` style="margin-left:${it.lvl * 18}px"` : ""}>${it.lines.map((x) => IMG.test(x) ? figure(IMG.exec(x)[2], IMG.exec(x)[1]) : inline(x)).join("<br>")}</li>`).join("") + `</${tag}>`;
      continue;
    }
    h += `<p>${inline(t)}</p>`; i++;
  }
  return h;
}

// ---------- 화면 ----------
const state = { q: "", cat: "", tag: "" };
function filtered() {
  const q = state.q.trim().toLowerCase();
  return DB.items.filter((it) => (!state.cat || it.category === state.cat) && (!state.tag || it.tags.includes(state.tag)) &&
    (!q || [it.title, it.summary, it.author, it.tags.join(" "), it.body, it.insights].join("\n").toLowerCase().includes(q)));
}
const sortedCats = () => [...new Set(DB.items.map((x) => x.category))].sort((a, b) => (CATEGORY_ORDER.indexOf(a) + 1 || 99) - (CATEGORY_ORDER.indexOf(b) + 1 || 99));
const badge = (c) => `<span class="badge" style="background:${catColor(c)}">${esc(c)}</span>`;
const dates = (it) => [it.published && "게시 " + it.published, it.collected && "수집 " + it.collected].filter(Boolean).join(" · ");

function renderHome() {
  const list = filtered();
  $("main").innerHTML = `<div class="count">${list.length}개 항목${state.q || state.cat || state.tag ? ` (전체 ${DB.items.length}개 중)` : ""}</div>
  <div class="cards">${list.map((it) => `<button class="card" data-id="${esc(it.id)}">
    <div>${badge(it.category)}</div>
    ${it.cover ? figure(it.cover, "", "cover") : ""}
    <div class="card-title">${esc(it.title)}</div>
    <div class="card-meta">${esc(it.sourceType)} · ${esc(it.author)} · ${esc(dates(it))}</div>
    <div class="card-sum">${esc(it.summary)}</div>
    <div class="tags">${it.tags.slice(0, 6).map((t) => `<span class="tag">#${esc(t)}</span>`).join("")}</div>
  </button>`).join("") || "<p>조건에 맞는 항목이 없어요.</p>"}</div>`;
  $("main").querySelectorAll(".card").forEach((c) => c.addEventListener("click", () => go(c.dataset.id)));
  hydrateImages($("main"));
}
function renderItem(it) {
  $("main").innerHTML = `<article class="reader">
    <div><button class="btn back">← 전체 목록으로</button></div>
    <div>${badge(it.category)} <span class="r-meta">${esc(it.sourceType)} · ${esc(it.author)}</span></div>
    <h1 class="r-title">${esc(it.title)}</h1>
    <div class="r-meta">${esc(dates(it))}${it.tags.length ? " · " + it.tags.map((t) => `<a href="#" data-tag="${esc(t)}">#${esc(t)}</a>`).join(" ") : ""}</div>
    ${it.cover ? figure(it.cover, "커버 이미지", "cover") : ""}
    <p class="r-sum">${inline(it.summary)}</p>
    ${it.url ? `<a class="linkcard" href="${esc(it.url)}" target="_blank" rel="noopener noreferrer"><b>원문 보기 ↗</b><span>${esc(it.url)}</span></a>` : ""}
    ${it.insights ? `<section class="insights md"><div class="lead">💡 인사이트</div>${md(it.insights)}</section>` : ""}
    <div class="section-label">${esc(it.bodyLabel || "본문 (한국어 번역)")}</div>
    <section class="md">${md(it.body)}</section>
    ${it.source ? `<details class="src"><summary>원문 정보</summary><div class="md">${md(it.source)}</div></details>` : ""}
    <div><button class="btn back">← 전체 목록으로</button></div>
  </article>`;
  $("main").querySelectorAll(".back").forEach((b) => b.addEventListener("click", () => go("")));
  $("main").querySelectorAll("[data-tag]").forEach((a) => a.addEventListener("click", (e) => { e.preventDefault(); state.tag = a.dataset.tag; $("tag").value = state.tag; go(""); }));
  hydrateImages($("main"));
  window.scrollTo(0, 0);
}
function renderListPanel() {
  const cats = sortedCats();
  $("listPanel").innerHTML = cats.map((c) => {
    const its = DB.items.filter((x) => x.category === c);
    return `<div class="list-group"><h3>${esc(c)} · ${its.length}</h3>${its.map((it) => `<button class="list-item" data-id="${esc(it.id)}">${esc(it.title)}<small>${esc(it.author)} · ${esc(it.collected)}</small></button>`).join("")}</div>`;
  }).join("");
  $("listPanel").querySelectorAll(".list-item").forEach((b) => b.addEventListener("click", () => { $("listPanel").hidden = true; go(b.dataset.id); }));
}
function go(id) { const h = id ? "#/item/" + encodeURIComponent(id) : "#/"; if (location.hash === h) route(); else location.hash = h; }
function route() {
  if (!DB) return;
  const m = /^#\/item\/(.+)$/.exec(location.hash);
  const it = m && DB.items.find((x) => x.id === decodeURIComponent(m[1]));
  if (it) { document.title = it.title; renderItem(it); } else { document.title = "콘텐츠 라이브러리"; renderHome(); }
}
let started = false;
function start() {
  $("lock").hidden = true; $("app").hidden = false;
  const cats = sortedCats(), tags = [...new Set(DB.items.flatMap((x) => x.tags))].sort((a, b) => a.localeCompare(b, "ko"));
  $("cat").innerHTML = `<option value="">모든 분야</option>` + cats.map((c) => `<option>${esc(c)}</option>`).join("");
  $("tag").innerHTML = `<option value="">모든 태그</option>` + tags.map((t) => `<option>${esc(t)}</option>`).join("");
  renderListPanel();
  if (!started) {
    started = true;
    const refresh = () => { if (/^#\/item\//.test(location.hash)) go(""); else renderHome(); };
    $("q").addEventListener("input", (e) => { state.q = e.target.value; refresh(); });
    $("cat").addEventListener("change", (e) => { state.cat = e.target.value; refresh(); });
    $("tag").addEventListener("change", (e) => { state.tag = e.target.value; refresh(); });
    $("home").addEventListener("click", () => { state.q = state.cat = state.tag = ""; $("q").value = $("cat").value = $("tag").value = ""; $("listPanel").hidden = true; go(""); });
    $("listBtn").addEventListener("click", () => { $("listPanel").hidden = !$("listPanel").hidden; });
    window.addEventListener("hashchange", route);
    window.addEventListener("scroll", () => { $("toTop").hidden = window.scrollY < 800; }, { passive: true });
    $("toTop").addEventListener("click", () => window.scrollTo({ top: 0, behavior: "smooth" }));
  }
  route();
}
boot();
})();
