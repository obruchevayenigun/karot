// Firma bazında hakediş Excel'i: Toplam Özet + her КС dönemi + Реестр (tüm kayıtlar)
import { Sheet, workbook, xlDate, ref } from "./xlsx.js";
import { TIPLER, TIP_RU, BANTLAR, kalemNo, kalemAd, fiyatOf, ozetle, donemOf, mpOf, bantIdx, kBant, ksAd, ksSort, r2 } from "./data.js";

const DUR_RU = { bekliyor: "На проверке", onay: "Принято", red: "Отклонено" };
const today = () => new Date().toISOString().slice(0, 10);
const fmt = (d) => (d ? String(d).slice(0, 10).split("-").reverse().join(".") : "");

// Kalem satırlarını yaz (Toplam Özet ve КС sayfaları için ortak). cols: [{ m: {key:mp} , qc, tc }] miktar/tutar kolonları
function kalemBlok(sh, r0, fiyat, cols, { sadeceDolu = false, totCols = null } = {}) {
  let r = r0;
  const subRows = [];
  for (const tip of TIPLER) {
    const rows = BANTLAR.map((_, bi) => bi).filter((bi) => !sadeceDolu || cols.some((c) => c.m[tip + "|" + bi]));
    if (!rows.length) continue;
    sh.set(r, 0, "", "grp"); sh.set(r, 1, `${TIP_RU[tip]}  (${tip === "P" ? "плита перекрытия" : "стены"})`, "grp");
    for (let c = 2; c < sh.lastCol; c++) sh.set(r, c, "", "grp");
    r++;
    const first = r;
    for (const bi of rows) {
      const f = fiyatOf(fiyat, tip, bi);
      sh.set(r, 0, kalemNo(tip, bi), "tdc"); sh.set(r, 1, kalemAd(tip, bi), "td"); sh.set(r, 2, "м.п", "tdc");
      const fRef = sh.set(r, 3, f || null, "money");
      for (const c of cols) {
        const q = c.m[tip + "|" + bi] || 0;
        const qRef = sh.set(r, c.qc, q, "qty");
        if (c.tc != null) sh.set(r, c.tc, r2(q * f), "money", `${qRef}*${fRef}`);
      }
      if (totCols) {
        const qs = cols.map((c) => ref(r, c.qc)), ts = cols.filter((c) => c.tc != null).map((c) => ref(r, c.tc));
        const qv = r2(cols.reduce((a, c) => a + (c.m[tip + "|" + bi] || 0), 0));
        sh.set(r, totCols[0], qv, "subnum", qs.length ? `SUM(${qs.join(",")})` : undefined);
        sh.set(r, totCols[1], r2(qv * f), "submoney", ts.length ? `SUM(${ts.join(",")})` : undefined);
      }
      r++;
    }
    const last = r - 1;
    sh.set(r, 1, `${TIP_RU[tip]} — итого`, "sub"); sh.set(r, 0, "", "sub"); sh.set(r, 2, "", "sub"); sh.set(r, 3, "", "sub");
    const sumCol = (c, st) => { let v = 0; for (let k = first; k <= last; k++) v += Number(sh.rows[k][c]?.v) || 0; sh.set(r, c, r2(v), st, `SUM(${ref(first, c)}:${ref(last, c)})`); };
    for (const c of cols) { sumCol(c.qc, "subnum"); if (c.tc != null) sumCol(c.tc, "submoney"); }
    if (totCols) { sumCol(totCols[0], "subnum"); sumCol(totCols[1], "submoney"); }
    subRows.push(r);
    r++;
  }
  // Genel toplam
  sh.set(r, 1, "ИТОГО — Алмазное бурение", "tot"); sh.set(r, 0, "", "tot"); sh.set(r, 2, "", "tot"); sh.set(r, 3, "", "tot");
  const totOf = (c, st) => { const v = subRows.reduce((a, k) => a + (Number(sh.rows[k][c]?.v) || 0), 0); sh.set(r, c, r2(v), st, subRows.length ? subRows.map((k) => ref(k, c)).join("+") : undefined); };
  for (const c of cols) { totOf(c.qc, "totnum"); if (c.tc != null) totOf(c.tc, "totmoney"); }
  if (totCols) { totOf(totCols[0], "totnum"); totOf(totCols[1], "totmoney"); }
  return r + 1;
}

export async function firmaExcel({ firma, fiyat, donemler, kayitlar, ayar }) {
  const onayli = kayitlar.filter((k) => k.durum === "onay");
  const ds = donemler.slice().sort(ksSort);
  const per = ds.map((d) => ({ d, list: onayli.filter((k) => donemOf(k, [d])) }));
  const disarda = onayli.filter((k) => !donemOf(k, ds));
  const sheets = [];

  /* --- Toplam Özet --- */
  const oz = new Sheet("Toplam Özet");
  const pc = per.length + (disarda.length ? 1 : 0);
  oz.lastCol = 4 + pc * 2 + 2;
  oz.set(0, 1, `${firma.ad} — Алмазное бурение: hakediş (КС) toplam özeti`, "title");
  oz.set(1, 1, [ayar.proje && `Объект: ${ayar.proje}`, firma.sozlesme && `Договор: ${firma.sozlesme}`, `Сформировано ${fmt(today())}`, "Учтены только принятые записи / Yalnız onaylı kayıtlar"].filter(Boolean).join(" · "), "note");
  const H = 3;
  [[0, "№"], [2, "Birim"], [3, "Birim Fiyat / Цена"]].forEach(([c, h]) => { oz.set(H, c, h, "th"); oz.merge(H, c, H + 3, c); for (let k = 1; k <= 3; k++) oz.set(H + k, c, "", "th"); });
  oz.set(H, 1, "İmalat / Наименование", "th"); oz.set(H + 1, 1, "Dönem başlangıcı / Начало", "th"); oz.set(H + 2, 1, "Dönem sonu / Конец", "th"); oz.set(H + 3, 1, "", "th");
  const cols = [];
  per.forEach(({ d, list }, i) => {
    const qc = 4 + i * 2, tc = qc + 1;
    oz.set(H, qc, d.ad ? d.ad : `${ksAd(d)}  (Hakediş №${d.no})`, "th"); oz.set(H, tc, "", "th"); oz.merge(H, qc, H, tc);
    oz.set(H + 1, qc, xlDate(d.bas), "date"); oz.set(H + 1, tc, "", "th"); oz.merge(H + 1, qc, H + 1, tc);
    oz.set(H + 2, qc, d.son ? xlDate(d.son) : "açık / открыт", d.son ? "date" : "tdc"); oz.set(H + 2, tc, "", "th"); oz.merge(H + 2, qc, H + 2, tc);
    oz.set(H + 3, qc, "Miktar", "th"); oz.set(H + 3, tc, "Tutar", "th");
    cols.push({ m: ozetle(list, fiyat), qc, tc });
  });
  if (disarda.length) {
    const qc = 4 + per.length * 2, tc = qc + 1;
    oz.set(H, qc, "Вне КС / Dönemsiz", "th"); oz.set(H, tc, "", "th"); oz.merge(H, qc, H + 2, tc);
    for (let k = 1; k <= 2; k++) { oz.set(H + k, qc, "", "th"); oz.set(H + k, tc, "", "th"); }
    oz.set(H + 3, qc, "Miktar", "th"); oz.set(H + 3, tc, "Tutar", "th");
    cols.push({ m: ozetle(disarda, fiyat), qc, tc });
  }
  const tq = 4 + pc * 2;
  oz.set(H, tq, "TOPLAM / ИТОГО", "th"); oz.set(H, tq + 1, "", "th"); oz.merge(H, tq, H + 2, tq + 1);
  for (let k = 1; k <= 2; k++) { oz.set(H + k, tq, "", "th"); oz.set(H + k, tq + 1, "", "th"); }
  oz.set(H + 3, tq, "Miktar", "th"); oz.set(H + 3, tq + 1, "Tutar", "th");
  kalemBlok(oz, H + 4, fiyat, cols, { totCols: [tq, tq + 1] });
  oz.widths = [5, 64, 7, 13, ...Array(pc * 2).fill(0).map((_, i) => (i % 2 ? 15 : 10)), 11, 16];
  oz.freeze = [H + 4, 2];
  oz.heights[H] = 30;
  sheets.push(oz);

  /* --- Her КС dönemi --- */
  for (const { d, list } of per) {
    const s = new Sheet(ksAd(d)); s.lastCol = 6; s.landscape = false;
    s.set(0, 0, `${ksAd(d)}${d.ad ? "" : `  |  Hakediş №${d.no}`}  |  ${firma.ad} — Алмазное бурение`, "title");
    s.set(1, 0, "Dönem başlangıcı / Начало периода", "b"); s.set(1, 3, xlDate(d.bas), "dateb");
    s.set(2, 0, "Dönem sonu / Конец периода", "b"); s.set(2, 3, d.son ? xlDate(d.son) : "открыт", d.son ? "dateb" : "b");
    s.set(3, 0, `Принятых записей: ${list.length} · отверстий: ${list.reduce((a, k) => a + (Number(k.adet) || 0), 0)}`, "note");
    ["№", "Наименование / İmalat", "Ед. изм.", "Цена", "Количество", "Сумма"].forEach((h, c) => s.set(5, c, h, "th"));
    // Sütun sırası: №, Ad, Birim, Fiyat, Miktar, Tutar
    kalemBlok(s, 6, fiyat, [{ m: ozetle(list, fiyat), qc: 4, tc: 5 }], { sadeceDolu: true });
    s.widths = [5, 62, 8, 12, 12, 16];
    sheets.push(s);
  }

  /* --- Реестр (tüm kayıtlar) --- */
  const rg = new Sheet("Реестр");
  const hd = ["№", "Дата", "Корпус", "Секция", "Этаж", "Тип конструкции", "Диаметр, мм", "Толщина, м", "Кол-во", "Объем, м.п.", "Поз.", "Место / оси", "КС", "Статус", "Внёс", "Принял", "Примечание"];
  rg.set(0, 0, `${firma.ad} — реестр отверстий алмазного бурения`, "title");
  hd.forEach((h, c) => rg.set(2, c, h, "th"));
  const sorted = kayitlar.slice().sort((a, b) => (a.tarih || "").localeCompare(b.tarih || "") || (a.no || 0) - (b.no || 0));
  sorted.forEach((k, i) => {
    const r = 3 + i, d = donemOf(k, ds), tip = k.tip === "S" ? "S" : "P";
    rg.set(r, 0, k.no ? "К-" + String(k.no).padStart(3, "0") : "", "tdc");
    rg.set(r, 1, xlDate(k.tarih), "date"); rg.set(r, 2, k.korpus || "", "tdc"); rg.set(r, 3, k.sekcia || "", "tdc"); rg.set(r, 4, k.etaj || "", "tdc");
    rg.set(r, 5, TIP_RU[tip], "td");
    if (k.ozet) { rg.set(r, 6, "Ø " + BANTLAR[kBant(k, fiyat)].k, "tdc"); rg.set(r, 7, "", "thk"); rg.set(r, 8, "", "tdc"); rg.set(r, 9, mpOf(k), "num"); }
    else { rg.set(r, 6, Number(k.cap) || 0, "tdc"); const a = rg.set(r, 7, Number(k.kalinlik) || 0, "thk"), b = rg.set(r, 8, Number(k.adet) || 0, "tdc"); rg.set(r, 9, mpOf(k), "num", `${a}*${b}`); }
    rg.set(r, 10, kalemNo(tip, kBant(k, fiyat)), "tdc");
    rg.set(r, 11, k.yer || "", "td"); rg.set(r, 12, d ? ksAd(d) : "", "tdc"); rg.set(r, 13, DUR_RU[k.durum] || k.durum, "tdc");
    rg.set(r, 14, k.acanAd || "", "td"); rg.set(r, 15, k.onaylayan || "", "td"); rg.set(r, 16, [k.not, k.redNot && "Отклонено: " + k.redNot].filter(Boolean).join(" · "), "td");
  });
  const lr = 3 + sorted.length;
  if (sorted.length) {
    rg.set(lr, 5, "Итого (все записи)", "sub"); rg.set(lr, 9, r2(sorted.reduce((a, k) => a + mpOf(k), 0)), "subnum", `SUM(${ref(3, 9)}:${ref(lr - 1, 9)})`);
    rg.set(lr + 1, 5, "Итого принято", "sub"); rg.set(lr + 1, 9, r2(onayli.reduce((a, k) => a + mpOf(k), 0)), "subnum", `SUMIF(${ref(3, 13)}:${ref(lr - 1, 13)},"Принято",${ref(3, 9)}:${ref(lr - 1, 9)})`);
  }
  rg.widths = [8, 11, 8, 8, 10, 15, 10, 10, 8, 11, 6, 18, 7, 12, 18, 18, 28];
  rg.freeze = [3, 0];
  sheets.push(rg);

  return workbook(sheets);
}
