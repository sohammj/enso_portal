import { strFromU8, unzipSync } from "fflate";
export function inspectWorkbook(bytes: Uint8Array) {
  let total = 0,
    files = 0;
  const entries = unzipSync(bytes, {
    filter: (file) => {
      files++;
      total += file.originalSize;
      if (
        files > 200 ||
        file.originalSize > 10 * 1024 * 1024 ||
        total > 30 * 1024 * 1024
      )
        throw Error("Workbook expands beyond the supported size");
      if (
        file.name.includes("..") ||
        file.name.startsWith("/") ||
        /vbaProject|externalLinks/i.test(file.name)
      )
        throw Error("Macros and external references are not accepted");
      return /\.(xml|rels)$/i.test(file.name);
    },
  });
  if (!entries["xl/workbook.xml"]) throw Error("Not an XLSX workbook");
  for (const [name, data] of Object.entries(entries)) {
    const xml = strFromU8(data);
    if (/<!DOCTYPE|<!ENTITY/i.test(xml))
      throw Error("XML entities are not accepted");
    if (/<f(?:\s|>)/.test(xml) && name.startsWith("xl/worksheets/"))
      throw Error("Formula cells are not accepted; export values only");
    if (/TargetMode\s*=\s*["']External/i.test(xml))
      throw Error("External references are not accepted");
  }
}
