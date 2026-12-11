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
  const support = [];
  const departments = {};
  function mergeSupport(entry) {
    if (!entry || typeof entry !== "object") return;
    for (const number of sanitizeNumberList(entry.support)) {
      if (!support.includes(number)) support.push(number);
    }
    if (!entry.departments || typeof entry.departments !== "object") return;
    for (const [department, departmentEntry] of Object.entries(entry.departments)) {
      if (!departmentEntry || typeof departmentEntry !== "object") continue;
      const list = sanitizeNumberList(departmentEntry.support);
      if (!list.length) continue;
      if (!Object.hasOwn(departments, department)) departments[department] = { support: [] };
      for (const number of list) {
        if (!departments[department].support.includes(number)) departments[department].support.push(number);
      }
    }
  }
  mergeSupport(raw.supportExclusions);
  for (const [key, value] of Object.entries(raw)) {
    const match = /^\d{4}-(\d{2})$/.exec(key);
    if (!match || Number(match[1]) < 1 || Number(match[1]) > 12) continue;
    const entry = typeof value === "string" ? { wip: value } : value;
    if (!entry || typeof entry !== "object") continue;
    const wip = sanitizeNumberList(entry.wip);
    if (wip.length) result[key] = { wip };
    mergeSupport(entry);
  }
  if (support.length || Object.keys(departments).length) {
    result.supportExclusions = {};
    if (support.length) result.supportExclusions.support = support;
    if (Object.keys(departments).length) result.supportExclusions.departments = departments;
  }
  return result;
}

async function readWipNumbers(filePath) {
  try {
    return sanitizeWipNumbers(JSON.parse(await fs.readFile(filePath, "utf8")));
  } catch {
    return {};
  }
}

async function writeWipNumbers(filePath, numbers) {
  const sanitized = sanitizeWipNumbers(numbers);
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, JSON.stringify(sanitized, null, 2), "utf8");
  return sanitized;
}

module.exports = {
  sanitizeSettings, readSettings, writeSettings,
  sanitizeWipNumbers, readWipNumbers, writeWipNumbers
};
