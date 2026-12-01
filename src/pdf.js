// КС aktı (A4 PDF): kalem özeti + imzalar, ekinde delik delik реестр. Rusça / Türkçe.
import { jsPDF } from "jspdf";
import html2canvas from "html2canvas";
import { hesapla, TIP_RU, TIP_TR, mpOf, ksAd } from "./data.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (d) => (d ? String(d).slice(0, 10).split("-").reverse().join(".") : "—");
const n2 = (x) => (Number(x) || 0).toLocaleString("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const n0 = (x) => (Number(x) || 0).toLocaleString("ru-RU", { maximumFractionDigits: 2 });

const L = {
  ru: { t: (no) => `АКТ № ${no}<br>о приёмке выполненных работ<br>(алмазное бурение отверстий)`, per: (a, b) => `за период с ${a} по ${b}`, obj: "Объект", cust: "Заказчик", gp: "Генподрядчик", sub: "Подрядчик", dog: "Договор", pos: "Поз.", name: "Наименование работ", unit: "Ед.", qty: "Кол-во", price: "Цена, ₽", sum: "Сумма, ₽", tip: TIP_RU, subt: "итого", tot: "ИТОГО", stat: (r, h) => `Основание: реестр отверстий (приложение), принятых записей — ${r}, отверстий — ${h}.`, noPrice: "Внимание: для некоторых позиций не задана цена.", statOz: "Основание: итоги позиций по ведомости объёмов подрядчика (без поотверстного реестра).",
    acc: "Принял (генподрядчик)", del: "Сдал (подрядчик)", fio: "ФИО, должность", sign: "Подпись", date: "Дата", page: "Лист", reg: (k) => `Реестр отверстий к акту ${k}`,
    rh: ["№", "Дата", "Корп.", "Секц.", "Этаж", "Тип", "Ø, мм", "Толщ., м", "Кол-во", "м.п.", "Место / оси"], open: "наст. время", empty: "За период нет принятых записей." },
  tr: { t: (no) => `HAKEDİŞ AKTI № ${no}<br>Yapılan işlerin kabulü<br>(elmas karot delme)`, per: (a, b) => `Dönem: ${a} – ${b}`, obj: "Proje / obje", cust: "İşveren", gp: "Ana yüklenici", sub: "Taşeron", dog: "Sözleşme", pos: "Poz", name: "İmalat", unit: "Birim", qty: "Miktar", price: "B. fiyat, ₽", sum: "Tutar, ₽", tip: TIP_TR, subt: "toplam", tot: "GENEL TOPLAM", stat: (r, h) => `Dayanak: ekteki delik listesi; onaylı kayıt ${r}, delik ${h}.`, noPrice: "Dikkat: bazı kalemlerin birim fiyatı girilmemiş.", statOz: "Dayanak: taşeronun metraj tablosundaki kalem toplamları (delik listesi yok).",
    acc: "Kabul eden (ana yüklenici)", del: "Teslim eden (taşeron)", fio: "Ad soyad, görev", sign: "İmza", date: "Tarih", page: "Sayfa", reg: (k) => `${k} aktı eki — delik listesi`,
    rh: ["No", "Tarih", "Blok", "Seksiyon", "Kat", "Tip", "Ø, mm", "Kalınlık, m", "Adet", "m", "Yer / aks"], open: "bugün", empty: "Bu dönemde onaylı kayıt yok." },
};
const ROWS_PER_PAGE = 34;

function html({ lg, ayar, firma, fiyat, donem, kayitlar, sig }) {
  const T = L[lg], S = sig || {}, ks = ksAd(donem);
  const { satir, top } = hesapla(kayitlar, fiyat);
  const img = (src) => (src && src.startsWith("data:image/") ? `<img src="${esc(src)}" alt="">` : "");
  const hd = `<div class="hd"><div><b>${esc(ayar.firma || "")}</b><br>${esc(ayar.proje || "")}</div><div style="text-align:right"><b>${esc(ks)}</b><br>${esc(firma.ad)}</div></div>`;
  const ft = (n, m) => `<div class="ft"><span>${esc(ks)} · ${esc(firma.ad)}</span><span>${T.page} ${n} / ${m}</span></div>`;
  const row = (k, v) => (v ? `<tr><td>${k}</td><td>${esc(v)}</td></tr>` : "");
  const regPages = [];
  const reg = kayitlar.slice().sort((a, b) => (a.tarih || "").localeCompare(b.tarih || "") || (a.no || 0) - (b.no || 0));
  for (let i = 0; i < reg.length; i += ROWS_PER_PAGE) regPages.push(reg.slice(i, i + ROWS_PER_PAGE));
  const pages = 1 + regPages.length;
  let body = "";
  for (const tip of ["P", "S"]) {
    const rs = satir.filter((s) => s.tip === tip); if (!rs.length) continue;
    body += `<tr class="grp"><td colspan="6">${esc(T.tip[tip])}</td></tr>`;
    body += rs.map((s) => `<tr><td class="c">${s.no}</td><td>${esc(s.ad)}</td><td class="c">м.п.</td><td class="r">${n2(s.mp)}</td><td class="r">${s.f ? n0(s.f) : "—"}</td><td class="r">${s.f ? n2(s.tl) : "—"}</td></tr>`).join("");
    body += `<tr class="st"><td></td><td>${esc(T.tip[tip])} — ${T.subt}</td><td></td><td class="r">${n2(top[tip].mp)}</td><td></td><td class="r">${n2(top[tip].tl)}</td></tr>`;
  }
  const holes = kayitlar.reduce((a, k) => a + (Number(k.adet) || 0), 0);
  let h = `<div class="pg ks">${hd}<h1>${T.t(esc(donem.ad || donem.no))}</h1><div class="no">${T.per(fmt(donem.bas), donem.son ? fmt(donem.son) : T.open)}</div>
    <table class="info">${row(T.obj, ayar.proje)}${row(T.cust, ayar.isveren)}${row(T.gp, ayar.firma)}${row(T.sub, firma.ad)}${row(T.dog, firma.sozlesme)}</table>
    ${satir.length ? `<table class="kt"><thead><tr><th>${T.pos}</th><th>${T.name}</th><th>${T.unit}</th><th>${T.qty}</th><th>${T.price}</th><th>${T.sum}</th></tr></thead><tbody>${body}
      <tr class="tt"><td></td><td>${T.tot}</td><td></td><td class="r">${n2(top.mp)}</td><td></td><td class="r">${n2(top.tl)}</td></tr></tbody></table>` : `<div class="box">${T.empty}</div>`}
    <div style="font-size:12px">${kayitlar.length && kayitlar.every((k) => k.ozet) ? T.statOz : T.stat(kayitlar.length, holes)}${top.fiyatsiz ? `<br><b>${T.noPrice}</b>` : ""}</div>
    <div style="flex:1"></div>
    <div class="sig"><div><div class="lbl">${T.acc}</div><div class="ln">${esc(S.issName || "")}</div><div class="cap">${T.fio}</div><div class="ln sg">${img(S.iss)}</div><div class="cap">${T.sign}</div><div class="ln">${S.iss ? esc(fmt(S.date)) : ""}</div><div class="cap">${T.date}</div></div>
    <div><div class="lbl">${T.del}</div><div class="ln">${esc(S.recName || "")}</div><div class="cap">${T.fio}</div><div class="ln sg">${img(S.rec)}</div><div class="cap">${T.sign}</div><div class="ln">${S.rec ? esc(fmt(S.date)) : ""}</div><div class="cap">${T.date}</div></div></div>${ft(1, pages)}</div>`;
  regPages.forEach((list, p) => {
    h += `<div class="pg ks">${hd}<div class="lbl" style="font-size:15px">${esc(T.reg(ks))}</div>
      <table class="rg"><thead><tr>${T.rh.map((x) => `<th>${x}</th>`).join("")}</tr></thead><tbody>
      ${list.map((k) => `<tr><td class="c">${k.no ? "К-" + String(k.no).padStart(3, "0") : ""}</td><td class="c">${esc(fmt(k.tarih))}</td><td class="c">${esc(k.korpus)}</td><td class="c">${esc(k.sekcia)}</td><td class="c">${esc(k.etaj)}</td><td>${esc(T.tip[k.tip === "S" ? "S" : "P"])}</td>${k.ozet ? `<td class="c" colspan="3">${esc(k.kalemAd || "")}</td>` : `<td class="c">${esc(k.cap)}</td><td class="r">${esc(k.kalinlik)}</td><td class="c">${esc(k.adet)}</td>`}<td class="r">${n2(mpOf(k))}</td><td>${esc(k.yer || "")}</td></tr>`).join("")}
      ${p === regPages.length - 1 ? `<tr class="tt"><td colspan="8">${T.tot}</td><td class="c">${holes}</td><td class="r">${n2(kayitlar.reduce((a, k) => a + mpOf(k), 0))}</td><td></td></tr>` : ""}
      </tbody></table><div style="flex:1"></div>${ft(p + 2, pages)}</div>`;
  });
  return h;
}

// PDF'i base64 olarak döndürür
export async function makeKsPdf(ctx) {
  const box = document.getElementById("akt");
  box.innerHTML = html(ctx);
  await Promise.all([...box.querySelectorAll("img")].map((im) => (im.complete ? 0 : new Promise((r) => { im.onload = im.onerror = r; }))));
  const p1 = box.querySelector(".pg");
  for (let fs = 13; p1 && p1.scrollHeight > p1.clientHeight && fs >= 10; fs -= 0.5) p1.style.fontSize = fs + "px";
  const pdf = new jsPDF({ unit: "mm", format: "a4" });
  let n = 0;
  try {
    for (const pg of box.querySelectorAll(".pg")) {
      const c = await html2canvas(pg, { scale: 2, backgroundColor: "#ffffff", logging: false });
      if (n++) pdf.addPage();
      pdf.addImage(c.toDataURL("image/jpeg", 0.9), "JPEG", 0, 0, 210, 297);
    }
  } finally { box.innerHTML = ""; }
  return pdf.output("datauristring").split(",")[1];
}
export const ksHtml = html; // test için
