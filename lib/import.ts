import Papa from "papaparse";
import { inspectWorkbook } from "./xlsx-safety";
import {
  Client,
  intakeSchema,
  clientImportSchema,
  Intake,
  intakeFields,
  matches,
} from "./domain";
export { columnAliases, detectImportMapping } from "./intake-headings";
import { normalizeIntakeHeading } from "./intake-headings";
import { validatedPartialIntake } from "./intake";

export type DateOrder = "DMY" | "MDY";
export type ImportRow = {
  line: number;
  raw: Record<string, unknown>;
  mapped: Partial<Intake>;
  errors: string[];
  warnings: string[];
  duplicateIds: string[];
  receivedAt: string | null;
};

function localTimestamp(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  ms: number,
  offset: number,
): string | null {
  if (
    year < 1900 ||
    year > 2100 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  )
    return null;
  const utc = Date.UTC(year, month - 1, day, hour, minute, second, ms);
  if (new Date(utc).getUTCDate() !== day) return null;
  return new Date(utc - offset * 60_000).toISOString();
}

// Google CSV exports also carry locale-specific dates. The caller can resolve ambiguous slash dates.
export function parseExportTimestamp(
  value: unknown,
  dateOrder?: DateOrder,
): string | null {
  if (typeof value !== "string") return null;
  const parts = value
    .trim()
    .match(
      /^(\d{1,4})[/.\-](\d{1,2})[/.\-](\d{1,4})(?:[T,\s]+(\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?\s*(AM|PM)?)?\s*(?:(?:GMT|UTC)?([+-])(\d{1,2}):?(\d{2})|Z|IST|GMT|UTC)?$/i,
    );
  if (!parts) return null;
  const [
    ,
    first,
    middle,
    last,
    hours,
    minutes,
    seconds,
    fraction,
    amPm,
    sign,
    offsetHour,
    offsetMinute,
  ] = parts;
  let year: number, month: number, day: number;
  if (first.length === 4) {
    [year, month, day] = [Number(first), Number(middle), Number(last)];
  } else if (last.length === 4) {
    const left = Number(first),
      right = Number(middle);
    const inferredOrder = left > 12 ? "DMY" : right > 12 ? "MDY" : dateOrder;
    if (!inferredOrder && left !== right) return null;
    [year, month, day] = [
      Number(last),
      inferredOrder === "MDY" ? left : right,
      inferredOrder === "MDY" ? right : left,
    ];
  } else return null;
  let hour = Number(hours || 0);
  if (amPm) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (amPm.toUpperCase() === "PM" ? 12 : 0);
  }
  let offset = /(?:Z|GMT|UTC)$/i.test(value.trim()) ? 0 : 330;
  if (sign) {
    if (Number(offsetHour) > 14 || Number(offsetMinute) > 59) return null;
    offset =
      (sign === "-" ? -1 : 1) *
      (Number(offsetHour) * 60 + Number(offsetMinute));
  }
  return localTimestamp(
    year,
    month,
    day,
    hour,
    Number(minutes || 0),
    Number(seconds || 0),
    Number((fraction ?? "").padEnd(3, "0").slice(0, 3)),
    offset,
  );
}

export async function parseFile(
  file: File,
): Promise<Record<string, unknown>[]> {
  if (file.size > 5 * 1024 * 1024) throw Error("Maximum file size is 5 MB");
  const ext = file.name.split(".").pop()?.toLowerCase();
  let table: unknown[][];
  if (ext === "csv") {
    const result = Papa.parse<string[]>(await file.text(), {
      skipEmptyLines: "greedy",
    });
    if (result.errors.length)
      throw Error(`CSV could not be parsed: ${result.errors[0].code}`);
    table = result.data;
  } else if (ext === "xlsx") {
    const bytes = new Uint8Array(await file.arrayBuffer());
    inspectWorkbook(bytes);
    const { readSheet } =
      await import("read-excel-file/universal-single-thread");
    table = await readSheet(bytes);
  } else throw Error("Choose a CSV or XLSX file");
  if (table.length > 2001) throw Error("Maximum 2,000 rows per import");
  const originalHeaders = table[0]?.map((cell) => String(cell ?? "")) ?? [];
  if (originalHeaders.length > 100) throw Error("Maximum 100 columns");
  const headers = originalHeaders.map(
    (header, index) => header || `Unnamed column ${index + 1}`,
  );
  if (new Set(headers).size !== headers.length)
    throw Error("Duplicate column names are not accepted");
  return table
    .slice(1)
    .filter((row) => row.some((value) => value != null && String(value).trim()))
    .map((row) => {
      if (
        row
          .slice(headers.length)
          .some((value) => value != null && String(value).trim())
      )
        throw Error("A row has values beyond the last column heading");
      return Object.fromEntries(
        headers.map((header, index) => {
          const cell = row[index];
          // Excel serial dates are local wall time (the workbook has no timezone).
          return [
            header,
            cell instanceof Date
              ? cell.toISOString().slice(0, -1)
              : String(cell ?? ""),
          ];
        }),
      );
    });
}

export function previewImport(
  rows: Record<string, unknown>[],
  mapping: Record<string, string>,
  clients: Client[],
  mode: "intake" | "clients" = "intake",
  dateOrder?: DateOrder,
): ImportRow[] {
  const seen = new Map<string, number>();
  return rows.map((raw, index) => {
    const data: Record<string, unknown> = Object.create(null);
    for (const [column, field] of Object.entries(mapping)) {
      if (intakeFields.includes(field as keyof Intake))
        data[field] = String(raw[column] ?? "").trim();
    }
    if (typeof data.mobile === "string")
      data.mobile = data.mobile.replace(/^'(?=\+?\d)/, "");
    if (typeof data.struggles === "string")
      data.struggles = data.struggles
        .split(/[,;|]/)
        .map((s) => s.trim())
        .filter(Boolean);
    const parsed = (
      mode === "clients" ? clientImportSchema : intakeSchema
    ).safeParse(data);
    const warnings = parsed.success
      ? []
      : parsed.error.issues.map((e) => `${e.path.join(".")}: ${e.message}`);
    const errors = [];
    if (
      !Object.values(data).some((value) =>
        Array.isArray(value) ? value.length > 0 : Boolean(value),
      )
    )
      errors.push("No recognizable values in mapped columns");
    if (new TextEncoder().encode(JSON.stringify(raw)).length > 250000)
      errors.push(
        "Row exceeds 250 KB; split large historical content before import",
      );
    const timestampColumn = Object.keys(raw).find((key) =>
      [
        "timestamp",
        "submitted at",
        "submission time",
        "response timestamp",
      ].includes(normalizeIntakeHeading(key)),
    );
    const receivedAt = timestampColumn
      ? parseExportTimestamp(raw[timestampColumn], dateOrder)
      : null;
    if (timestampColumn && raw[timestampColumn] && !receivedAt)
      warnings.push(
        "Timestamp format could not be confirmed. The original will be preserved.",
      );
    const identity = JSON.stringify(
      Object.fromEntries(
        Object.entries(raw).sort(([a], [b]) => a.localeCompare(b)),
      ),
    );
    const earlier = seen.get(identity);
    if (earlier)
      warnings.push(`Duplicate of row ${earlier}. Only one copy will be kept.`);
    else seen.set(identity, index + 2);
    const mapped = parsed.success ? parsed.data : validatedPartialIntake(data);
    return {
      line: index + 2,
      raw,
      mapped,
      receivedAt,
      errors,
      warnings,
      duplicateIds: matches(clients, mapped).map((c) => c.id),
    };
  });
}
