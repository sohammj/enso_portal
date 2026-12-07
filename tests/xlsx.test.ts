import { describe, it, expect } from "vitest";
import { strToU8, zipSync } from "fflate";
import { inspectWorkbook } from "../lib/xlsx-safety";
import { parseFile } from "../lib/import";
export function workbook(formula = false) {
  const values = ["name", "age", "email", "mobile"];
  const cells = values
    .map(
      (v, i) =>
        `<c r="${String.fromCharCode(65 + i)}1" t="inlineStr"><is><t>${v}</t></is></c>`,
    )
    .join("");
  const data = [
    "Fictional Excel Client",
    "30",
    "excel@example.test",
    "9000000789",
  ]
    .map(
      (v, i) =>
        `<c r="${String.fromCharCode(65 + i)}2" t="inlineStr">${formula && i === 0 ? "<f>SUM(1,2)</f>" : ""}<is><t>${v}</t></is></c>`,
    )
    .join("");
  return zipSync({
    "[Content_Types].xml": strToU8(
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
    ),
    "xl/workbook.xml": strToU8(
      '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Clients" sheetId="1" r:id="rId1"/></sheets></workbook>',
    ),
    "xl/_rels/workbook.xml.rels": strToU8(
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
    ),
    "xl/worksheets/sheet1.xml": strToU8(
      `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1">${cells}</row><row r="2">${data}</row></sheetData></worksheet>`,
    ),
  });
}
describe("XLSX imports", () => {
  it("reads a real workbook into original column values", async () => {
    const rows = await parseFile(new File([workbook()], "fictional.xlsx"));
    expect(rows[0].name).toBe("Fictional Excel Client");
    expect(rows[0].mobile).toBe("9000000789");
  });
  it("rejects formulas instead of importing stale cached values", () => {
    expect(() => inspectWorkbook(workbook(true))).toThrow("Formula");
  });
  it("rejects oversized expanded archives before parsing cells", () => {
    const bytes = zipSync({
      "xl/workbook.xml": new Uint8Array(11 * 1024 * 1024),
    });
    expect(() => inspectWorkbook(bytes)).toThrow("supported size");
  });
  it("rejects wrong file extensions and oversize CSV", async () => {
    await expect(parseFile(new File(["bad"], "bad.xls"))).rejects.toThrow(
      "CSV or XLSX",
    );
    await expect(
      parseFile(new File([new Uint8Array(6 * 1024 * 1024)], "bad.csv")),
    ).rejects.toThrow("5 MB");
  });
});
