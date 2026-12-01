// Алмазное бурение: çap aralıkları (sözleşme kalemleri) ve varsayılan Aliteq birim fiyatları.
// Kalem no: Перекрытие 1–13, Стена 14–26 (Aliteq hakediş özetindeki sıra).
export const TIPLER = ["P", "S"]; // P = Перекрытие (döşeme), S = Стена (perde/duvar)
export const TIP_RU = { P: "Перекрытие", S: "Стена" };
export const TIP_TR = { P: "Döşeme", S: "Perde / duvar" };
export const TIP_RU_LONG = { P: "плита перекрытия", S: "стены" };

export const BANTLAR = [
  { k: "52-72", max: 72, ad: "от Ø 52 до Ø 72" },
  { k: "82-102", max: 102, ad: "от Ø 82 до Ø 102" },
  { k: "112-122", max: 122, ad: "от Ø 112 до Ø 122" },
  { k: "132-142", max: 142, ad: "от Ø 132 до Ø 142" },
  { k: "152-162", max: 162, ad: "от Ø 152 до Ø 162" },
  { k: "172-182", max: 182, ad: "от Ø 172 до Ø 182" },
  { k: "202", max: 202, ad: "от Ø 202" },
  { k: "222", max: 222, ad: "от Ø 222" },
  { k: "252", max: 252, ad: "от Ø 252" },
  { k: "272", max: 272, ad: "от Ø 272" },
  { k: "302", max: 302, ad: "от Ø 302" },
  { k: "352", max: 352, ad: "от Ø 352" },
  { k: "402", max: Infinity, ad: "от Ø 402" },
];

// Aliteq — Toplam Özet sayfasındaki birim fiyatlar (₽ / м.п.)
export const ALITEQ_FIYAT = {
  P: [3190, 3740, 3960, 4400, 4730, 5060, 6600, 7370, 8360, 9240, 11000, 14850, 18700],
  S: [3410, 4070, 4400, 4840, 5060, 5720, 7370, 8140, 9240, 10120, 12100, 16500, 20350],
};

// Sık kullanılan taç (коронка) çapları — formda hızlı seçim
export const CAPLAR = [52, 62, 72, 82, 92, 102, 112, 122, 132, 142, 152, 162, 172, 182, 202, 225, 250, 300, 350, 400];
export const KALINLIKLAR = [0.2, 0.22, 0.25, 0.3, 0.35, 0.4, 0.45, 0.5];

// Ø52 delikler varsayılan olarak "82–102" kaleminden sayılır (Aliteq КС uygulaması); firma fiyat listesinde d52:false ile kapatılır.
export const d52On = (fiyat) => fiyat?.d52 !== false;
export const bantIdx = (cap, fiyat) => { const c = Number(cap) || 0; if (c <= 52 && d52On(fiyat)) return 1; const i = BANTLAR.findIndex((b) => c <= b.max); return i < 0 ? BANTLAR.length - 1 : i; };
export const kalemNo = (tip, bi) => (tip === "S" ? 14 : 1) + bi;
export const kalemAd = (tip, bi) => `Сверление отверстий ${BANTLAR[bi].ad} мм в ж/б (${TIP_RU_LONG[tip]})`;
export const fiyatOf = (fiyat, tip, bi) => { const v = fiyat?.[tip]?.[bi]; return typeof v === "number" && v > 0 ? v : 0; };
export const r2 = (x) => Math.round((Number(x) || 0) * 100) / 100;
// Kalem özeti kaydı (ozet): delik listesi yok, metraj doğrudan mp alanında
export const mpOf = (k) => (k.ozet ? r2(k.mp) : r2((Number(k.kalinlik) || 0) * (Number(k.adet) || 0)));
export const kBant = (k, fiyat) => (k.ozet && Number.isInteger(k.bant) ? k.bant : bantIdx(k.cap, fiyat));

// Kayıt hangi КС dönemine düşer (tarihe göre, aynı firma)
// Kayıt elle bir döneme atanmışsa (donemId) o; değilse tarihine göre (elle dönemler tarihle eşleşmez)
export function donemOf(k, donemler) {
  if (k.donemId) return donemler.find((d) => d._id === k.donemId) || null;
  return donemler.find((d) => !d.elle && d.firmaId === k.firmaId && d.bas && k.tarih >= d.bas && (!d.son || k.tarih <= d.son)) || null;
}

// Onaylı kayıtlardan kalem bazında miktar özeti: { "P|3": m.p. , ... }
export function ozetle(kayitlar, fiyat) {
  const m = {};
  for (const k of kayitlar) {
    const key = (k.tip === "S" ? "S" : "P") + "|" + kBant(k, fiyat);
    m[key] = r2((m[key] || 0) + mpOf(k));
  }
  return m;
}
// Özet + fiyat → satırlar ve toplamlar
export function hesapla(kayitlar, fiyat) {
  const m = ozetle(kayitlar, fiyat);
  const satir = [];
  const top = { P: { mp: 0, tl: 0 }, S: { mp: 0, tl: 0 }, mp: 0, tl: 0, fiyatsiz: 0 };
  for (const tip of TIPLER) BANTLAR.forEach((_, bi) => {
    const mp = m[tip + "|" + bi] || 0; if (!mp) return;
    const f = fiyatOf(fiyat, tip, bi), tl = r2(mp * f);
    if (!f) top.fiyatsiz++;
    satir.push({ tip, bi, no: kalemNo(tip, bi), ad: kalemAd(tip, bi), mp, f, tl });
    top[tip].mp = r2(top[tip].mp + mp); top[tip].tl = r2(top[tip].tl + tl);
  });
  top.mp = r2(top.P.mp + top.S.mp); top.tl = r2(top.P.tl + top.S.tl);
  return { satir, top };
}
export const ksAd = (d) => d?.ad || "КС-" + (d?.no ?? "?");
export const ksSort = (a, b) => (a.bas || "").localeCompare(b.bas || "") || (a.no || 0) - (b.no || 0);
