type Row = Record<string, unknown>;
const fields = (rows: readonly Row[]) => [
  ...new Set(rows.flatMap((r) => Object.keys(r))),
];
export function formatJson(value: unknown) {
  return JSON.stringify(value, null, 2);
}
function cell(value: unknown) {
  if (value == null) return "";
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}
function csvCell(value: unknown) {
  const text = cell(value);
  const dangerous =
    typeof value === "string" &&
    /^(?:[\s\p{Cf}]*[=+@\-＝＋＠－]|[\t\r\n])/u.test(text);
  return '"' + (dangerous ? "'" : "") + text.replaceAll('"', '""') + '"';
}
export function formatCsv(rows: readonly Row[]) {
  const names = fields(rows);
  return [names, ...rows.map((row) => names.map((key) => row[key]))]
    .map((row) => row.map(csvCell).join(","))
    .join("\r\n");
}
export function formatTable(rows: readonly Row[]) {
  const names = fields(rows);
  const lines = [
    names,
    ...rows.map((row) =>
      names.map((key) => {
        const v = row[key];
        return typeof v === "number"
          ? String(Number(v.toFixed(4)))
          : cell(v) || "—";
      }),
    ),
  ];
  const widths = names.map((_, i) =>
    Math.max(...lines.map((line) => line[i].length)),
  );
  return lines
    .map((line) =>
      line
        .map((value, i) => value.padEnd(widths[i]))
        .join("  ")
        .trimEnd(),
    )
    .join("\n");
}
