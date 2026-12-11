const { parse } = require("csv-parse/sync");
const { schemas } = require("./model");

function csvRecords(type, text) {
  const schema = schemas[type];
  if (!schema) throw new Error("データ種別が不正です。");
  const rows = parse(text, { bom: true, skip_empty_lines: true });
  const required = schema.fields.filter(field => !field[3]);
  const layout = [schema.fields, required].find(fields =>
    rows.length && rows[0].length === fields.length && rows[0].every((value, i) => value === fields[i][1]));
  if (!layout) {
    throw new Error(`CSVの見出しが一致しません。必要な見出し: ${required.map(field => field[1]).join(",")}`);
  }
  if (rows.length === 1) throw new Error("CSVにデータ行がありません。");
  return rows.slice(1).map(row => Object.fromEntries(layout.map(([key], i) => [key, row[i]])));
}

module.exports = { csvRecords };
