const { randomUUID } = require("node:crypto");

const schemas = {
  departments: {
    label: "課",
    fields: [["id", "課ID"], ["name", "課名"]],
    key: ["id"]
  },
  employees: {
    label: "社員",
    fields: [["id", "社員番号"], ["name", "氏名"], ["department", "所属（課ID）"], ["reportName", "日報名", null, true]],
    key: ["id"]
  },
  monthly: {
    label: "月間就労時間計",
    fields: [["year", "年", "integer"], ["month", "月", "integer"], ["employee", "社員番号"], ["hours", "時間", "hours"]],
    key: ["year", "month", "employee"]
  },
  costs: {
    label: "労務費",
    fields: [["year", "年", "integer"], ["month", "月", "integer"], ["employee", "社員番号"],
      ["pay", "支給総額", "money"], ["health", "健康保険", "money"], ["general", "（内）一般保険", "money"],
      ["childSupport", "（内）子子支援金", "money"], ["care", "（内）介護保険", "money"],
      ["pension", "厚生年金保険", "money"], ["employment", "雇用保険", "money"], ["childContribution", "子供拠出金", "money"]],
    key: ["year", "month", "employee"]
  },
  work: {
    label: "就労時間",
    fields: [["type", "区分"], ["year", "年", "integer"], ["month", "月", "integer"], ["day", "日", "integer"],
      ["estimate", "見積・工程番号"], ["employee", "社員番号"], ["hours", "時間", "hours"]],
    key: []
  }
};

const costKeys = ["pay", "health", "general", "childSupport", "care", "pension", "employment", "childContribution"];
const sumKeys = ["pay", "health", "pension", "employment", "childContribution"];
const emptyData = () => Object.fromEntries(Object.keys(schemas).map(key => [key, []]));
const keyOf = (record, fields) => JSON.stringify(fields.map(field => record[field]));

function roundedRatio(numerator, denominator) {
  const result = (numerator * 2n + denominator) / (denominator * 2n);
  if (result > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("計算結果が大きすぎます。入力値を確認してください。");
  return Number(result);
}

function normalize(type, input) {
  const schema = schemas[type];
  if (!schema || !input || typeof input !== "object" || Array.isArray(input)) throw new Error("データの形式が正しくありません。");
  const record = {};
  for (const [key, label, kind, optional] of schema.fields) {
    const value = input[key];
    if (value === undefined || value === null || String(value).trim() === "") {
      if (!optional) throw new Error(`${label}を入力してください。`);
      record[key] = "";
      continue;
    }
    if (kind) {
      const text = String(value).trim();
      if (!/^\d+(?:\.\d+)?$/.test(text)) throw new Error(`${label}は0以上の数値で入力してください。`);
      const number = Number(text);
      if (!Number.isFinite(number) || number > (kind === "money" ? 1e12 : 10000) || (kind !== "hours" && !Number.isInteger(number))) {
        throw new Error(`${label}の数値が不正です。`);
      }
      if (kind === "hours" && (!Number.isSafeInteger(number * 10000) && Math.abs(number * 10000 - Math.round(number * 10000)) > 1e-7)) {
        throw new Error(`${label}は小数第4位まで入力できます。`);
      }
      record[key] = number;
    } else {
      record[key] = String(value).trim();
      if (record[key].length > 255) throw new Error(`${label}は255文字以内で入力してください。`);
    }
  }
  if (record.year !== undefined && (record.year < 1900 || record.year > 9999)) throw new Error("年は1900〜9999で入力してください。");
  if (record.month !== undefined && (record.month < 1 || record.month > 12)) throw new Error("月は1〜12で入力してください。");
  if (type === "work") {
    if (!["仕掛", "応援"].includes(record.type)) throw new Error("区分は「仕掛」または「応援」を指定してください。");
    const lastDay = new Date(Date.UTC(record.year, record.month, 0)).getUTCDate();
    if (record.day < 1 || record.day > lastDay) throw new Error("存在する日付を入力してください。");
    if (record.hours <= 0) throw new Error("就労時間は0より大きくしてください。");
    record._id = typeof input._id === "string" && input._id ? input._id : randomUUID();
  }
  if (type === "monthly" && record.hours <= 0) throw new Error("月間就労時間は0より大きくしてください。");
  return record;
}

function validateData(data) {
  if (!data || typeof data !== "object") throw new Error("保存データの形式が正しくありません。");
  const result = emptyData();
  for (const [type, schema] of Object.entries(schemas)) {
    if (!Array.isArray(data[type])) throw new Error(`${schema.label}のデータ形式が正しくありません。`);
    const keys = new Set();
    result[type] = data[type].map(item => {
      if (type === "work" && (!item || typeof item._id !== "string" || !item._id)) throw new Error("就労時間の識別子がありません。");
      const record = normalize(type, item);
      const key = type === "work" ? record._id : keyOf(record, schema.key);
      if (keys.has(key)) throw new Error(`${schema.label}に重複したキーがあります。`);
      keys.add(key);
      return record;
    });
  }
  const departments = new Set(result.departments.map(item => item.id));
  const employees = new Set(result.employees.map(item => item.id));
  for (const employee of result.employees) {
    if (!departments.has(employee.department)) throw new Error(`社員 ${employee.id} の所属課が見つかりません。`);
  }
  for (const type of ["monthly", "costs", "work"]) {
    for (const record of result[type]) {
      if (!employees.has(record.employee)) throw new Error(`${schemas[type].label}: 社員 ${record.employee} が見つかりません。`);
    }
  }
  return result;
}

function upsert(data, type, inputs, originalKey) {
  if (!schemas[type] || !Array.isArray(inputs) || inputs.length === 0) throw new Error("登録するデータがありません。");
  const next = structuredClone(validateData(data));
  const schema = schemas[type];
  const incomingKeys = new Set();
  for (const input of inputs) {
    const record = normalize(type, input);
    const key = type === "work" ? record._id : keyOf(record, schema.key);
    if (incomingKeys.has(key)) throw new Error(`${schema.label}の取込データに重複したキーがあります。`);
    incomingKeys.add(key);
    const previousKey = originalKey || key;
    const index = next[type].findIndex(item => (type === "work" ? item._id : keyOf(item, schema.key)) === previousKey);
    if (originalKey && index < 0) throw new Error("編集対象が見つかりません。");
    if (index >= 0) next[type][index] = record;
    else next[type].push(record);
  }
  return validateData(next);
}

function remove(data, type, key) {
  if (!schemas[type]) throw new Error("データ種別が不正です。");
  const next = structuredClone(validateData(data));
  const schema = schemas[type];
  const index = next[type].findIndex(item => (type === "work" ? item._id : keyOf(item, schema.key)) === key);
  if (index < 0) throw new Error("削除対象が見つかりません。");
  next[type].splice(index, 1);
  return validateData(next);
}

function findRecord(data, type, key) {
  const schema = schemas[type];
  if (!schema) throw new Error("データ種別が不正です。");
  return data[type].find(item => (type === "work" ? item._id : keyOf(item, schema.key)) === key);
}

function assertUnchanged(current, expected) {
  if (JSON.stringify(current) !== JSON.stringify(expected)) {
    throw new Error("別の画面で対象データが変更されました。一覧を確認してから操作し直してください。");
  }
}

function checkMode(mode) {
  if (!["仕掛", "応援"].includes(mode)) throw new Error("仕掛または応援を選択してください。");
}

function saveRecord(data, type, input, originalKey, expected, mode) {
  checkMode(mode);
  const record = normalize(type, input);
  if (type === "work" && record.type !== mode) throw new Error("選択中の区分と就労時間の区分が一致しません。");
  if (type === "work" && originalKey && record._id !== originalKey) throw new Error("就労時間の識別子が一致しません。");
  if (originalKey) {
    const current = findRecord(data, type, originalKey);
    if (!expected || !current) throw new Error("編集対象が変更または削除されました。一覧を確認してください。");
    assertUnchanged(current, expected);
    if (type === "work" && current.type !== mode) throw new Error("別の区分の就労時間は編集できません。");
  } else if (findRecord(data, type, type === "work" ? record._id : keyOf(record, schemas[type].key))) {
    throw new Error("同じキーのデータが既にあります。一覧から編集してください。");
  }
  return upsert(data, type, [record], originalKey);
}

function deleteRecord(data, type, key, expected, mode) {
  checkMode(mode);
  const current = findRecord(data, type, key);
  if (!expected || !current) throw new Error("削除対象が変更または削除されました。一覧を確認してください。");
  assertUnchanged(current, expected);
  if (type === "work" && current.type !== mode) throw new Error("別の区分の就労時間は削除できません。");
  return remove(data, type, key);
}

function summarizeWorkHours(data, year, month, type) {
  data = validateData(data);
  year = Number(year); month = Number(month);
  if (!Number.isInteger(year) || year < 1900 || year > 9999 || !Number.isInteger(month) || month < 1 || month > 12 || !["仕掛", "応援"].includes(type)) {
    throw new Error("対象年月と区分を正しく指定してください。");
  }
  const employees = new Map(data.employees.map(item => [item.id, item]));
  const departments = new Map(data.departments.map(item => [item.id, item]));
  const grouped = new Map();
  for (const item of data.work) {
    if (item.year !== year || item.month !== month || item.type !== type) continue;
    const employee = employees.get(item.employee);
    const key = JSON.stringify([employee.department, item.estimate]);
    if (!grouped.has(key)) {
      grouped.set(key, {
        departmentId: employee.department,
        department: departments.get(employee.department).name,
        estimate: item.estimate,
        hoursUnits: 0
      });
    }
    const group = grouped.get(key);
    group.hoursUnits += Math.round(item.hours * 10000);
    if (!Number.isSafeInteger(group.hoursUnits)) throw new Error("就労時間の合計が大きすぎます。入力値を確認してください。");
  }
  return [...grouped.values()]
    .map(({ hoursUnits, ...row }) => ({ ...row, hours: hoursUnits / 10000 }))
    .sort((a, b) => a.departmentId.localeCompare(b.departmentId, "ja", { numeric: true }) ||
      a.estimate.localeCompare(b.estimate, "ja", { numeric: true }));
}

function importRecords(data, type, records, baseline, mode) {
  checkMode(mode);
  if (!schemas[type] || !Array.isArray(records)) throw new Error("取込データの形式が正しくありません。");
  for (const input of records) {
    const record = normalize(type, input);
    if (type === "work") {
      if (record.type !== mode) throw new Error("CSVに選択中と異なる区分の就労時間があります。");
    } else {
      const key = keyOf(record, schemas[type].key);
      assertUnchanged(findRecord(data, type, key), findRecord(baseline, type, key));
    }
  }
  return upsert(data, type, records);
}

function calculate(data, year, month, type) {
  data = validateData(data);
  year = Number(year); month = Number(month);
  if (!Number.isInteger(year) || year < 1900 || year > 9999 || !Number.isInteger(month) || month < 1 || month > 12 || !["仕掛", "応援"].includes(type)) throw new Error("対象年月と区分を正しく指定してください。");
  const work = data.work.filter(item => item.year === year && item.month === month && item.type === type);
  if (!work.length) throw new Error("対象年月・区分の就労時間がありません。");
  const employees = new Map(data.employees.map(item => [item.id, item]));
  const departments = new Map(data.departments.map(item => [item.id, item]));
  const monthly = new Map(data.monthly.filter(x => x.year === year && x.month === month).map(x => [x.employee, x]));
  const costs = new Map(data.costs.filter(x => x.year === year && x.month === month).map(x => [x.employee, x]));
  const groups = new Map();
  for (const item of work) {
    if (!monthly.has(item.employee) || !costs.has(item.employee)) throw new Error(`社員 ${item.employee} の対象月の月間就労時間または労務費が未登録です。`);
    const key = JSON.stringify([item.employee, item.estimate]);
    if (!groups.has(key)) groups.set(key, { employee: item.employee, estimate: item.estimate, hoursUnits: 0 });
    groups.get(key).hoursUnits += Math.round(item.hours * 10000);
    if (!Number.isSafeInteger(groups.get(key).hoursUnits)) throw new Error("就労時間の合計が大きすぎます。入力値を確認してください。");
  }
  const rows = [...groups.values()].map(item => {
    const person = employees.get(item.employee);
    const hours = item.hoursUnits / 10000;
    const ratio = hours / monthly.get(item.employee).hours;
    const monthlyUnits = BigInt(Math.round(monthly.get(item.employee).hours * 10000));
    const row = { departmentId: person.department, department: departments.get(person.department).name,
      employeeId: person.id, employee: person.name, estimate: item.estimate, hours, monthlyHours: monthly.get(item.employee).hours, ratio };
    for (const key of costKeys) row[key] = roundedRatio(BigInt(costs.get(item.employee)[key]) * BigInt(item.hoursUnits), monthlyUnits);
    row.total = sumKeys.reduce((sum, key) => sum + row[key], 0);
    if (!Number.isSafeInteger(row.total)) throw new Error("計算結果が大きすぎます。入力値を確認してください。");
    row.unit = roundedRatio(BigInt(row.total) * 10000n, BigInt(item.hoursUnits));
    return row;
  });
  rows.sort((a, b) => a.departmentId.localeCompare(b.departmentId, "ja", { numeric: true }) || a.employeeId.localeCompare(b.employeeId, "ja", { numeric: true }) || a.estimate.localeCompare(b.estimate, "ja", { numeric: true }));
  const grouped = new Map();
  for (const row of rows) {
    const key = type === "応援" ? JSON.stringify([row.departmentId, row.estimate]) : row.estimate;
    if (!grouped.has(key)) grouped.set(key, {
      ...(type === "応援" ? { departmentId: row.departmentId, department: row.department } : {}),
      estimate: row.estimate, hoursUnits: 0, ...Object.fromEntries(costKeys.map(k => [k, 0])), total: 0, unit: 0
    });
    const target = grouped.get(key);
    target.hoursUnits += Math.round(row.hours * 10000);
    if (!Number.isSafeInteger(target.hoursUnits)) throw new Error("就労時間の合計が大きすぎます。入力値を確認してください。");
    for (const k of costKeys) target[k] += row[k];
    target.total += row.total;
    target.unit += row.unit;
    if (!Number.isSafeInteger(target.total) || !Number.isSafeInteger(target.unit) || costKeys.some(k => !Number.isSafeInteger(target[k]))) throw new Error("集計結果が大きすぎます。入力値を確認してください。");
  }
  const summary = [...grouped.values()].map(row => ({ ...row, hours: row.hoursUnits / 10000 }));
  summary.sort((a, b) => (type === "応援" ? a.departmentId.localeCompare(b.departmentId, "ja", { numeric: true }) : 0) ||
    a.estimate.localeCompare(b.estimate, "ja", { numeric: true }));
  const warnings = [];
  for (const employee of new Set(rows.map(row => row.employeeId))) {
    const totalUnits = data.work.filter(item => item.year === year && item.month === month && item.employee === employee)
      .reduce((sum, item) => sum + Math.round(item.hours * 10000), 0);
    if (totalUnits > Math.round(monthly.get(employee).hours * 10000)) {
      warnings.push(`社員 ${employee} の仕掛・応援の合計時間 ${totalUnits / 10000} が月間就労時間 ${monthly.get(employee).hours} を超えています。`);
    }
  }
  return { year, month, type, rows, summary, warnings };
}

module.exports = { schemas, costKeys, emptyData, keyOf, normalize, validateData, upsert, remove, saveRecord, deleteRecord, importRecords, summarizeWorkHours, calculate };
