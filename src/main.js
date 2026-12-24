// Karot Takip — elmas karot (алмазное бурение) kayıt, onay ve hakediş uygulaması
import { initializeApp } from "firebase/app";
import {
  initializeAuth, indexedDBLocalPersistence, inMemoryPersistence, onAuthStateChanged,
  signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut, sendPasswordResetEmail,
} from "firebase/auth";
import {
  initializeFirestore, persistentLocalCache, persistentSingleTabManager,
  doc, collection, query, where, onSnapshot, getDoc, getDocs, setDoc, updateDoc, deleteDoc, writeBatch, runTransaction,
} from "firebase/firestore";
import { firebaseConfig } from "./firebase-config.js";
import { t, getLang, setLang, durN, rolN, tipN } from "./i18n.js";
import { pickPhotos, saveAndShare, onBackButton, exitApp, registerSW, showIosHint } from "./native.js";
import { BANTLAR, ALITEQ_FIYAT, CAPLAR, KALINLIKLAR, bantIdx, kBant, kalemNo, kalemAd, fiyatOf, mpOf, r2, donemOf, hesapla, ksAd, ksSort } from "./data.js";
registerSW();

/* ---------- yardımcılar ---------- */
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
const fmt = (d) => (d ? String(d).slice(0, 10).split("-").reverse().join(".") : "—");
const fmtDT = (iso) => (iso ? new Date(iso).toLocaleString(getLang() === "ru" ? "ru-RU" : "tr-TR", { dateStyle: "short", timeStyle: "short" }) : "—");
const nf = (x, d = 2) => (Number(x) || 0).toLocaleString(getLang() === "ru" ? "ru-RU" : "tr-TR", { minimumFractionDigits: d, maximumFractionDigits: d });
const rub = (x) => nf(x, 0) + " ₽";
const num = (v) => { const n = parseFloat(String(v ?? "").replace(",", ".").replace(/\s/g, "")); return isFinite(n) ? n : NaN; };
const rid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
const toast = (m) => { const el = $("#toast"); el.textContent = m; el.style.display = "block"; clearTimeout(toast.h); toast.h = setTimeout(() => (el.style.display = "none"), 3200); };
const noStr = (k) => (k.no ? "К-" + String(k.no).padStart(3, "0") : t("noPending"));
const yerStr = (k) => [k.korpus && "К" + k.korpus, k.sekcia && "С" + k.sekcia, k.etaj && (/^\d+$/.test(k.etaj) ? k.etaj + t("katSuf") : k.etaj), k.yer].filter(Boolean).join(" · ");
const authErr = (e) => {
  const c = e?.code || "";
  if (c.includes("invalid-credential") || c.includes("wrong-password") || c.includes("user-not-found")) return t("errLogin");
  if (c.includes("email-already-in-use")) return t("errEmailUsed");
  if (c.includes("weak-password")) return t("errWeak");
  if (c.includes("invalid-email")) return t("errEmail");
  if (c.includes("network")) return t("errNet");
  if (c.includes("too-many-requests")) return t("errMany");
  return t("errGeneric") + " (" + c + ")";
};
// İnternet yoksa beklemeden devam et (Firestore sonra gönderir)
const commitSoft = (p) => {
  p.catch((e) => toast(t("syncErr") + " (" + (e?.code || "?") + ")"));
  if (!navigator.onLine) return Promise.resolve();
  return Promise.race([p, new Promise((r) => setTimeout(r, 6000))]);
};
const ls = { get: (k, d = "") => { try { return localStorage.getItem(k) ?? d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };

/* ---------- fotoğraf ---------- */
function shrink(dataUrl, max, q) {
  return new Promise((res, rej) => {
    const im = new Image();
    im.onload = () => {
      const s = Math.min(1, max / Math.max(im.width, im.height));
      const c = document.createElement("canvas");
      c.width = Math.round(im.width * s); c.height = Math.round(im.height * s);
      c.getContext("2d").drawImage(im, 0, 0, c.width, c.height);
      res(c.toDataURL("image/jpeg", q));
    };
    im.onerror = rej; im.src = dataUrl;
  });
}
async function newPhotos() {
  const raw = await pickPhotos({ header: t("photoHeader"), camera: t("camera"), gallery: t("gallery"), cancel: t("cancel") });
  const out = [];
  for (const r of raw) {
    try {
      let full = await shrink(r, 1280, 0.7);
      if (full.length > 850000) full = await shrink(r, 1024, 0.6);
      out.push({ id: rid(), th: await shrink(r, 320, 0.6), full, isNew: true });
    } catch { toast(t("photoErr")); }
  }
  return out;
}
const fullCache = new Map();
async function fullPhoto(kid, p) {
  if (p.full) return p.full;
  if (fullCache.has(p.id)) return fullCache.get(p.id);
  try { const s = await getDoc(doc(db, "karot", kid, "foto", p.id)); if (s.exists()) { fullCache.set(p.id, s.data().d); return s.data().d; } } catch {}
  return p.th;
}

/* ---------- Firebase ---------- */
const configured = !String(firebaseConfig.apiKey).startsWith("BURAYA");
let fbApp, auth, db;
if (configured) {
  fbApp = initializeApp(firebaseConfig);
  auth = initializeAuth(fbApp, { persistence: indexedDBLocalPersistence });
  db = initializeFirestore(fbApp, { localCache: persistentLocalCache({ tabManager: persistentSingleTabManager() }) });
}

/* ---------- durum ---------- */
const S = {
  user: null, profile: null, firms: {}, fiyat: {}, donem: [], ayar: {}, items: [], users: [], ready: false,
  filt: "", q: "", firm: "", dn: "", korpus: "", tip: "", sira: ls.get("kr-sira", "eski"), online: navigator.onLine, loginMode: "login", ksFirm: "",
};
let subs = [], profileUnsub = null, usersUnsub = null, mainStarted = "";
const stopSubs = () => { subs.forEach((f) => f()); subs = []; mainStarted = ""; };
const isStaff = () => ["admin", "sef"].includes(S.profile?.rol);
const isAdmin = () => S.profile?.rol === "admin";
const isTas = () => S.profile?.rol === "taseron";
// Para (fiyat, tutar, КС) görebilen: Енигюн personeli ve taşeron firma yöneticisi
const canMoney = () => isStaff() || (isTas() && S.profile?.yonetici === true);
const firmList = (all) => Object.entries(S.firms).map(([id, f]) => ({ id, ...f })).filter((f) => all || f.aktif !== false).sort((a, b) => (a.ad || "").localeCompare(b.ad || ""));
const karotFirms = () => firmList().filter((f) => !f.bizim);
const firmAd = (id) => S.firms[id]?.ad || t("noFirm");
// Aliteq için kayıtlı fiyat listesi yoksa sözleşme fiyatları (hakediş tablosu) kullanılır
const isAliteq = (f) => /АЛИТЕК|ALITEQ|ALİTEQ|ALITEK/i.test(f?.ad || "");
function fiyatVarsayilan() {
  for (const [id, f] of Object.entries(S.firms)) if (isAliteq(f) && !S.fiyat[id]) S.fiyat[id] = { ...ALITEQ_FIYAT, varsayilan: true };
}

/* ---------- kabuk ---------- */
const app = $("#app");
app.innerHTML = `<div id="view"></div><div id="sheet" class="sheet" role="dialog" aria-modal="true"></div><div id="sheet2" class="sheet" role="dialog" aria-modal="true"></div>`;
const view = $("#view");
const langToggle = () => `<div class="lang" role="group" aria-label="Dil / Язык">${["tr", "ru"].map((l) => `<button type="button" data-a="lang" data-l="${l}" aria-pressed="${getLang() === l}">${l.toUpperCase()}</button>`).join("")}</div>`;
const offBanner = () => `<div class="offline" id="offline" ${S.online ? "hidden" : ""}>${esc(t("offline"))}</div>`;
function openSheet(html, id = "sheet", kind = "") { const s = $("#" + id); s.innerHTML = html; s.dataset.kind = kind; s.classList.add("on"); s.scrollTop = 0; }
function closeSheet(id) {
  if (id) { $("#" + id).classList.remove("on"); return; }
  const s2 = $("#sheet2"); if (s2.classList.contains("on")) { s2.classList.remove("on"); return; }
  $("#sheet").classList.remove("on");
}
const sheetOpen = (kind, id = "sheet") => $("#" + id).classList.contains("on") && $("#" + id).dataset.kind === kind;
const bar = (title, right = "") => `<div class="bar"><button type="button" data-a="close">${esc(t("back"))}</button><h2>${esc(title)}</h2>${right || "<span></span>"}</div>`;

/* ---------- giriş ekranları ---------- */
const kilavuzLinks = () => `<div class="kilavuz">${esc(t("kilavuz"))}: <a href="https://obruchevayenigun.github.io/karot/kilavuz/kilavuz-ru.pdf" target="_blank" rel="noopener">Русский</a> · <a href="https://obruchevayenigun.github.io/karot/kilavuz/kilavuz-tr.pdf" target="_blank" rel="noopener">Türkçe</a> · <a href="https://obruchevayenigun.github.io/karot/kilavuz/kilavuz-uz.pdf" target="_blank" rel="noopener">O‘zbekcha</a></div>`;
function viewSimple(title, body) {
  view.innerHTML = `<div class="authbg"><div class="auth"><div class="authtop">${langToggle()}</div>
    <div class="hero"><img class="logo" src="img/logo-beyaz.png" alt="Обручева 30">
      <h1 class="t3d">${t("appName").split(" ").map((w) => `<span>${esc(w)}</span>`).join("")}</h1><p class="tagline">${esc(t("tagline"))}</p></div>
    <div class="card">${title ? `<h2>${esc(title)}</h2>` : ""}${body}</div>
    ${showIosHint() ? `<div class="ioshint">${esc(t("iosHint"))}</div>` : ""}${kilavuzLinks()}</div></div>`;
}
const viewLoading = () => viewSimple("", `<p class="muted">${esc(t("loading"))}</p>`);
function viewLogin() {
  const create = S.loginMode === "create";
  viewSimple(create ? t("firstSetup") : t("login"), `
    ${create ? `<p class="muted">${esc(t("firstSetupNote"))}</p><label>${esc(t("adSoyad"))}<input id="lAd" autocomplete="name"></label>` : ""}
    <label>${esc(t("email"))}<input id="lEmail" type="email" autocomplete="username" inputmode="email"></label>
    <label>${esc(t("password"))}<input id="lPass" type="password" autocomplete="${create ? "new-password" : "current-password"}"></label>
    <button class="primary wide" type="button" data-a="${create ? "doCreate" : "doLogin"}">${esc(create ? t("createAcc") : t("login"))}</button>
    <div class="links">${create ? `<button type="button" class="link" data-a="mode" data-m="login">${esc(t("haveAcc"))}</button>`
      : `<button type="button" class="link" data-a="forgot">${esc(t("forgot"))}</button><button type="button" class="link" data-a="mode" data-m="create">${esc(t("firstSetup"))}</button>`}</div>`);
}
function viewSetup() {
  viewSimple(t("setupTitle"), `<p>${esc(t("setupText"))}</p>
    <label>${esc(t("adSoyad"))}<input id="sAd" value="${esc(S.pendingName || "")}"></label>
    <label>${esc(t("gorev"))}<input id="sGorev" placeholder="${esc(t("phGorev"))}"></label>
    <button class="primary wide" type="button" data-a="doSetup">${esc(t("setupBtn"))}</button>
    <button type="button" class="link" data-a="logout">${esc(t("logout"))}</button>`);
}
async function viewRegister() {
  viewLoading();
  let firms = [];
  try { const q = await getDocs(collection(db, "firmalar")); firms = q.docs.map((d) => ({ id: d.id, ...d.data() })).filter((f) => f.aktif !== false).sort((a, b) => (b.bizim ? 1 : 0) - (a.bizim ? 1 : 0) || (a.ad || "").localeCompare(b.ad || "")); } catch {}
  S.regFirms = firms;
  viewSimple(t("regTitle"), `<p>${esc(t("regText"))}</p>
    <label>${esc(t("adSoyad"))}<input id="rAd" value="${esc(S.pendingName || "")}"></label>
    <label>${esc(t("gorev"))}<input id="rGorev" placeholder="${esc(t("phGorev"))}"></label>
    <label>${esc(t("regKurum"))}<select id="rFirma"><option value="">${esc(t("chooseFirm"))}</option>${firms.map((f) => `<option value="${esc(f.id)}">${esc(t("personeli", f.ad))}</option>`).join("")}</select></label>
    <label class="check" id="rYonWrap" hidden><input type="checkbox" id="rYon"> ${esc(t("regYon"))}</label>
    ${firms.length ? "" : `<p class="note">${esc(t("regNoFirms"))}</p>`}
    <p class="note">${esc(t("regRoleNote"))}</p>
    <button class="primary wide" type="button" data-a="doRegister">${esc(t("regSend"))}</button>
    <button type="button" class="link" data-a="logout">${esc(t("logout"))}</button>`);
  const sync = () => { const f = firms.find((x) => x.id === $("#rFirma").value); $("#rYonWrap").hidden = !f || !!f.bizim; };
  $("#rFirma").addEventListener("change", sync); sync();
}
function viewNoAccess(inactive) {
  viewSimple(t("noAccessTitle"), `<p>${esc(inactive ? t("inactiveText") : t("noAccessText"))}</p><p class="muted">${esc(S.user?.email || "")}</p>
    <button type="button" class="wide" data-a="logout">${esc(t("logout"))}</button>`);
}

/* ---------- ana ekran ---------- */
function viewMain() {
  const st = isStaff();
  view.innerHTML = `${offBanner()}<div class="wrap">
    <div class="phero">
      <div class="phtop"><img class="phlogo" src="img/logo-beyaz.png" alt="Обручева 30">${langToggle()}</div>
      <div><h1>${esc(t("appName"))}</h1><div class="sub" id="hsub">${subTxt()}</div></div>
    </div>
    <div class="hbtns">
      ${canMoney() ? `<button type="button" class="blue" data-a="ks">${esc(t("ksBtn"))}</button>` : ""}
      <button type="button" data-a="profile">${esc(t("profile"))}</button>
      ${isAdmin() ? `<button type="button" data-a="admin">${esc(t("adminPanel"))}<span class="badge" id="pendBadge" hidden></span></button>` : ""}
    </div>
    <div class="stats" id="stats"></div>
    ${st ? `<div id="ozet"></div>` : ""}
    <div class="tools">
      <input id="q" type="search" placeholder="${esc(t("search"))}" value="${esc(S.q)}">
      ${st ? `<select id="fFirm"></select>` : ""}
      <select id="fDn"></select><select id="fKorpus"></select>
      <select id="fTip"><option value="">${esc(t("allTip"))}</option><option value="P">${esc(t("tipP"))}</option><option value="S">${esc(t("tipS"))}</option></select>
      <select id="fSira" aria-label="${esc(t("sira"))}"><option value="eski">${esc(t("siraEski"))}</option><option value="yeni">${esc(t("siraYeni"))}</option></select>
    </div>
    <div id="bulk"></div>
    <div class="list" id="list"></div>
  </div>
  <button class="primary fab" type="button" data-a="new">${esc(t("newBtn"))}</button>`;
  renderSelects(); renderList(); drawBadge();
}
const subTxt = () => esc(S.profile.ad || S.user.email) + " · " + esc(rolN(S.profile.rol)) + (isTas() && S.profile.yonetici ? " (" + esc(t("yonShort")) + ")" : "") + (S.profile.firmaId && S.firms[S.profile.firmaId] ? " · " + esc(S.firms[S.profile.firmaId].ad) : "");
function renderSelects() {
  const hs = $("#hsub"); if (hs) hs.innerHTML = subTxt();
  const ff = $("#fFirm"); if (ff) { ff.innerHTML = `<option value="">${esc(t("allFirm"))}</option>` + firmList(true).map((f) => `<option value="${esc(f.id)}">${esc(f.ad)}</option>`).join(""); ff.value = S.firm; }
  const fd = $("#fDn");
  if (fd) {
    const ds = S.donem.filter((d) => !S.firm || d.firmaId === S.firm).sort((a, b) => (a.firmaId || "").localeCompare(b.firmaId || "") || ksSort(a, b));
    const multi = new Set(ds.map((d) => d.firmaId)).size > 1;
    fd.innerHTML = `<option value="">${esc(t("allDonem"))}</option>` + ds.map((d) => `<option value="${esc(d._id)}">${esc(ksAd(d))}${multi || isStaff() ? " · " + esc(firmAd(d.firmaId)) : ""} (${fmt(d.bas)}–${d.son ? fmt(d.son) : "…"})</option>`).join("") + `<option value="-">${esc(t("noDonem"))}</option>`;
    if (S.dn && S.dn !== "-" && !ds.some((d) => d._id === S.dn)) S.dn = "";
    fd.value = S.dn;
  }
  const fk = $("#fKorpus");
  if (fk) { const ks = [...new Set(S.items.map((k) => String(k.korpus || "")).filter(Boolean))].sort(); fk.innerHTML = `<option value="">${esc(t("allKorpus"))}</option>` + ks.map((k) => `<option value="${esc(k)}">${esc(t("korpus"))} ${esc(k)}</option>`).join(""); fk.value = S.korpus; }
  const ft = $("#fTip"); if (ft) ft.value = S.tip;
  const fs = $("#fSira"); if (fs) fs.value = S.sira === "yeni" ? "yeni" : "eski";
}
const matchQ = (k, q) => !q || [noStr(k), k.tarih && fmt(k.tarih), "Ø" + k.cap, k.cap, k.korpus, k.sekcia, k.etaj, k.yer, k.not, firmAd(k.firmaId), k.acanAd, tipN(k.tip)].join(" ").toLocaleLowerCase().includes(q);
function baseFilter(k, { firm = true } = {}) {
  if (firm && S.firm && k.firmaId !== S.firm) return false;
  if (S.dn) { const d = donemOf(k, S.donem); if (S.dn === "-" ? d : d?._id !== S.dn) return false; }
  if (S.korpus && String(k.korpus || "") !== S.korpus) return false;
  if (S.tip && (k.tip === "S" ? "S" : "P") !== S.tip) return false;
  return matchQ(k, S.q.trim().toLocaleLowerCase());
}
function renderOzet() {
  const el = $("#ozet"); if (!el) return;
  const pool = S.items.filter((k) => baseFilter(k, { firm: false }));
  const by = {};
  for (const k of pool) { const f = k.firmaId || ""; (by[f] ||= { p: 0, list: [] }); if (k.durum === "bekliyor") by[f].p++; if (k.durum === "onay") by[f].list.push(k); }
  const rows = Object.entries(by).map(([id, v]) => { const h = hesapla(v.list, S.fiyat[id]); return { id, ad: firmAd(id), p: v.p, mp: h.top.mp, tl: h.top.tl }; }).sort((a, b) => b.mp - a.mp);
  if (!rows.length) { el.innerHTML = ""; return; }
  el.innerHTML = `<div class="ozet"><div class="ozh">${esc(t("ozetT"))}</div><table class="oz"><thead><tr><th>${esc(t("ozFirm"))}</th><th class="nr">${esc(t("ozPend"))}</th><th class="nr">${esc(t("ozMp"))}</th><th class="nr">${esc(t("ozTl"))}</th></tr></thead><tbody>
    ${rows.map((r) => `<tr data-a="ozFirm" data-id="${esc(r.id)}" class="${S.firm === r.id ? "sel" : ""}"><td>${esc(r.ad)}</td><td class="n v">${r.p}</td><td class="n c">${nf(r.mp)}</td><td class="n w">${nf(r.tl, 0)}</td></tr>`).join("")}</tbody></table><p class="note">${esc(t("ozNote"))}</p></div>`;
}
function renderList() {
  const stats = $("#stats"), list = $("#list"); if (!stats || !list) return;
  if (S.ready) renderOzet();
  const base = S.items.filter((k) => baseFilter(k));
  const n = (d) => base.filter((k) => k.durum === d).length;
  const mp = r2(base.filter((k) => k.durum === "onay").reduce((a, k) => a + mpOf(k), 0));
  const tiles = [["bekliyor", "check", n("bekliyor")], ["onay", "closed", n("onay")], ["red", "open", n("red")]];
  stats.innerHTML = tiles.map(([f, cls, v]) => `<button class="stat ${cls}" type="button" data-a="filt" data-f="${f}" aria-pressed="${S.filt === f}"><b>${S.ready ? v : "–"}</b><span>${esc(t("st_" + f))}</span></button>`).join("")
    + `<div class="stat mp"><b>${S.ready ? nf(mp, mp >= 1000 ? 0 : 1) : "–"}</b><span>${esc(t("st_mp"))}</span></div>`;
  const rows = base.filter((k) => !S.filt || k.durum === S.filt)
    .sort((a, b) => (S.sira === "yeni" ? -1 : 1) * ((a.tarih || "").localeCompare(b.tarih || "") || (a.no || 1e9) - (b.no || 1e9) || (a.olusturma || "").localeCompare(b.olusturma || "")));
  const bulk = $("#bulk"), pend = rows.filter((k) => k.durum === "bekliyor" && !k._pending);
  if (bulk) bulk.innerHTML = isStaff() && pend.length > 1 ? `<button type="button" class="ok wide" data-a="bulk" data-n="${pend.length}">${esc(t("bulkApprove", pend.length))}</button>` : "";
  if (!S.ready) { list.innerHTML = `<div class="empty">${esc(t("loading"))}</div>`; return; }
  if (!rows.length) { list.innerHTML = `<div class="empty">${esc(S.items.length ? t("noMatch") : isTas() ? t("emptyTas") : t("emptyStaff"))}</div>`; return; }
  const show = rows.slice(0, LIM);
  list.innerHTML = show.map((k) => {
    const th = (k.fotolar || [])[0]?.th;
    return `<button class="item d-${esc(k.durum)}" type="button" data-a="det" data-id="${esc(k._id)}">
      ${th && th.startsWith("data:image/") ? `<img class="thumb" src="${esc(th)}" alt="">` : `<div class="thumb cap">Ø${esc(k.cap)}</div>`}
      <div><h3>${esc(noStr(k))} · ${k.ozet ? "Ø " + esc(BANTLAR[kBant(k)].k) : "Ø" + esc(k.cap)} · ${esc(tipN(k.tip))}</h3>
      <div class="meta"><span><b>${k.ozet ? `${esc(t("ozetKayit"))} = ${nf(mpOf(k))} м.п.` : `${nf(k.kalinlik, String(k.kalinlik).split(".")[1]?.length > 2 ? 3 : 2)} м × ${esc(k.adet)} = ${nf(mpOf(k))} м.п.`}</b></span><span>${esc(yerStr(k))}</span></div>
      <div class="meta mt"><span class="dur">${esc(durN(k.durum))}</span><span>${esc(fmt(k.tarih))}</span>${isStaff() ? `<span>${esc(firmAd(k.firmaId))}</span>` : ""}
      ${k._pending ? `<span class="pend">${esc(t("pending"))}</span>` : ""}</div></div></button>`;
  }).join("") + (rows.length > LIM ? `<button type="button" class="wide" data-a="more">+ ${rows.length - LIM}</button>` : "");
}
let LIM = 150;

/* ---------- karot formu ---------- */
let F = null;
const LAST = "kr-son";
function openForm(item, keep) {
  const last = (() => { try { return JSON.parse(ls.get(LAST, "{}")); } catch { return {}; } })();
  const v = item || keep || { tarih: today(), korpus: last.korpus || "", sekcia: last.sekcia || "", etaj: last.etaj || "", tip: last.tip || "P", cap: last.cap || "", kalinlik: last.kalinlik || "", adet: "", yer: "", not: "", firmaId: isTas() ? S.profile.firmaId : last.firmaId || "" };
  F = { id: item?._id || null, photos: item ? (item.fotolar || []).map((p) => ({ ...p })) : [], removed: [], tip: v.tip === "S" ? "S" : "P", cap: v.cap };
  const firms = karotFirms();
  const dl = (key) => [...new Set(S.items.map((k) => k[key]).filter(Boolean).map(String))].sort().map((x) => `<option value="${esc(x)}">`).join("");
  openSheet(`${bar(item ? t("editTitle") + " " + noStr(item) : t("newTitle"), `<button class="primary" type="button" data-a="saveForm">${esc(t("save"))}</button>`)}
  <div class="form">
    <div class="row"><label>${esc(t("tarih"))}<input id="fTarih" type="date" value="${esc(v.tarih || today())}" max="${today()}"></label>
    ${isStaff() ? `<label>${esc(t("firm"))}<select id="fFirma"><option value="">${esc(t("chooseFirm"))}</option>${firms.map((f) => `<option value="${esc(f.id)}">${esc(f.ad)}</option>`).join("")}</select></label>` : ""}</div>
    <div class="row three">
      <label>${esc(t("korpus"))}<input id="fmKorpus" list="dlK" inputmode="numeric" value="${esc(v.korpus)}"></label>
      <label>${esc(t("sekcia"))}<input id="fmSekcia" list="dlS" inputmode="numeric" value="${esc(v.sekcia)}"></label>
      <label>${esc(t("etaj"))}<input id="fmEtaj" list="dlE" placeholder="${esc(t("phEtaj"))}" value="${esc(v.etaj)}"></label>
    </div>
    <div><div class="lbl">${esc(t("tip"))}</div><div class="seg" id="fTipSeg"></div></div>
    <div><div class="lbl">${esc(t("cap"))}</div><div class="chips" id="fCaps"></div>
      <input id="fCap" type="number" inputmode="numeric" min="20" max="1000" step="1" placeholder="${esc(t("capOther"))}" value="${esc(v.cap)}"></div>
    <div class="row">
      <div><label>${esc(t("kalinlik"))}<input id="fKal" type="text" inputmode="decimal" value="${esc(v.kalinlik)}"></label><div class="chips sm" id="fKals">${KALINLIKLAR.map((x) => `<button type="button" data-a="kal" data-v="${x}">${nf(x, String(x).split(".")[1]?.length > 1 ? 2 : 1)}</button>`).join("")}</div></div>
      <div><label>${esc(t("adet"))}<input id="fAdet" type="number" inputmode="numeric" min="1" step="1" value="${esc(v.adet)}"></label><div class="chips sm">${[-1, 1, 5].map((x) => `<button type="button" data-a="adetAdd" data-v="${x}">${x > 0 ? "+" + x : x}</button>`).join("")}</div></div>
    </div>
    <div class="calc" id="fCalc"></div>
    <label>${esc(t("yer"))}<input id="fYer" placeholder="${esc(t("phYer"))}" value="${esc(v.yer || "")}"></label>
    <div><div class="lbl">${esc(t("photos"))}</div><div class="photos" id="fPhotos"></div></div>
    <label>${esc(t("not"))}<textarea id="fNot" rows="2">${esc(v.not || "")}</textarea></label>
    <div class="pdfrow">${item ? "<span></span>" : `<button type="button" data-a="saveForm" data-new="1">${esc(t("saveNew"))}</button>`}<button class="primary" type="button" data-a="saveForm">${esc(t("save"))}</button></div>
    <datalist id="dlK">${dl("korpus")}</datalist><datalist id="dlS">${dl("sekcia")}</datalist><datalist id="dlE">${dl("etaj")}</datalist>
  </div>`, "sheet", "form");
  if ($("#fFirma")) $("#fFirma").value = v.firmaId || (firms.length === 1 ? firms[0].id : "");
  drawTip(); drawCaps(); drawFormPhotos(); calc();
}
function drawTip() { $("#fTipSeg").innerHTML = ["P", "S"].map((k) => `<button type="button" data-a="tipSel" data-v="${k}" aria-pressed="${F.tip === k}">${esc(tipN(k))}</button>`).join(""); }
function drawCaps() { const c = String($("#fCap").value); $("#fCaps").innerHTML = CAPLAR.map((x) => `<button type="button" data-a="capSel" data-v="${x}" aria-pressed="${c === String(x)}">${x}</button>`).join(""); }
function drawFormPhotos() {
  $("#fPhotos").innerHTML = F.photos.map((p, k) => `<figure><img src="${esc(p.th)}" alt=""><button type="button" class="x" data-a="rmPhoto" data-k="${k}" aria-label="✕">✕</button></figure>`).join("")
    + (F.photos.length < 4 ? `<button type="button" class="addph" data-a="addPhoto">${esc(t("addPhoto"))}</button>` : "");
}
function formFirm() { return isTas() ? S.profile.firmaId : $("#fFirma")?.value || ""; }
function calc() {
  const el = $("#fCalc"); if (!el) return;
  const cap = num($("#fCap").value), kal = num($("#fKal").value), ad = num($("#fAdet").value);
  if (!(cap > 0)) { el.innerHTML = ""; return; }
  const fid = formFirm(), bi = bantIdx(cap, S.fiyat[fid]), mp = kal > 0 && ad > 0 ? r2(kal * ad) : 0;
  const f = fiyatOf(S.fiyat[fid], F.tip, bi), canPrice = canMoney();
  el.innerHTML = `<div><span class="muted">${esc(t("kalem"))}:</span> <b>${kalemNo(F.tip, bi)}</b> · ${esc(kalemAd(F.tip, bi))}</div>
    <div class="big2">${esc(t("mpCalc"))}: <b>${mp ? nf(mp) : "—"} м.п.</b>${canPrice && fid ? ` · ${f ? `${esc(rub(f))}/м.п. → <b>${esc(rub(mp * f))}</b>` : `<span class="muted">${esc(t("noPriceSet"))}</span>`}` : ""}</div>`;
}
async function saveForm(andNew) {
  const tarih = $("#fTarih").value, cap = num($("#fCap").value), kal = num($("#fKal").value), adet = num($("#fAdet").value), firmaId = formFirm();
  if (!tarih) return toast(t("needDate"));
  if (!firmaId) return toast(t("needFirm"));
  if (!(cap >= 20 && cap <= 1500)) { $("#fCap").focus(); return toast(t("needCap")); }
  if (!(kal >= 0.05 && kal <= 3)) { $("#fKal").focus(); return toast(t("needKal")); }
  if (!(adet >= 1 && Number.isInteger(adet))) { $("#fAdet").focus(); return toast(t("needAdet")); }
  const prev = F.id ? S.items.find((x) => x._id === F.id) : null;
  const now = new Date().toISOString(), me = S.profile.ad || S.user.email;
  const data = {
    tarih, firmaId, korpus: $("#fmKorpus").value.trim(), sekcia: $("#fmSekcia").value.trim(), etaj: $("#fmEtaj").value.trim(),
    tip: F.tip, cap: Math.round(cap), kalinlik: Math.round(kal * 1000) / 1000, adet, mp: r2(kal * adet),
    yer: $("#fYer").value.trim(), not: $("#fNot").value.trim(), fotolar: F.photos.map((p) => ({ id: p.id, th: p.th })), guncelleme: now,
  };
  const b = writeBatch(db);
  let id = F.id;
  if (!prev) {
    const ref = doc(collection(db, "karot")); id = ref.id;
    const onay = isStaff();
    b.set(ref, { ...data, durum: onay ? "onay" : "bekliyor", acan: S.user.uid, acanAd: me, olusturma: now,
      ...(onay ? { onaylayan: me, onayT: now } : {}), gecmis: [{ t: now, k: "new", u: me }, ...(onay ? [{ t: now, k: "onay", u: me }] : [])] });
  } else {
    const resub = isTas() && prev.durum === "red";
    b.update(doc(db, "karot", id), { ...data, ...(isTas() ? { durum: "bekliyor" } : {}), gecmis: [...(prev.gecmis || []), { t: now, k: resub ? "tekrar" : "edit", u: me }] });
  }
  F.photos.filter((p) => p.isNew).forEach((p) => { b.set(doc(db, "karot", id, "foto", p.id), { d: p.full }); fullCache.set(p.id, p.full); });
  F.removed.forEach((pid) => b.delete(doc(db, "karot", id, "foto", pid)));
  ls.set(LAST, JSON.stringify({ korpus: data.korpus, sekcia: data.sekcia, etaj: data.etaj, tip: data.tip, cap: data.cap, kalinlik: data.kalinlik, firmaId }));
  const p = b.commit(); p.then(assignNumbers, () => {});
  await commitSoft(p);
  if (andNew) { openForm(null, { ...data, adet: "", yer: "", not: "", fotolar: [] }); toast(t("savedNew")); $("#fAdet").focus(); }
  else { closeSheet("sheet"); if (prev) { openDet(id); } toast(t("saved")); }
}
// Numara (К-001…) internet varken verilir
let numbering = false;
async function assignNumbers() {
  if (numbering || !navigator.onLine || !S.user || !S.profile) return;
  const todo = S.items.filter((k) => !k.no && !k._pending && (isStaff() || (k.acan === S.user.uid && k.durum === "bekliyor"))).sort((a, b) => (a.olusturma || "").localeCompare(b.olusturma || ""));
  if (!todo.length) return;
  numbering = true;
  try {
    for (const k of todo) {
      await runTransaction(db, async (tx) => {
        const cRef = doc(db, "config", "counter"), kRef = doc(db, "karot", k._id);
        const [c, cur] = [await tx.get(cRef), await tx.get(kRef)];
        if (!cur.exists() || cur.data().no) return;
        const n = (c.exists() ? c.data().n : 0) + 1;
        tx.set(cRef, { n }); tx.update(kRef, { no: n });
      });
    }
  } catch (e) { console.warn("numara", e?.code); }
  numbering = false;
}

/* ---------- detay ---------- */
let curId = null, D = { mode: "" };
function openDet(id) { curId = id; D = { mode: "" }; renderDet(); $("#sheet").dataset.kind = "det"; $("#sheet").classList.add("on"); $("#sheet").scrollTop = 0; }
const HIST = { new: "h_new", edit: "h_edit", onay: "h_onay", red: "h_red", tekrar: "h_tekrar" };
function renderDet() {
  const k = S.items.find((x) => x._id === curId), s = $("#sheet");
  if (!k) { s.classList.remove("on"); return; }
  const st = isStaff(), tas = isTas(), own = tas && k.durum !== "onay";
  const bi = kBant(k, S.fiyat[k.firmaId]), f = fiyatOf(S.fiyat[k.firmaId], k.tip === "S" ? "S" : "P", bi), dn = donemOf(k, S.donem);
  let action = "";
  if (st) action = D.mode === "red"
    ? `<div class="sigbox"><label>${esc(t("rejectNote"))}<textarea id="redNot" rows="2"></textarea></label><div class="pdfrow"><button type="button" data-a="mode2" data-m="">${esc(t("cancel"))}</button><button class="primary" type="button" data-a="doRed">${esc(t("reject"))}</button></div></div>`
    : `<div class="pdfrow">${k.durum !== "onay" ? `<button class="ok" type="button" data-a="doOnay">${esc(t("approve"))}</button>` : "<span></span>"}${k.durum !== "red" ? `<button type="button" data-a="mode2" data-m="red">${esc(t("reject"))}</button>` : "<span></span>"}</div>`;
  if (own && k.durum === "red") action += `<button class="primary wide" type="button" data-a="edit">${esc(t("resubmit"))}</button>`;
  s.innerHTML = `${bar(noStr(k), (st || own) && !k.ozet ? `<button type="button" data-a="edit">${esc(t("edit"))}</button>` : "")}
  <div class="form">
    <h2>${k.ozet ? "Ø " + esc(BANTLAR[bi].k) : "Ø" + esc(k.cap)} · ${esc(tipN(k.tip))} · ${nf(mpOf(k))} м.п.</h2>
    ${k.ozet ? `<div class="pendbox">${esc(t("ozetNote"))}</div>` : ""}
    ${k._pending ? `<div class="pendbox">${esc(t("pendingLong"))}</div>` : ""}
    ${k.durum === "red" && k.redNot ? `<div class="redbox"><b>${esc(t("redNot"))}:</b> ${esc(k.redNot)}</div>` : ""}
    <dl class="kv">
      <dt>${esc(t("durum"))}</dt><dd><b class="d-${esc(k.durum)}">${esc(durN(k.durum))}</b></dd>
      <dt>${esc(t("tarih"))}</dt><dd>${esc(fmt(k.tarih))}${dn ? " · " + esc(ksAd(dn)) : ""}</dd>
      <dt>${esc(t("firm"))}</dt><dd>${esc(firmAd(k.firmaId))}</dd>
      <dt>${esc(t("korpus"))} / ${esc(t("sekcia"))} / ${esc(t("etaj"))}</dt><dd>${esc(k.korpus || "—")} / ${esc(k.sekcia || "—")} / ${esc(k.etaj || "—")}</dd>
      ${k.yer ? `<dt>${esc(t("yer"))}</dt><dd>${esc(k.yer)}</dd>` : ""}
      ${k.ozet ? `<dt>${esc(t("mpCalc"))}</dt><dd><b>${nf(mpOf(k))} м.п.</b></dd>` : `<dt>${esc(t("cap"))}</dt><dd>Ø${esc(k.cap)}</dd>
      <dt>${esc(t("kalinlik"))}</dt><dd>${esc(k.kalinlik)} м × ${esc(k.adet)} = <b>${nf(mpOf(k))} м.п.</b></dd>`}
      <dt>${esc(t("kalem"))}</dt><dd>${kalemNo(k.tip === "S" ? "S" : "P", bi)} · ${esc(kalemAd(k.tip === "S" ? "S" : "P", bi))}</dd>
      ${canMoney() ? `<dt>${esc(t("tutar"))}</dt><dd>${f ? `${esc(rub(f))} × ${nf(mpOf(k))} = <b>${esc(rub(mpOf(k) * f))}</b>` : `<span class="muted">${esc(t("noPriceSet"))}</span>`}</dd>` : ""}
      <dt>${esc(t("acan"))}</dt><dd>${esc(k.acanAd || "—")} · ${esc(fmtDT(k.olusturma))}</dd>
      ${k.onaylayan && k.durum === "onay" ? `<dt>${esc(t("onaylayan"))}</dt><dd>${esc(k.onaylayan)} · ${esc(fmtDT(k.onayT))}</dd>` : ""}
      ${k.not ? `<dt>${esc(t("not"))}</dt><dd class="pre">${esc(k.not)}</dd>` : ""}
    </dl>
    ${action}
    ${(k.fotolar || []).map((p) => `<div class="big"><img data-full="${esc(p.id)}" src="${esc(p.th)}" alt=""></div>`).join("") || `<div class="empty">${esc(t("noPhoto"))}</div>`}
    <div class="hist">${(k.gecmis || []).map((h) => `<div>${esc(fmtDT(h.t))} — ${esc(t(HIST[h.k] || h.k))}${h.u ? " · " + esc(h.u) : ""}${h.n ? ": " + esc(h.n) : ""}</div>`).join("")}</div>
    ${isAdmin() || own ? `<button type="button" class="danger" data-a="del">${esc(t("del"))}</button>` : ""}
  </div>`;
  s.querySelectorAll("img[data-full]").forEach(async (im) => {
    const p = (k.fotolar || []).find((x) => x.id === im.dataset.full);
    if (p) { const src = await fullPhoto(k._id, p); if (src && src.startsWith("data:image/")) im.src = src; }
  });
}
async function setDurum(k, durum, note) {
  const now = new Date().toISOString(), me = S.profile.ad || S.user.email;
  const patch = { durum, guncelleme: now, gecmis: [...(k.gecmis || []), { t: now, k: durum, u: me, ...(note ? { n: note } : {}) }] };
  if (durum === "onay") Object.assign(patch, { onaylayan: me, onayT: now, redNot: "" });
  if (durum === "red") Object.assign(patch, { redNot: note || "" });
  await commitSoft(updateDoc(doc(db, "karot", k._id), patch));
}

/* ---------- КС (hakediş) ---------- */
function openKs() {
  if (!canMoney()) return;
  if (isTas()) S.ksFirm = S.profile.firmaId;
  else if (!S.ksFirm || !S.firms[S.ksFirm]) S.ksFirm = S.firm || karotFirms()[0]?.id || "";
  $("#sheet").dataset.kind = "ks"; renderKs(); $("#sheet").classList.add("on"); $("#sheet").scrollTop = 0;
}
function renderKs() {
  const fid = S.ksFirm, firma = S.firms[fid];
  const ds = S.donem.filter((d) => d.firmaId === fid).sort((a, b) => ksSort(b, a));
  const fk = S.items.filter((k) => k.firmaId === fid), onay = fk.filter((k) => k.durum === "onay");
  const out = onay.filter((k) => !donemOf(k, ds)).length;
  const fiyat = S.fiyat[fid];
  const cards = ds.slice().reverse().map((d) => {
    const list = onay.filter((k) => donemOf(k, [d])), h = hesapla(list, fiyat);
    const pend = fk.filter((k) => k.durum === "bekliyor" && donemOf(k, [d])).length;
    return `<div class="kscard"><div class="kshead"><b>${esc(ksAd(d))}</b><span>${esc(fmt(d.bas))} – ${d.son ? esc(fmt(d.son)) : esc(t("ksOpen"))}</span>${isStaff() ? `<button type="button" class="link" data-a="ksEdit" data-id="${esc(d._id)}">${esc(t("edit"))}</button>` : ""}</div>
      <div class="ksnum"><span><b>${nf(h.top.mp)}</b> м.п.</span><span><b>${esc(rub(h.top.tl))}</b></span><span class="muted">${list.length} ${esc(t("recs"))} · ${list.reduce((a, k) => a + (Number(k.adet) || 0), 0)} ${esc(t("holes"))}</span></div>
      ${h.satir.length ? `<table class="oz kst"><tbody>${h.satir.map((s) => `<tr><td>${s.no}. ${esc(tipN(s.tip))} Ø ${esc(BANTLAR[s.bi].k)}</td><td class="n">${nf(s.mp)}</td><td class="n">${s.f ? nf(s.tl, 0) : "—"}</td></tr>`).join("")}</tbody></table>` : ""}
      ${pend ? `<div class="pendbox">${esc(t("ksPend", pend))}</div>` : ""}
      ${d.imza?.t ? `<div class="note">${esc(t("signedAt"))} ${esc(d.imza.recName || "")} · ${esc(fmtDT(d.imza.t))}</div>` : ""}
      <div class="pdfrow"><button class="blue" type="button" data-a="ksPdf" data-id="${esc(d._id)}" data-l="ru">${esc(t("pdfRu"))}</button><button class="blue" type="button" data-a="ksPdf" data-id="${esc(d._id)}" data-l="tr">${esc(t("pdfTr"))}</button></div></div>`;
  }).join("");
  $("#sheet").innerHTML = `${bar(t("ksTitle"))}<div class="form">
    ${isStaff() ? `<label>${esc(t("firm"))}<select id="ksFirm">${firmList(true).filter((f) => !f.bizim || S.items.some((k) => k.firmaId === f.id)).map((f) => `<option value="${esc(f.id)}" ${f.id === fid ? "selected" : ""}>${esc(f.ad)}</option>`).join("")}</select></label>` : `<h2>${esc(firma?.ad || "")}</h2>`}
    <p class="note">${esc(t("ksNote"))}</p>
    ${fid ? `<button class="ok wide" type="button" data-a="ksExcel">${esc(t("excelFirm"))}</button>` : ""}
    ${isStaff() && fid ? `<button class="primary wide" type="button" data-a="ksEdit">${esc(t("ksNew"))}</button>` : ""}
    ${out ? `<div class="pendbox">${esc(t("ksOut", out))}</div>` : ""}
    ${cards || `<div class="empty">${esc(t("ksEmpty"))}</div>`}
  </div>`;
}
function openKsEdit(id) {
  const d = id ? S.donem.find((x) => x._id === id) : null, fid = S.ksFirm;
  const ds = S.donem.filter((x) => x.firmaId === fid && !x.elle).sort((a, b) => ksSort(b, a)), last = ds[0];
  const first = S.items.filter((k) => k.firmaId === fid && k.durum !== "red" && !donemOf(k, ds)).map((k) => k.tarih).sort()[0];
  const nx = (s) => { if (!s) return today(); const x = new Date(s + "T12:00:00Z"); x.setUTCDate(x.getUTCDate() + 1); return x.toISOString().slice(0, 10); };
  openSheet(`${bar(t("ksEdit") + " · " + firmAd(fid), `<button class="primary" type="button" data-a="ksSave" ${d ? `data-id="${esc(d._id)}"` : ""}>${esc(t("save"))}</button>`)}
  <div class="form">
    <label>${esc(t("ksNo"))}<input id="kNo" type="number" inputmode="numeric" min="1" value="${esc(d?.no ?? (last ? (last.no || 0) + 1 : 1))}"></label>
    <label>${esc(t("ksAdL"))}<input id="kAd" value="${esc(d?.ad || "")}" placeholder="${esc(t("ksAdPh"))}"></label>
    ${d?.elle ? `<p class="note">${esc(t("ksElleNote"))}</p>` : ""}
    <div class="row"><label>${esc(t("ksBas"))}<input id="kBas" type="date" value="${esc(d?.bas || (last?.son ? nx(last.son) : first || today()))}"></label>
    <label>${esc(t("ksSon"))}<input id="kSon" type="date" value="${esc(d ? d.son || "" : today())}"></label></div>
    ${d && isAdmin() ? `<button type="button" class="danger" data-a="ksDel" data-id="${esc(d._id)}">${esc(t("ksDel"))}</button>` : ""}
  </div>`, "sheet2", "ksedit");
}
async function ksSave(id) {
  const no = parseInt($("#kNo").value, 10), bas = $("#kBas").value, son = $("#kSon").value || "";
  if (!(no > 0) || !bas) return toast(t("needDate"));
  if (son && son < bas) return toast(t("ksBadDates"));
  const me = id ? S.donem.find((x) => x._id === id) : null;
  const clash = !me?.elle && S.donem.some((x) => x._id !== id && !x.elle && x.firmaId === S.ksFirm && x.bas <= (son || "9999") && bas <= (x.son || "9999"));
  if (clash) return toast(t("ksOverlap"));
  const data = { firmaId: S.ksFirm, no, bas, son, ad: $("#kAd").value.trim(), guncelleme: new Date().toISOString() };
  await commitSoft(id ? updateDoc(doc(db, "donem", id), data) : setDoc(doc(collection(db, "donem")), { ...data, olusturan: S.profile.ad || "" }));
  closeSheet("sheet2"); toast(t("saved"));
}
let xlMod = null, pdfMod = null;
async function ksExcel(btn) {
  const fid = S.ksFirm, firma = S.firms[fid]; if (!firma) return;
  const old = btn.textContent; btn.disabled = true; btn.textContent = t("prep");
  try {
    xlMod ||= await import("./excel.js");
    const b64 = await xlMod.firmaExcel({ firma, fiyat: S.fiyat[fid] || {}, donemler: S.donem.filter((d) => d.firmaId === fid), kayitlar: S.items.filter((k) => k.firmaId === fid), ayar: S.ayar });
    await saveAndShare(`${firma.ad.replace(/[«»"]/g, "")} — алмазное бурение КС ${today().split("-").reverse().join(".")}.xlsx`, b64, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  } catch (e) { console.error(e); toast(t("xlErr")); }
  btn.disabled = false; btn.textContent = old;
}

/* ---------- parmakla imza ---------- */
function sigPad(canvas) {
  const g = canvas.getContext("2d"); let drawing = false, empty = true, last = null;
  const r = canvas.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(r.width * dpr); canvas.height = Math.round(r.height * dpr);
  g.scale(dpr, dpr); g.lineWidth = 2.6; g.lineCap = "round"; g.lineJoin = "round"; g.strokeStyle = g.fillStyle = "#0b2a6b";
  const pos = (e) => { const b = canvas.getBoundingClientRect(); return { x: e.clientX - b.left, y: e.clientY - b.top }; };
  canvas.addEventListener("pointerdown", (e) => { e.preventDefault(); drawing = true; pad.dirty = true; empty = false; try { canvas.setPointerCapture(e.pointerId); } catch {} last = pos(e); g.beginPath(); g.arc(last.x, last.y, 1.3, 0, 7); g.fill(); });
  canvas.addEventListener("pointermove", (e) => { if (!drawing) return; e.preventDefault(); const p = pos(e); g.beginPath(); g.moveTo(last.x, last.y); g.lineTo(p.x, p.y); g.stroke(); last = p; });
  const end = () => { drawing = false; };
  ["pointerup", "pointercancel", "pointerleave"].forEach((ev) => canvas.addEventListener(ev, end));
  const pad = {
    dirty: false, isEmpty: () => empty,
    clear() { g.clearRect(0, 0, canvas.width, canvas.height); empty = true; pad.dirty = true; },
    load(src) { const im = new Image(); im.onload = () => { const b = canvas.getBoundingClientRect(); g.drawImage(im, 0, 0, b.width, b.height); empty = false; }; im.src = src; },
    data() { const c = document.createElement("canvas"); c.width = 600; c.height = Math.round(600 * canvas.height / canvas.width); c.getContext("2d").drawImage(canvas, 0, 0, c.width, c.height); return c.toDataURL("image/png"); },
  };
  return pad;
}
let SIG = null;
const sigKey = () => "kr-imza-" + (S.user?.uid || "");
function openSign(did, lg) {
  const d = S.donem.find((x) => x._id === did); if (!d) return;
  const im = d.imza || {};
  openSheet(`${bar(t("signTitle"))}<div class="form">
    <p class="note">${esc(t("signHint"))}</p>
    <div class="sigbox"><div class="lbl">${esc(t("signAcc"))}</div>
      <label>${esc(t("recName"))}<input id="issName" value="${esc([S.profile.ad, S.profile.gorev].filter(Boolean).join(", "))}"></label>
      <canvas class="pad" id="padIss"></canvas>
      <div class="sigrow"><label class="check"><input type="checkbox" id="remSig" checked> ${esc(t("rememberSig"))}</label><button type="button" data-a="sigClear" data-p="iss">${esc(t("clear"))}</button></div></div>
    <div class="sigbox"><div class="lbl">${esc(t("signDel"))}</div>
      <label>${esc(t("recName"))}<input id="recName" value="${esc(im.recName || "")}" placeholder="${esc(t("phRecName"))}"></label>
      <canvas class="pad" id="padRec"></canvas>
      <div class="sigrow">${im.t ? `<span class="note">${esc(fmtDT(im.t))}</span>` : "<span></span>"}<button type="button" data-a="sigClear" data-p="rec">${esc(t("clear"))}</button></div></div>
    <div class="pdfrow"><button type="button" data-a="pdfGo" data-sign="0">${esc(t("pdfNoSign"))}</button><button class="primary" type="button" data-a="pdfGo" data-sign="1">${esc(t("pdfSign"))}</button></div>
  </div>`, "sheet2", "sign");
  SIG = { did, lg, pads: { iss: sigPad($("#padIss")), rec: sigPad($("#padRec")) } };
  const mine = ls.get(sigKey()); if (mine) SIG.pads.iss.load(mine);
  if (im.rec && im.rec.startsWith("data:image/")) SIG.pads.rec.load(im.rec);
}
async function pdfGo(withSig) {
  if (!SIG) return;
  const d = S.donem.find((x) => x._id === SIG.did); if (!d) return;
  let sig = null;
  if (withSig) {
    const { iss, rec } = SIG.pads;
    if (iss.isEmpty() && rec.isEmpty()) return toast(t("needSign"));
    const issImg = iss.isEmpty() ? "" : iss.data(), recName = $("#recName").value.trim(), issName = $("#issName").value.trim();
    if (issImg && $("#remSig").checked) ls.set(sigKey(), issImg); else if (!$("#remSig").checked) try { localStorage.removeItem(sigKey()); } catch {}
    const im = d.imza || {};
    const recImg = rec.isEmpty() ? "" : rec.dirty ? rec.data() : im.rec || rec.data();
    sig = { iss: issImg, issName, rec: recImg, recName, date: today() };
    if (recImg && (rec.dirty || recName !== (im.recName || ""))) commitSoft(updateDoc(doc(db, "donem", d._id), { imza: { recName, rec: recImg, t: new Date().toISOString(), alan: S.profile.ad || "" } }));
  }
  const lg = SIG.lg; closeSheet("sheet2"); SIG = null;
  await doKsPdf(d, lg, sig, document.querySelector(`#sheet [data-a=ksPdf][data-id="${CSS.escape(d._id)}"][data-l=${lg}]`));
}
async function doKsPdf(d, lg, sig, btn) {
  const old = btn?.textContent; if (btn) { btn.disabled = true; btn.textContent = t("prep"); }
  try {
    pdfMod ||= await import("./pdf.js");
    const firma = S.firms[d.firmaId] || { ad: "" };
    const kayitlar = S.items.filter((k) => k.firmaId === d.firmaId && k.durum === "onay" && donemOf(k, [d]));
    const b64 = await pdfMod.makeKsPdf({ lg, ayar: S.ayar, firma, fiyat: S.fiyat[d.firmaId] || {}, donem: d, kayitlar, sig });
    await saveAndShare(`${ksAd(d)} ${firma.ad.replace(/[«»"]/g, "")} ${fmt(d.bas)}-${d.son ? fmt(d.son) : fmt(today())}${lg === "tr" ? " TR" : ""}.pdf`, b64, "application/pdf");
  } catch (e) { console.error(e); toast(t("pdfErr")); }
  if (btn) { btn.disabled = false; btn.textContent = old; }
}

/* ---------- toplu içe aktarma (admin) ---------- */
let importing = false, IMPLOG = "";
async function topluImport(input) {
  const file = input.files?.[0]; input.value = "";
  const fid = $("#impFirm")?.value;
  const log = (m) => { IMPLOG += m + "\n"; const el = $("#impLog"); if (el) { el.textContent = IMPLOG; el.scrollTop = el.scrollHeight; } };
  if (!file || importing) return;
  if (!fid) return toast(t("needFirm"));
  if (!navigator.onLine) return toast(t("needOnline"));
  importing = true;
  try {
    const JSZip = (await import("jszip")).default;
    const z = await JSZip.loadAsync(file);
    const js = JSON.parse(await z.file("kayitlar.json").async("string"));
    // Dosya başka firmanınsa durdur (Aliteq verisi Albur'a, Albur verisi Aliteq'e girmesin)
    const norm = (x) => String(x || "").toUpperCase().replace(/[^A-ZА-ЯЁ0-9]/g, "");
    if (js.firmaAd && !norm(S.firms[fid]?.ad).includes(norm(js.firmaAd))) { log(t("impWrongFirm", [js.firmaAd, S.firms[fid]?.ad || ""])); toast(t("impWrongFirm", [js.firmaAd, S.firms[fid]?.ad || ""])); importing = false; return; }
    // КС dönemleri (varsa): firma + anahtar ile sabit kimlik; yoksa oluştur, varsa tarihlerini güncelle
    const dId = (key) => fid + "-" + key;
    for (const d of js.donemler || []) {
      const ex = S.donem.find((x) => x._id === dId(d.key));
      const data = { firmaId: fid, no: d.no, ad: d.ad || "", bas: d.bas, son: d.son || "", elle: !!d.elle, guncelleme: new Date().toISOString() };
      if (!ex) await setDoc(doc(db, "donem", dId(d.key)), { ...data, olusturan: S.profile.ad || "" });
      else if (ex.bas !== d.bas || (ex.son || "") !== (d.son || "") || !!ex.elle !== !!d.elle) await updateDoc(doc(db, "donem", dId(d.key)), { bas: d.bas, son: d.son || "", elle: !!d.elle });
    }
    if (js.donemler?.length) log(t("impDonem", js.donemler.length));
    // Dosyanın yerine geçtiği eski kayıtlar (ör. Aliteq КС-7 tarihsiz delik listesi) silinir
    const sil = (js.sil || []).filter((id) => S.items.some((k) => k._id === id && k.firmaId === fid));
    for (let i = 0; i < sil.length; i += 400) {
      const b = writeBatch(db);
      sil.slice(i, i + 400).forEach((id) => { (S.items.find((k) => k._id === id)?.fotolar || []).forEach((p) => b.delete(doc(db, "karot", id, "foto", p.id))); b.delete(doc(db, "karot", id)); });
      await b.commit();
    }
    if (sil.length) log(t("impSil", sil.length));
    const have = new Map(S.items.filter((k) => !sil.includes(k._id)).map((k) => [k._id, k]));
    // Var olan kayıtlarda yalnız КС atamasını güncelle
    const upd = js.kayitlar.filter((r) => have.has(r.id) && ((have.get(r.id).donemId || "") !== (r.donemKey ? dId(r.donemKey) : "") || (have.get(r.id).ksEtiket || "") !== (r.ksEtiket || "")));
    for (let i = 0; i < upd.length; i += 400) {
      const b = writeBatch(db);
      upd.slice(i, i + 400).forEach((r) => b.update(doc(db, "karot", r.id), { donemId: r.donemKey ? dId(r.donemKey) : "", ksEtiket: r.ksEtiket || "" }));
      await b.commit();
    }
    if (upd.length) log(t("impUpd", upd.length));
    const eksik = js.kayitlar.filter((r) => !have.has(r.id) && r.foto && !z.file("foto/" + r.foto + ".jpg"));
    if (eksik.length) log(t("impNoPhoto", eksik.length));
    const yeni = js.kayitlar.filter((r) => !have.has(r.id) && !eksik.includes(r)).sort((a, b) => a.tarih.localeCompare(b.tarih) || a.kaynakNo - b.kaynakNo);
    log(t("impStart", [js.kayitlar.length, js.kayitlar.length - yeni.length]));
    if (!yeni.length) { log(t("impDone", 0)); importing = false; return; }
    const c = await getDoc(doc(db, "config", "counter")); const n0 = c.exists() ? c.data().n : 0;
    await setDoc(doc(db, "config", "counter"), { n: n0 + yeni.length });
    const now = new Date().toISOString(), me = S.profile.ad || S.user.email;
    let done = 0;
    for (let i = 0; i < yeni.length; i += 12) {
      const b = writeBatch(db);
      for (const [j, r] of yeni.slice(i, i + 12).entries()) {
        const ref = doc(db, "karot", r.id), fotolar = [];
        if (r.foto && z.file("foto/" + r.foto + ".jpg")) {
          const th = "data:image/jpeg;base64," + (await z.file("th/" + r.foto + ".jpg").async("base64"));
          const full = "data:image/jpeg;base64," + (await z.file("foto/" + r.foto + ".jpg").async("base64"));
          const pid = r.id + "-f"; fotolar.push({ id: pid, th });
          b.set(doc(db, "karot", r.id, "foto", pid), { d: full });
        }
        b.set(ref, { tarih: r.tarih, firmaId: fid, korpus: r.korpus, sekcia: r.sekcia, etaj: r.etaj, tip: r.tip, cap: r.cap, kalinlik: r.kalinlik, adet: r.adet, mp: r.mp,
          yer: r.yer || "", not: r.not_ || "", ...(r.ozet ? { ozet: true, bant: r.bant, kalemAd: r.kalemAd || "" } : {}), ksEtiket: r.ksEtiket || "", donemId: r.donemKey ? dId(r.donemKey) : "", kaynakNo: r.kaynakNo || 0, kaynak: js.kaynak || "ice-aktarma", fotolar, no: n0 + i + j + 1,
          durum: "onay", acan: S.user.uid, acanAd: me, onaylayan: me, onayT: now, olusturma: now, guncelleme: now, gecmis: [{ t: now, k: "new", u: me, n: t("impHist") }] });
      }
      await b.commit(); done += Math.min(12, yeni.length - i);
      log(t("impProg", [done, yeni.length]));
    }
    log(t("impDone", done)); toast(t("impDone", done));
  } catch (e) { console.error(e); log(t("impErr") + " " + (e.code || e.message || e)); }
  importing = false;
}

/* ---------- profil ---------- */
function openProfile() {
  openSheet(`${bar(t("profile"), `<button class="primary" type="button" data-a="saveProfile">${esc(t("save"))}</button>`)}
  <div class="form">
    <label>${esc(t("adSoyad"))}<input id="pAd" value="${esc(S.profile.ad || "")}"></label>
    <label>${esc(t("gorev"))}<input id="pGorev" value="${esc(S.profile.gorev || "")}" placeholder="${esc(t("phGorev"))}"></label>
    <p class="note">${esc(t("profileNote"))}</p>
    <dl class="kv"><dt>${esc(t("email"))}</dt><dd>${esc(S.user.email)}</dd><dt>${esc(t("rol"))}</dt><dd>${esc(rolN(S.profile.rol))}</dd>${S.profile.firmaId ? `<dt>${esc(t("firm"))}</dt><dd>${esc(firmAd(S.profile.firmaId))}</dd>` : ""}</dl>
    ${kilavuzLinks()}
    <button type="button" data-a="resetMine">${esc(t("changePass"))}</button>
    <button type="button" class="danger" data-a="logout">${esc(t("logout"))}</button>
  </div>`, "sheet", "profile");
}

/* ---------- admin ---------- */
let adminTab = "users";
function drawBadge() { const n = S.users.filter((u) => u.basvuru && u.aktif === false).length, b = $("#pendBadge"); if (b) { b.hidden = !n; b.textContent = n; } }
function openAdmin() { if (S.users.some((u) => u.basvuru && u.aktif === false)) adminTab = "users"; $("#sheet").dataset.kind = "admin"; renderAdmin(); $("#sheet").classList.add("on"); $("#sheet").scrollTop = 0; }
function renderAdmin() {
  const tabs = ["users", "firms", "settings"].map((k) => `<button type="button" data-a="atab" data-t="${k}" aria-pressed="${adminTab === k}">${esc(t("tab_" + k))}</button>`).join("");
  let body = "";
  if (adminTab === "users") {
    const us = S.users.slice().sort((a, b) => (b.basvuru && b.aktif === false) - (a.basvuru && a.aktif === false) || (a.ad || "").localeCompare(b.ad || ""));
    body = `<button class="primary wide" type="button" data-a="userForm">${esc(t("addUser"))}</button>
      <div class="rows">${us.map((u) => `<button type="button" class="urow ${u.aktif === false ? "off" : ""}" data-a="userForm" data-id="${esc(u.id)}">
        <b>${esc(u.ad || "—")}</b><span>${esc(u.email || "")}</span><span class="tag">${esc(rolN(u.rol))}${u.firmaId ? " · " + esc(S.firms[u.firmaId]?.ad || "") : ""}${u.yonetici ? " · " + esc(t("yonShort")) : ""}</span>${u.basvuru && u.aktif === false ? `<span class="tag wait">${esc(t("waitApprove"))}</span>` : u.aktif === false ? `<span class="tag off">${esc(t("passive"))}</span>` : ""}</button>`).join("")}</div>`;
  } else if (adminTab === "firms") {
    body = `<p class="note">${esc(t("firmsNote"))}</p>
      <div class="addrow"><input id="newFirm" placeholder="${esc(t("phFirm"))}"><button class="primary" type="button" data-a="addFirm">${esc(t("add"))}</button></div>
      <div class="rows">${firmList(true).map((f) => `<div class="frow"><input data-fid="${esc(f.id)}" value="${esc(f.ad)}" aria-label="${esc(t("firm"))}">
        <button type="button" data-a="saveFirm" data-id="${esc(f.id)}">${esc(t("save"))}</button>
        ${f.bizim ? "" : `<button type="button" class="blue" data-a="prices" data-id="${esc(f.id)}">${esc(t("prices"))}</button>`}
        <button type="button" class="${f.bizim ? "ok" : ""}" data-a="ownFirm" data-id="${esc(f.id)}" aria-pressed="${!!f.bizim}">${esc(f.bizim ? t("ownFirmOn") : t("ownFirm"))}</button>
        <button type="button" class="danger" data-a="delFirm" data-id="${esc(f.id)}">${esc(t("del2"))}</button></div>`).join("") || `<div class="empty">${esc(t("noFirms"))}</div>`}</div>`;
  } else {
    body = `<p class="note">${esc(t("settingsNote"))}</p>
      <label>${esc(t("setFirma"))}<input id="aFirma" value="${esc(S.ayar.firma || "")}" placeholder="ООО «Енигюн»"></label>
      <label>${esc(t("setProje"))}<input id="aProje" value="${esc(S.ayar.proje || "")}" placeholder="ЖК «…», ул. Обручева, 30"></label>
      <label>${esc(t("setIsveren"))}<input id="aIsveren" value="${esc(S.ayar.isveren || "")}" placeholder="ООО «…»"></label>
      <button class="primary wide" type="button" data-a="saveAyar">${esc(t("save"))}</button>
      <div class="lbl mt">${esc(t("impTitle"))}</div><p class="note">${esc(t("impNote"))}</p>
      <label>${esc(t("firm"))}<select id="impFirm"><option value="">${esc(t("chooseFirm"))}</option>${karotFirms().map((f) => `<option value="${esc(f.id)}" ${S.impFirm === f.id ? "selected" : ""}>${esc(f.ad)}</option>`).join("")}</select></label>
      <label class="btnfile">${esc(t("impPick"))}<input id="impFile" type="file" accept=".zip,application/zip" hidden></label>
      <div id="impLog" class="implog">${esc(IMPLOG)}</div>`;
  }
  $("#sheet").innerHTML = `${bar(t("adminPanel"))}<div class="form"><div class="seg tabs">${tabs}</div>${body}</div>`;
}
function openPrices(fid) {
  const f = S.firms[fid]; if (!f) return;
  const p = S.fiyat[fid] || {};
  const grid = (tip) => BANTLAR.map((b, bi) => `<label class="prow"><span>${kalemNo(tip, bi)}. Ø ${esc(b.k.replace("-", "–"))}${b.k.includes("-") ? "" : "…"}</span><input data-pt="${tip}" data-pi="${bi}" type="text" inputmode="decimal" value="${p[tip]?.[bi] ? esc(p[tip][bi]) : ""}"></label>`).join("");
  openSheet(`${bar(t("priceTitle", f.ad), `<button class="primary" type="button" data-a="savePrices" data-id="${esc(fid)}">${esc(t("save"))}</button>`)}
  <div class="form">
    <label>${esc(t("sozlesme"))}<input id="pSoz" value="${esc(f.sozlesme || "")}" placeholder="${esc(t("phSozlesme"))}"></label>
    <p class="note">${esc(t("priceNote"))}</p>
    <button type="button" data-a="fillAliteq">${esc(t("fillAliteq"))}</button>
    <label class="check"><input type="checkbox" id="pD52" ${p.d52 !== false ? "checked" : ""}> ${esc(t("d52"))}</label>
    <div class="lbl">${esc(t("priceP"))}</div><div class="pgrid">${grid("P")}</div>
    <div class="lbl">${esc(t("priceS"))}</div><div class="pgrid">${grid("S")}</div>
  </div>`, "sheet2", "prices");
}
async function savePrices(fid) {
  const out = { P: Array(BANTLAR.length).fill(0), S: Array(BANTLAR.length).fill(0) };
  document.querySelectorAll("#sheet2 [data-pt]").forEach((inp) => { const v = num(inp.value); out[inp.dataset.pt][+inp.dataset.pi] = v > 0 ? v : 0; });
  if (!navigator.onLine) return toast(t("needOnline"));
  const b = writeBatch(db);
  b.set(doc(db, "fiyat", fid), { ...out, d52: $("#pD52").checked, guncelleme: new Date().toISOString(), u: S.profile.ad || "" });
  b.update(doc(db, "firmalar", fid), { sozlesme: $("#pSoz").value.trim() });
  await commitSoft(b.commit()); closeSheet("sheet2"); toast(t("saved"));
}
function openUserForm(id) {
  const u = id ? S.users.find((x) => x.id === id) : null;
  openSheet(`${bar(u ? t("editUser") : t("addUser"), `<button class="primary" type="button" data-a="saveUser" ${u ? `data-id="${esc(u.id)}"` : ""}>${esc(t("save"))}</button>`)}
  <div class="form">
    <label>${esc(t("adSoyad"))}<input id="uAd" value="${esc(u?.ad || "")}"></label>
    ${u ? `<dl class="kv"><dt>${esc(t("email"))}</dt><dd>${esc(u.email)}</dd></dl>`
        : `<label>${esc(t("email"))}<input id="uEmail" type="email" inputmode="email"></label>
           <label>${esc(t("tempPass"))}<input id="uPass" type="text" value="${esc(rid().slice(0, 8))}"></label><p class="note">${esc(t("tempPassNote"))}</p>`}
    <label>${esc(t("gorev"))}<input id="uGorev" value="${esc(u?.gorev || "")}" placeholder="${esc(t("phGorev"))}"></label>
    <label>${esc(t("rol"))}<select id="uRol">${["sef", "taseron", "admin"].map((r) => `<option value="${r}">${esc(rolN(r))}</option>`).join("")}</select></label>
    <label id="uFirmWrap">${esc(t("firm"))}<select id="uFirma"><option value="">${esc(t("chooseFirm"))}</option>${karotFirms().map((f) => `<option value="${esc(f.id)}">${esc(f.ad)}</option>`).join("")}</select></label>
    <label class="check" id="uYonWrap"><input type="checkbox" id="uYon" ${u?.yonetici ? "checked" : ""}> ${esc(t("yonetici"))}</label>
    ${u?.yoneticiTalep && !u.yonetici ? `<div class="pendbox">${esc(t("yonTalep"))}</div>` : ""}
    <p class="note">${esc(t("rolesNote"))}</p>
    ${u?.basvuru && u.aktif === false ? `<div class="pendbox">${esc(t("approveNote"))}</div><button class="ok wide" type="button" data-a="approveUser" data-id="${esc(u.id)}">${esc(t("approve2"))}</button>` : ""}
    ${u ? `<label class="check"><input type="checkbox" id="uAktif" ${u.aktif !== false ? "checked" : ""}> ${esc(t("activeUser"))}</label>
           <button type="button" data-a="resetUser" data-email="${esc(u.email)}">${esc(t("sendReset"))}</button>` : ""}
  </div>`, "sheet2", "user");
  $("#uRol").value = u?.rol || "sef"; $("#uFirma").value = u?.firmaId || "";
  const sync = () => { const tas = $("#uRol").value === "taseron"; $("#uFirmWrap").style.display = tas ? "" : "none"; $("#uYonWrap").style.display = tas ? "" : "none"; };
  $("#uRol").addEventListener("change", sync); sync();
}
async function saveUser(id, btn, approve = false) {
  const rol = $("#uRol").value, prev = id ? S.users.find((x) => x.id === id) : null;
  const ownId = firmList().find((f) => f.bizim)?.id || "";
  const firmaId = rol === "taseron" ? $("#uFirma").value : rol === "sef" ? (prev?.firmaId && S.firms[prev.firmaId]?.bizim ? prev.firmaId : ownId) : "";
  if (rol === "taseron" && !firmaId) return toast(t("needFirm"));
  const data = { ad: $("#uAd").value.trim(), gorev: $("#uGorev").value.trim(), rol, firmaId, yonetici: rol === "taseron" && $("#uYon").checked };
  if (!navigator.onLine) return toast(t("needOnline"));
  btn.disabled = true;
  try {
    if (id) {
      if (id === S.user.uid && (rol !== "admin" || !$("#uAktif").checked)) { toast(t("selfAdmin")); btn.disabled = false; return; }
      const ak = approve ? true : $("#uAktif").checked;
      await updateDoc(doc(db, "users", id), { ...data, aktif: ak, ...(ak ? { basvuru: false } : {}) });
      if (approve) toast(t("approved"));
    } else {
      const email = $("#uEmail").value.trim(), pass = $("#uPass").value;
      if (!email || pass.length < 6) { toast(t("errWeak")); btn.disabled = false; return; }
      const sec = initializeApp(firebaseConfig, "ikincil-" + rid());
      const secAuth = initializeAuth(sec, { persistence: inMemoryPersistence });
      const cred = await createUserWithEmailAndPassword(secAuth, email, pass);
      await signOut(secAuth);
      await setDoc(doc(db, "users", cred.user.uid), { ...data, email, aktif: true, olusturma: new Date().toISOString() });
      toast(t("userCreated"));
    }
    closeSheet("sheet2");
  } catch (e) { toast(authErr(e)); }
  btn.disabled = false;
}

/* ---------- oturum ---------- */
let retries = 0, retryTimer = null;
function retryMain(e) {
  console.warn("dinleme hatası", e?.code);
  if (retryTimer || retries >= 5 || !S.user || !S.profile) return;
  retries++;
  retryTimer = setTimeout(() => { retryTimer = null; if (S.user && S.profile) { mainStarted = ""; startMain(); } }, 3000);
}
function startMain() {
  const key = S.user.uid + S.profile.rol + (S.profile.firmaId || "") + (S.profile.yonetici ? "y" : "");
  if (mainStarted === key) { viewMain(); return; }
  stopSubs(); mainStarted = key; S.ready = false; S.items = []; S.donem = []; S.fiyat = {};
  const mine = S.profile.firmaId || "-";
  const refresh = () => { fiyatVarsayilan(); renderSelects(); renderList(); if (sheetOpen("ks")) renderKs(); if (sheetOpen("det") && !D.mode) renderDet(); if (sheetOpen("form")) calc(); };
  subs.push(onSnapshot(collection(db, "firmalar"), (s) => { S.firms = Object.fromEntries(s.docs.map((d) => [d.id, d.data()])); refresh(); if (sheetOpen("admin")) renderAdmin(); }, retryMain));
  subs.push(onSnapshot(doc(db, "config", "ayar"), (s) => { S.ayar = s.exists() ? s.data() : {}; }, retryMain));
  if (isStaff()) subs.push(onSnapshot(collection(db, "fiyat"), (s) => { S.fiyat = Object.fromEntries(s.docs.map((d) => [d.id, d.data()])); refresh(); }, retryMain));
  else if (canMoney()) subs.push(onSnapshot(doc(db, "fiyat", mine), (s) => { S.fiyat = s.exists() ? { [mine]: s.data() } : {}; refresh(); }, () => {}));
  subs.push(onSnapshot(isStaff() ? collection(db, "donem") : query(collection(db, "donem"), where("firmaId", "==", mine)), (s) => { S.donem = s.docs.map((d) => ({ ...d.data(), _id: d.id })); refresh(); }, retryMain));
  subs.push(onSnapshot(isStaff() ? collection(db, "karot") : query(collection(db, "karot"), where("firmaId", "==", mine)), { includeMetadataChanges: true }, (s) => {
    S.items = s.docs.map((d) => ({ ...d.data(), _id: d.id, _pending: d.metadata.hasPendingWrites }));
    S.ready = true; retries = 0; refresh();
    if (!s.metadata.fromCache) assignNumbers();
  }, (e) => { S.ready = true; renderList(); if (retries >= 3) toast(t("readErr") + " (" + e.code + ")"); retryMain(e); }));
  if (isAdmin()) {
    usersUnsub?.();
    usersUnsub = onSnapshot(collection(db, "users"), (s) => { S.users = s.docs.map((d) => ({ id: d.id, ...d.data() })); drawBadge(); if (sheetOpen("admin") && adminTab === "users") renderAdmin(); }, () => {});
  }
  viewMain();
}
function watchProfile(u) {
  profileUnsub?.();
  profileUnsub = onSnapshot(doc(db, "users", u.uid), { includeMetadataChanges: true }, async (snap) => {
    if (!snap.exists()) {
      if (snap.metadata.fromCache) { if (!navigator.onLine) viewNoAccess(false); return; }
      try { const setup = await getDoc(doc(db, "config", "setup")); if (!setup.exists()) viewSetup(); else viewRegister(); } catch { viewNoAccess(false); }
      return;
    }
    if (snap.metadata.hasPendingWrites && !mainStarted) return;
    if (S.profile && JSON.stringify(S.profile) === JSON.stringify(snap.data()) && mainStarted) return;
    S.profile = snap.data();
    if (S.profile.aktif === false) {
      stopSubs();
      if (S.profile.basvuru) viewSimple(t("pendTitle"), `<p>${esc(t("pendText"))}</p><p class="muted">${esc(S.profile.ad || "")} · ${esc(S.user.email || "")}</p><button type="button" class="wide" data-a="logout">${esc(t("logout"))}</button>`);
      else viewNoAccess(true);
      return;
    }
    const k = S.user.uid + S.profile.rol + (S.profile.firmaId || "") + (S.profile.yonetici ? "y" : "");
    if (!sheetOpen("form") || k !== mainStarted) startMain();
  }, () => viewNoAccess(false));
}

/* ---------- olaylar ---------- */
const cur = () => S.items.find((x) => x._id === curId);
const A = {
  lang: (el) => { setLang(el.dataset.l); rerender(); },
  mode: (el) => { S.loginMode = el.dataset.m; viewLogin(); },
  async doLogin(el) {
    const email = $("#lEmail").value.trim(), pass = $("#lPass").value; if (!email || !pass) return;
    el.disabled = true; try { await signInWithEmailAndPassword(auth, email, pass); } catch (e) { toast(authErr(e)); el.disabled = false; }
  },
  async doCreate(el) {
    const email = $("#lEmail").value.trim(), pass = $("#lPass").value; S.pendingName = $("#lAd").value.trim();
    el.disabled = true; try { await createUserWithEmailAndPassword(auth, email, pass); } catch (e) { toast(authErr(e)); el.disabled = false; }
  },
  async forgot() {
    const email = $("#lEmail").value.trim(); if (!email) { toast(t("needEmail")); $("#lEmail").focus(); return; }
    try { await sendPasswordResetEmail(auth, email); toast(t("resetSent")); } catch (e) { toast(authErr(e)); }
  },
  async doSetup(el) {
    el.disabled = true;
    try {
      const b = writeBatch(db);
      b.set(doc(db, "users", S.user.uid), { ad: $("#sAd").value.trim(), gorev: $("#sGorev").value.trim(), email: S.user.email, rol: "admin", firmaId: "", aktif: true, olusturma: new Date().toISOString() });
      b.set(doc(db, "config", "setup"), { admin: S.user.uid });
      await b.commit(); toast(t("setupDone"));
    } catch (e) { toast(t("errGeneric") + " (" + (e.code || "") + ")"); el.disabled = false; }
  },
  async doRegister(el) {
    const firmaId = $("#rFirma").value, f = (S.regFirms || []).find((x) => x.id === firmaId), ad = $("#rAd").value.trim();
    if (!ad) { $("#rAd").focus(); return toast(t("needName")); }
    if (!f) return toast(t("needFirm"));
    const rol = f.bizim ? "sef" : "taseron";
    el.disabled = true;
    try { await setDoc(doc(db, "users", S.user.uid), { ad, gorev: $("#rGorev").value.trim(), email: S.user.email, rol, firmaId, aktif: false, basvuru: true, yoneticiTalep: rol === "taseron" && $("#rYon").checked, olusturma: new Date().toISOString() }); toast(t("regSent")); }
    catch (e) { toast(t("errGeneric") + " (" + (e.code || "") + ")"); el.disabled = false; }
  },
  async logout() { closeSheet("sheet2"); closeSheet("sheet"); stopSubs(); usersUnsub?.(); usersUnsub = null; profileUnsub?.(); profileUnsub = null; await signOut(auth); },
  close: (el) => closeSheet(el.closest(".sheet").id),
  filt: (el) => { S.filt = S.filt === el.dataset.f ? "" : el.dataset.f; renderList(); },
  more: () => { LIM += 300; renderList(); },
  ozFirm: (el) => { S.firm = S.firm === el.dataset.id ? "" : el.dataset.id; renderSelects(); renderList(); },
  new: () => openForm(null),
  det: (el) => openDet(el.dataset.id),
  edit: () => { const k = cur(); if (k) openForm(k); },
  tipSel: (el) => { F.tip = el.dataset.v; drawTip(); calc(); },
  capSel: (el) => { $("#fCap").value = el.dataset.v; drawCaps(); calc(); },
  kal: (el) => { $("#fKal").value = el.dataset.v; calc(); },
  adetAdd: (el) => { const v = Math.max(1, (parseInt($("#fAdet").value, 10) || 0) + +el.dataset.v); $("#fAdet").value = v; calc(); },
  async addPhoto() { F.photos.push(...(await newPhotos()).slice(0, 4 - F.photos.length)); drawFormPhotos(); },
  rmPhoto: (el) => { const [p] = F.photos.splice(+el.dataset.k, 1); if (p && !p.isNew) F.removed.push(p.id); drawFormPhotos(); },
  saveForm: (el) => saveForm(el.dataset.new === "1"),
  mode2: (el) => { D.mode = el.dataset.m; renderDet(); if (D.mode) $("#redNot")?.focus(); },
  async doOnay() { const k = cur(); if (k) { await setDurum(k, "onay"); toast(t("approvedT")); closeSheet("sheet"); } },
  async doRed() { const k = cur(); const n = $("#redNot").value.trim(); if (!n) return toast(t("needRejectNote")); if (k) { await setDurum(k, "red", n); D.mode = ""; toast(t("rejectedT")); closeSheet("sheet"); } },
  async bulk(el) {
    const n = +el.dataset.n;
    if (!el.dataset.sure) { el.dataset.sure = "1"; el.textContent = t("bulkSure", n); return; }
    const list = S.items.filter((k) => baseFilter(k) && (!S.filt || k.durum === S.filt) && k.durum === "bekliyor" && !k._pending);
    const now = new Date().toISOString(), me = S.profile.ad || S.user.email;
    for (let i = 0; i < list.length; i += 400) {
      const b = writeBatch(db);
      list.slice(i, i + 400).forEach((k) => b.update(doc(db, "karot", k._id), { durum: "onay", onaylayan: me, onayT: now, redNot: "", guncelleme: now, gecmis: [...(k.gecmis || []), { t: now, k: "onay", u: me }] }));
      await commitSoft(b.commit());
    }
    toast(t("bulkDone", list.length));
  },
  async del(el) {
    if (!el.dataset.sure) { el.dataset.sure = "1"; el.textContent = t("delSure"); return; }
    const k = cur(); if (!k) return;
    const b = writeBatch(db);
    (k.fotolar || []).forEach((p) => b.delete(doc(db, "karot", k._id, "foto", p.id)));
    b.delete(doc(db, "karot", k._id));
    closeSheet("sheet"); await commitSoft(b.commit()); toast(t("deleted"));
  },
  ks: () => openKs(),
  ksEdit: (el) => openKsEdit(el.dataset.id),
  ksSave: (el) => ksSave(el.dataset.id),
  async ksDel(el) {
    if (!el.dataset.sure) { el.dataset.sure = "1"; el.textContent = t("delSure"); return; }
    await commitSoft(deleteDoc(doc(db, "donem", el.dataset.id))); closeSheet("sheet2"); toast(t("deleted"));
  },
  ksExcel: (el) => ksExcel(el),
  ksPdf: (el) => { const d = S.donem.find((x) => x._id === el.dataset.id); if (!d) return; if (isStaff()) openSign(d._id, el.dataset.l); else doKsPdf(d, el.dataset.l, null, el); },
  sigClear: (el) => SIG?.pads[el.dataset.p]?.clear(),
  pdfGo: (el) => pdfGo(el.dataset.sign === "1"),
  profile: () => openProfile(),
  async saveProfile() { await commitSoft(updateDoc(doc(db, "users", S.user.uid), { ad: $("#pAd").value.trim(), gorev: $("#pGorev").value.trim() })); closeSheet("sheet"); toast(t("saved")); },
  async resetMine() { try { await sendPasswordResetEmail(auth, S.user.email); toast(t("resetSent")); } catch (e) { toast(authErr(e)); } },
  admin: () => openAdmin(),
  atab: (el) => { adminTab = el.dataset.t; renderAdmin(); },
  userForm: (el) => openUserForm(el.dataset.id),
  saveUser: (el) => saveUser(el.dataset.id, el),
  approveUser: (el) => saveUser(el.dataset.id, el, true),
  async resetUser(el) { try { await sendPasswordResetEmail(auth, el.dataset.email); toast(t("resetSent")); } catch (e) { toast(authErr(e)); } },
  async addFirm() { const ad = $("#newFirm").value.trim(); if (!ad) return; await commitSoft(setDoc(doc(collection(db, "firmalar")), { ad, aktif: true })); $("#newFirm").value = ""; toast(t("saved")); },
  async saveFirm(el) { const ad = document.querySelector(`input[data-fid="${CSS.escape(el.dataset.id)}"]`).value.trim(); if (!ad) return; await commitSoft(updateDoc(doc(db, "firmalar", el.dataset.id), { ad })); toast(t("saved")); },
  async ownFirm(el) { const f = S.firms[el.dataset.id]; await commitSoft(updateDoc(doc(db, "firmalar", el.dataset.id), { bizim: !f?.bizim })); },
  async delFirm(el) {
    const id = el.dataset.id;
    if (!el.dataset.sure) {
      el.dataset.sure = "1"; el.textContent = t("sureShort");
      const r = S.items.filter((k) => k.firmaId === id).length, u = S.users.filter((x) => x.firmaId === id && x.aktif !== false).length;
      if (r || u) toast(t("firmInUse", { r, u }));
      return;
    }
    await commitSoft(deleteDoc(doc(db, "firmalar", id))); toast(t("deleted"));
  },
  prices: (el) => openPrices(el.dataset.id),
  fillAliteq: () => document.querySelectorAll("#sheet2 [data-pt]").forEach((inp) => { inp.value = ALITEQ_FIYAT[inp.dataset.pt][+inp.dataset.pi]; }),
  savePrices: (el) => savePrices(el.dataset.id),
  async saveAyar() { await commitSoft(setDoc(doc(db, "config", "ayar"), { ...S.ayar, firma: $("#aFirma").value.trim(), proje: $("#aProje").value.trim(), isveren: $("#aIsveren").value.trim() })); toast(t("saved")); },
};
app.addEventListener("click", (e) => {
  const el = e.target.closest("[data-a]"); if (!el || el.disabled) return;
  const fn = A[el.dataset.a]; if (!fn) return;
  if (el.tagName === "INPUT") return;
  e.preventDefault(); fn(el);
});
app.addEventListener("input", (e) => {
  const id = e.target.id;
  if (id === "q") { S.q = e.target.value; renderList(); }
  if (id === "fFirm") { S.firm = e.target.value; renderSelects(); renderList(); }
  if (id === "fDn") { S.dn = e.target.value; renderList(); }
  if (id === "fKorpus") { S.korpus = e.target.value; renderList(); }
  if (id === "fTip") { S.tip = e.target.value; renderList(); }
  if (id === "fSira") { S.sira = e.target.value; ls.set("kr-sira", S.sira); LIM = 150; renderList(); }
  if (id === "fCap") drawCaps();
  if (["fCap", "fKal", "fAdet", "fFirma"].includes(id)) calc();
  if (id === "ksFirm") { S.ksFirm = e.target.value; renderKs(); }
  if (id === "impFile") topluImport(e.target);
  if (id === "impFirm") S.impFirm = e.target.value;
});
app.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && (e.target.id === "lPass" || e.target.id === "lEmail")) view.querySelector("[data-a=doLogin],[data-a=doCreate]")?.click();
});

function rerender() {
  if (!configured) return viewSimple(t("cfgTitle"), `<p>${esc(t("cfgText"))}</p>`);
  if (!S.user) return viewLogin();
  if (!S.profile) return viewLoading();
  if (mainStarted) {
    viewMain();
    if (sheetOpen("det")) renderDet();
    if (sheetOpen("admin")) renderAdmin();
    if (sheetOpen("ks")) renderKs();
  }
}
const setOnline = () => { S.online = navigator.onLine; const b = $("#offline"); if (b) b.hidden = S.online; if (S.online) assignNumbers(); };
window.addEventListener("online", setOnline); window.addEventListener("offline", setOnline);
onBackButton(() => { if ($("#sheet2").classList.contains("on") || $("#sheet").classList.contains("on")) closeSheet(); else exitApp(); });

/* ---------- başlat ---------- */
if (!configured) rerender();
else {
  viewLoading();
  onAuthStateChanged(auth, (u) => {
    S.user = u; S.profile = null;
    if (!u) { stopSubs(); profileUnsub?.(); profileUnsub = null; S.loginMode = "login"; viewLogin(); return; }
    viewLoading(); watchProfile(u);
  });
}
