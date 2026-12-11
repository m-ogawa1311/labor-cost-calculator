const fs = require("node:fs/promises");
const path = require("node:path");
const { profiles } = require("./parser");

const settingKeys = [
  "startRow", "endRow", "employeeRow",
  "estimateColumn", "processColumn", "descriptionColumn",
  "workPlaceColumn", "allowanceColumn", "hourColumns"
];

function sanitizeSettings(raw) {
  const result = {};
  if (!raw || typeof raw !== "object") return result;
  for (const profile of profiles) {
    const entry = raw[profile.department];
    if (!entry || typeof entry !== "object") continue;
    const settings = {};
    for (const key of settingKeys) {
      if (typeof entry[key] === "string") settings[key] = entry[key].trim().slice(0, 30);
    }
    if (Object.keys(settings).length) result[profile.department] = settings;
  }
  return result;
}

async function readSettings(filePath) {
  try {
    return sanitizeSettings(JSON.parse(await fs.readFile(filePath, "utf8")));
  } catch {
    return {};
  }
}

async function writeSettings(filePath, settings) {
  const sanitized = sanitizeSettings(settings);
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, JSON.stringify(sanitized, null, 2), "utf8");
  return sanitized;
}

function sanitizeNumberList(value) {
  const items = Array.isArray(value) ? value
    : typeof value === "string" ? value.split(/[\n\r,、;；\t]+/) : [];
  const result = [];
  for (const item of items) {
    const number = String(item).trim().slice(0, 20);
    if (number && !result.includes(number)) result.push(number);
  }
  return result;
}

function sanitizeWipNumbers(raw) {
  const result = {};
  if (!raw || typeof raw !== "object") return result;
  const legacy = sanitizeSupport(raw.supportExclusions);
  if (Object.keys(legacy).length) result.supportExclusions = legacy;
  for (const [key, value] of Object.entries(raw)) {
    const match = /^\d{4}-(\d{2})$/.exec(key);
    if (!match || Number(key.slice(0, 4)) < 1900 || Number(match[1]) < 1 || Number(match[1]) > 12) continue;
    const entry = typeof value === "string" ? { wip: value } : value;
    if (!entry || typeof entry !== "object") continue;
    const wip = sanitizeNumberList(entry.wip);
    const month = sanitizeSupport(entry);
    if (wip.length) month.wip = wip;
    if (Object.keys(month).length) result[key] = month;
  }
  return result;
}

function sanitizeSupport(entry) {
  const result = {};
  if (!entry || typeof entry !== "object") return result;
  const support = sanitizeNumberList(entry.support);
  if (support.length) result.support = support;
  const departments = {};
  if (entry.departments && typeof entry.departments === "object") {
    for (const [department, value] of Object.entries(entry.departments)) {
      const list = sanitizeNumberList(value?.support);
      if (list.length) departments[department] = { support: list };
    }
  }
  if (Object.keys(departments).length) result.departments = departments;
  return result;
}

function validatePeriod(period) {
  const match = /^(\d{4})-(\d{2})$/.exec(typeof period === "string" ? period : "");
  if (!match || Number(match[1]) < 1900 || Number(match[2]) < 1 || Number(match[2]) > 12) {
    throw new Error("対象年月を正しく指定してください。");
  }
}

function migrateSupportNumbers(numbers, period) {
  validatePeriod(period);
  const result = sanitizeWipNumbers(numbers);
  const legacy = result.supportExclusions;
  if (!legacy) return result;
  const entry = result[period] || {};
  const support = [...new Set([...(entry.support || []), ...(legacy.support || [])])];
  if (support.length) entry.support = support;
  for (const [department, value] of Object.entries(legacy.departments || {})) {
    entry.departments ||= {};
    const existing = entry.departments[department]?.support || [];
    entry.departments[department] = { support: [...new Set([...existing, ...value.support])] };
  }
  result[period] = entry;
  delete result.supportExclusions;
  return result;
}

function previousPeriod(period) {
  validatePeriod(period);
  const year = Number(period.slice(0, 4));
  const month = Number(period.slice(5, 7));
  if (year === 1900 && month === 1) throw new Error("前月の対象年月が範囲外です。");
  return month === 1 ? `${year - 1}-12` : `${year}-${String(month - 1).padStart(2, "0")}`;
}

function copyPreviousSupport(numbers, period) {
  const previous = previousPeriod(period);
  const result = sanitizeWipNumbers(numbers);
  if (result.supportExclusions) throw new Error("先に全期間共通の応援除外番号を対象年月に移行してください。");
  const support = sanitizeSupport(result[previous]);
  if (!Object.keys(support).length) throw new Error(`${previous} の応援除外番号は登録されていません。`);
  const entry = { ...support };
  if (result[period]?.wip) entry.wip = result[period].wip;
  result[period] = entry;
  return result;
}

async function readWipNumbers(filePath) {
  try {
    return sanitizeWipNumbers(JSON.parse(await fs.readFile(filePath, "utf8")));
  } catch (error) {
    if (error.code === "ENOENT") return {};
    throw error;
  }
}

async function writeWipNumbers(filePath, numbers) {
  const sanitized = sanitizeWipNumbers(numbers);
  const temporary = `${filePath}.${process.pid}.tmp`;
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  try {
    await fs.writeFile(temporary, JSON.stringify(sanitized, null, 2), "utf8");
    await fs.rename(temporary, filePath);
  } catch (error) {
    await fs.rm(temporary, { force: true });
    throw error;
  }
  return sanitized;
}

module.exports = {
  sanitizeSettings, readSettings, writeSettings,
  sanitizeWipNumbers, readWipNumbers, writeWipNumbers,
  validatePeriod, migrateSupportNumbers, previousPeriod, copyPreviousSupport
};
