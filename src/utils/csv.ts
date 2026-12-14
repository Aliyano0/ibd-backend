/**
 * CSV for the admin report downloads (spec 064 §2). Opens in Excel, Google Sheets and LibreOffice.
 *
 * Text that starts with `=`, `+`, `-`, `@`, a tab or a line break gets a leading apostrophe: a spreadsheet would run
 * it as a formula, and customers choose their own names. Numbers come as numbers, so a negative one is left alone.
 */
export type CsvValue = string | number | null | undefined;

const cell = (value: CsvValue): string => {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  const safe = /^[=+\-@\t\r\n]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
};

/** The mark at the start makes Excel read the file as UTF-8. */
export const toCsv = (header: string[], rows: CsvValue[][]): string =>
  `\uFEFF${[header, ...rows].map((row) => row.map(cell).join(",")).join("\r\n")}\r\n`;
