// Küçük, biçimli .xlsx yazıcı (JSZip ile). Hücreler: { v, f, s } — v değer, f formül (değer önbellek olarak yazılır), s stil adı.
import JSZip from "jszip";

const X = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
export const col = (n) => { let s = ""; n++; while (n) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };
export const ref = (r, c) => col(c) + (r + 1);

// Stil tanımları: [font, fill, border, numFmt, hizalama]
const FONTS = [
  '<font><sz val="10"/><name val="Arial"/></font>',
  '<font><b/><sz val="10"/><name val="Arial"/></font>',
  '<font><b/><sz val="13"/><name val="Arial"/></font>',
  '<font><i/><sz val="9"/><color rgb="FF666666"/><name val="Arial"/></font>',
  '<font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Arial"/></font>',
  '<font><sz val="10"/><color rgb="FF1F4E9E"/><name val="Arial"/></font>',
];
const FILLS = [
  '<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>',
  '<fill><patternFill patternType="solid"><fgColor rgb="FFDCE3EC"/></patternFill></fill>', // 2 başlık
  '<fill><patternFill patternType="solid"><fgColor rgb="FFF2F2F2"/></patternFill></fill>', // 3 grup
  '<fill><patternFill patternType="solid"><fgColor rgb="FFFFF2CC"/></patternFill></fill>', // 4 ara toplam
  '<fill><patternFill patternType="solid"><fgColor rgb="FF2F5D7C"/></patternFill></fill>', // 5 genel toplam
];
const BORDERS = ['<border><left/><right/><top/><bottom/><diagonal/></border>',
  '<border><left style="thin"><color rgb="FFA6A6A6"/></left><right style="thin"><color rgb="FFA6A6A6"/></right><top style="thin"><color rgb="FFA6A6A6"/></top><bottom style="thin"><color rgb="FFA6A6A6"/></bottom><diagonal/></border>'];
const NUMFMTS = { 164: "#,##0.00", 165: "dd.mm.yyyy", 166: "#,##0.00\\ \"₽\"", 167: "0.00#" };
const AL = { c: '<alignment horizontal="center" vertical="center" wrapText="1"/>', l: '<alignment vertical="center" wrapText="1"/>', r: '<alignment horizontal="right" vertical="center"/>', n: "" };
// ad: [font, fill, border, numFmt, align]
const STYLES = {
  "": [0, 0, 0, 0, "n"], title: [2, 0, 0, 0, "n"], note: [3, 0, 0, 0, "n"], b: [1, 0, 0, 0, "n"],
  th: [1, 2, 1, 0, "c"], td: [0, 0, 1, 0, "l"], tdc: [0, 0, 1, 0, "c"], num: [0, 0, 1, 164, "r"], qty: [5, 0, 1, 164, "r"], money: [0, 0, 1, 166, "r"], date: [0, 0, 1, 165, "c"], dateb: [1, 0, 0, 165, "n"],
  grp: [1, 3, 1, 0, "l"], sub: [1, 4, 1, 0, "l"], subnum: [1, 4, 1, 164, "r"], submoney: [1, 4, 1, 166, "r"],
  tot: [4, 5, 1, 0, "l"], totnum: [4, 5, 1, 164, "r"], totmoney: [4, 5, 1, 166, "r"], thk: [0, 0, 1, 167, "r"],
};
const SKEYS = Object.keys(STYLES);
function stylesXml() {
  const xfs = SKEYS.map((k) => { const [fo, fi, bo, nf, al] = STYLES[k]; return `<xf numFmtId="${nf}" fontId="${fo}" fillId="${fi}" borderId="${bo}" xfId="0"${nf ? ' applyNumberFormat="1"' : ""}${fo ? ' applyFont="1"' : ""}${fi ? ' applyFill="1"' : ""}${bo ? ' applyBorder="1"' : ""}${AL[al] ? ' applyAlignment="1">' + AL[al] + "</xf>" : "/>"}`; });
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="${Object.keys(NUMFMTS).length}">${Object.entries(NUMFMTS).map(([id, c]) => `<numFmt numFmtId="${id}" formatCode="${X(c)}"/>`).join("")}</numFmts>
<fonts count="${FONTS.length}">${FONTS.join("")}</fonts><fills count="${FILLS.length}">${FILLS.join("")}</fills><borders count="${BORDERS.length}">${BORDERS.join("")}</borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${xfs.length}">${xfs.join("")}</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
}

// Tarih "YYYY-MM-DD" → Excel seri numarası
export const xlDate = (iso) => { if (!iso) return null; const [y, m, d] = String(iso).slice(0, 10).split("-").map(Number); return (Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 864e5; };

export class Sheet {
  constructor(name) { this.name = name.replace(/[\\/?*[\]:]/g, "-").slice(0, 31); this.rows = []; this.widths = []; this.merges = []; this.freeze = null; this.landscape = true; this.heights = {}; }
  set(r, c, v, s = "", f) { (this.rows[r] ||= [])[c] = { v, s, f }; return ref(r, c); }
  merge(r1, c1, r2, c2) { this.merges.push(`${ref(r1, c1)}:${ref(r2, c2)}`); }
  xml() {
    const sId = (s) => Math.max(0, SKEYS.indexOf(s || ""));
    const rowsXml = this.rows.map((row, r) => {
      if (!row) return "";
      const cells = row.map((cell, c) => {
        if (!cell) return "";
        const a = `r="${ref(r, c)}" s="${sId(cell.s)}"`, { v, f } = cell;
        if (f) return `<c ${a}${typeof v === "string" ? ' t="str"' : ""}><f>${X(f.replace(/^=/, ""))}</f>${v != null && v !== "" ? `<v>${X(v)}</v>` : ""}</c>`;
        if (v == null || v === "") return `<c ${a}/>`;
        if (typeof v === "number" && isFinite(v)) return `<c ${a}><v>${v}</v></c>`;
        return `<c ${a} t="inlineStr"><is><t xml:space="preserve">${X(v)}</t></is></c>`;
      }).join("");
      const h = this.heights[r];
      return `<row r="${r + 1}"${h ? ` ht="${h}" customHeight="1"` : ""}>${cells}</row>`;
    }).join("");
    const cols = this.widths.length ? `<cols>${this.widths.map((w, i) => (w ? `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>` : "")).join("")}</cols>` : "";
    const pane = this.freeze ? `<sheetViews><sheetView workbookViewId="0"><pane ${this.freeze[1] ? `xSplit="${this.freeze[1]}" ` : ""}ySplit="${this.freeze[0]}" topLeftCell="${ref(this.freeze[0], this.freeze[1] || 0)}" activePane="${this.freeze[1] ? "bottomRight" : "bottomLeft"}" state="frozen"/></sheetView></sheetViews>` : '<sheetViews><sheetView workbookViewId="0"/></sheetViews>';
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>${pane}<sheetFormatPr defaultRowHeight="14"/>${cols}<sheetData>${rowsXml}</sheetData>
${this.merges.length ? `<mergeCells count="${this.merges.length}">${this.merges.map((m) => `<mergeCell ref="${m}"/>`).join("")}</mergeCells>` : ""}
<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="${this.landscape ? "landscape" : "portrait"}" fitToWidth="1" fitToHeight="0"/></worksheet>`;
  }
}

export async function workbook(sheets, as = "base64") {
  const z = new JSZip();
  z.file("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`);
  z.file("_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  z.file("xl/workbook.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView/></bookViews><sheets>${sheets.map((s, i) => `<sheet name="${X(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`);
  z.file("xl/_rels/workbook.xml.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`);
  z.file("xl/styles.xml", stylesXml());
  sheets.forEach((s, i) => z.file(`xl/worksheets/sheet${i + 1}.xml`, s.xml()));
  return z.generateAsync({ type: as, compression: "DEFLATE" });
}
