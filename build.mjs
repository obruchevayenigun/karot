// Web kodunu www/ klasörüne paketler (Capacitor bu klasörü APK'nın içine koyar).
import * as esbuild from "esbuild";
import { mkdirSync, copyFileSync, cpSync, readdirSync, readFileSync, writeFileSync } from "node:fs";

mkdirSync("www", { recursive: true });
copyFileSync("src/index.html", "www/index.html");
cpSync("src/kilavuz", "www/kilavuz", { recursive: true });
copyFileSync("src/style.css", "www/style.css");
copyFileSync("src/manifest.webmanifest", "www/manifest.webmanifest");
mkdirSync("www/icons", { recursive: true });
for (const f of readdirSync("src/icons")) copyFileSync("src/icons/" + f, "www/icons/" + f);
mkdirSync("www/img", { recursive: true });
for (const f of readdirSync("src/img")) copyFileSync("src/img/" + f, "www/img/" + f);
// Service worker: her derlemede yeni sürüm adı, böylece telefonlar güncellemeyi alır
writeFileSync("www/sw.js", readFileSync("src/sw.js", "utf8").replace("__VER__", process.env.GITHUB_RUN_NUMBER || String(Date.now())));

const opts = {
  entryPoints: ["src/main.js"],
  bundle: true,
  format: "esm",
  target: ["chrome90"],
  minify: true,
  sourcemap: false,
  outfile: "www/app.js",
  logLevel: "info",
};

if (process.argv.includes("--serve")) {
  // Bilgisayarda tarayıcıdan denemek için: npm run dev → http://localhost:8000
  const ctx = await esbuild.context(opts);
  await ctx.watch();
  await ctx.serve({ servedir: "www", port: 8000 });
  console.log("http://localhost:8000");
} else {
  await esbuild.build(opts);
}
