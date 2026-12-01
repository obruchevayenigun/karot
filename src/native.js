// Telefon özellikleri: kamera, dosya paylaşma, geri tuşu. Tarayıcıda denerken yedek yollar kullanılır.
import { Capacitor } from "@capacitor/core";
import { Camera, CameraResultType, CameraSource } from "@capacitor/camera";
import { Filesystem, Directory } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";
import { App } from "@capacitor/app";

export const isNative = Capacitor.isNativePlatform();

// Fotoğraf çek / galeriden seç → dataURL listesi
export async function pickPhotos(labels) {
  if (isNative) {
    try {
      const r = await Camera.getPhoto({
        quality: 80, width: 1600, height: 1600, correctOrientation: true,
        resultType: CameraResultType.DataUrl, source: CameraSource.Prompt,
        promptLabelHeader: labels.header, promptLabelPhoto: labels.gallery,
        promptLabelPicture: labels.camera, promptLabelCancel: labels.cancel,
      });
      return r?.dataUrl ? [r.dataUrl] : [];
    } catch {
      return []; // kullanıcı vazgeçti
    }
  }
  return new Promise((resolve) => {
    const inp = document.createElement("input");
    inp.type = "file"; inp.accept = "image/*"; inp.multiple = true;
    inp.onchange = async () => {
      const files = [...(inp.files || [])];
      resolve(await Promise.all(files.map((f) => new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.onerror = () => r(null); fr.readAsDataURL(f); }))).then((a) => a.filter(Boolean)));
    };
    inp.click();
  });
}

// Oluşturulan dosya (PDF / Excel) için pencere: İndir / Aç / Paylaş düğmeleri.
// Düğmeler kullanıcının dokunuşuyla çalışır; böylece tarayıcı indirmeyi engellemez.
const DL_T = {
  tr: { t: "Dosya hazır", dl: "İndir", open: "Aç", share: "Paylaş (WhatsApp, Telegram…)", close: "Kapat", saved: "Kaydedildi: Belgeler klasörü" },
  ru: { t: "Файл готов", dl: "Скачать", open: "Открыть", share: "Поделиться (WhatsApp, Telegram…)", close: "Закрыть", saved: "Сохранено в папку «Документы»" },
};
function dlBox(filename, actions) {
  const lg = (localStorage.getItem("kr-lang") || "tr") === "ru" ? "ru" : "tr", T = DL_T[lg];
  document.getElementById("dlbox")?.remove();
  const box = document.createElement("div");
  box.id = "dlbox"; box.className = "dlbox";
  box.innerHTML = `<div class="dlcard"><div class="dlt">${T.t}</div><div class="dlf"></div><div class="dlb"></div><div class="dlmsg"></div></div>`;
  box.querySelector(".dlf").textContent = filename;
  const bb = box.querySelector(".dlb");
  for (const [k, fn, cls] of actions) {
    const b = document.createElement("button"); b.type = "button"; b.textContent = T[k]; if (cls) b.className = cls;
    b.onclick = async () => { try { const m = await fn(); if (m) box.querySelector(".dlmsg").textContent = T[m] || m; } catch (e) { box.querySelector(".dlmsg").textContent = String(e?.message || e); } };
    bb.appendChild(b);
  }
  const c = document.createElement("button"); c.type = "button"; c.textContent = T.close; c.className = "link";
  c.onclick = () => box.remove(); bb.appendChild(c);
  box.addEventListener("click", (e) => { if (e.target === box) box.remove(); });
  document.body.appendChild(box);
}
export async function saveAndShare(filename, base64, mime) {
  if (isNative) {
    const safe = filename.replace(/[\\/:*?"<>|]/g, "-");
    await Filesystem.writeFile({ path: safe, data: base64, directory: Directory.Cache });
    const { uri } = await Filesystem.getUri({ path: safe, directory: Directory.Cache });
    dlBox(filename, [
      ["dl", async () => { try { await Filesystem.requestPermissions(); } catch {} await Filesystem.writeFile({ path: safe, data: base64, directory: Directory.Documents, recursive: true }); return "saved"; }, "primary"],
      ["share", async () => { try { await Share.share({ title: filename, files: [uri] }); } catch { /* kapatıldı */ } }],
    ]);
    return;
  }
  const bin = atob(base64), buf = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
  const file = new File([buf], filename, { type: mime });
  const url = URL.createObjectURL(file);
  const acts = [
    ["dl", () => { const a = document.createElement("a"); a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove(); }, "primary"],
  ];
  if (mime === "application/pdf") acts.push(["open", () => { window.open(url, "_blank"); }]);
  if (navigator.canShare && navigator.canShare({ files: [file] })) acts.push(["share", async () => { try { await navigator.share({ files: [file], title: filename }); } catch { /* kapatıldı */ } }]);
  dlBox(filename, acts);
}

// Web sürümü: internetsiz açılabilmesi için service worker
export function registerSW() {
  if (isNative || !("serviceWorker" in navigator) || location.protocol !== "https:") return;
  const had = !!navigator.serviceWorker.controller;
  let reloaded = false;
  // Yeni sürüm yayınlanınca açık sayfayı kendiliğinden yenile (form/akt açık değilse)
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!had || reloaded) return;
    const busy = () => document.querySelector("#sheet.on, #sheet2.on");
    const go = () => { if (reloaded) return; if (busy()) return setTimeout(go, 5000); reloaded = true; location.reload(); };
    go();
  });
  window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").then((reg) => {
    const check = () => reg.update().catch(() => {});
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") check(); });
    setInterval(check, 15 * 60e3);
  }).catch(() => {}));
}
// iPhone Safari'de, ana ekrana eklenmemişse ipucu göster
export const showIosHint = () => !isNative && /iPhone|iPad|iPod/.test(navigator.userAgent) && !window.navigator.standalone;

export function onBackButton(fn) { if (isNative) App.addListener("backButton", fn); }
export function exitApp() { if (isNative) App.exitApp(); }
