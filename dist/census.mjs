var __defProp = Object.defineProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};

// node_modules/@aavi/sources/dist/src/classify.js
var SEVERITY_ORDER = [
  "lead",
  "galvanized-requiring-replacement",
  "unknown",
  "non-lead"
];
function isClass(value) {
  return typeof value === "string" && SEVERITY_ORDER.includes(value);
}
function isTrimChar(code) {
  return code === 32 || code === 9 || code === 13 || code === 10;
}
function trimAscii(text) {
  let start = 0;
  let end = text.length;
  while (start < end && isTrimChar(text.charCodeAt(start)))
    start++;
  while (end > start && isTrimChar(text.charCodeAt(end - 1)))
    end--;
  return text.slice(start, end);
}
function engineKeyFor(raw) {
  let key;
  if (typeof raw === "string") {
    key = trimAscii(raw);
  } else if (typeof raw === "number" && Number.isSafeInteger(raw) && !Object.is(raw, -0)) {
    key = String(raw);
  } else {
    return null;
  }
  return key === "" ? null : key;
}
function readValue(raw, classMap) {
  try {
    if (typeof classMap !== "object" || classMap === null || Array.isArray(classMap))
      return "unknown";
    for (const mapped2 of Object.values(classMap)) {
      if (!isClass(mapped2))
        return "unknown";
    }
    const key = engineKeyFor(raw);
    if (key === null)
      return "unknown";
    if (!Object.hasOwn(classMap, key))
      return "unknown";
    const mapped = classMap[key];
    return isClass(mapped) ? mapped : "unknown";
  } catch {
    return "unknown";
  }
}
function classify(raw, classMap) {
  return readValue(raw, classMap);
}
function overallClass(classes) {
  if (classes.length === 0) {
    throw new Error("overallClass needs at least one class");
  }
  let worst = SEVERITY_ORDER.length - 1;
  for (const c of classes) {
    const rank = SEVERITY_ORDER.indexOf(c);
    if (rank === -1)
      throw new Error("overallClass received a value that is not a class");
    if (rank < worst)
      worst = rank;
  }
  return SEVERITY_ORDER[worst];
}
function readField(row, field) {
  return Object.hasOwn(row, field) ? row[field] : null;
}
function readPart(row, part, role) {
  const raw = readField(row, part.field);
  return { field: part.field, role, raw, class: readValue(raw, part.classMap) };
}
function applyRaise(base, raise) {
  if (raise.includes("lead"))
    return "lead";
  if (base === "unknown" && raise.includes("galvanized-requiring-replacement")) {
    return "galvanized-requiring-replacement";
  }
  return base;
}
function readSide(row, side) {
  if (!side)
    return void 0;
  const official = side.official ? readPart(row, side.official, "official") : void 0;
  const raise = (side.raiseOnly ?? []).map((p) => readPart(row, p, "raise-only"));
  if (!official && raise.length === 0)
    return void 0;
  return { official, raise };
}
function sideResult(side) {
  if (!side)
    return "not-published";
  const raiseClasses = side.raise.map((p) => p.class);
  const cls = side.official ? applyRaise(side.official.class, raiseClasses) : null;
  const parts = side.official ? [side.official, ...side.raise] : side.raise;
  return { class: cls, parts };
}
function classifyRecord(row, spec) {
  if (typeof row !== "object" || row === null || Array.isArray(row)) {
    throw new TypeError("classifyRecord needs a row object");
  }
  const whole = spec.wholeLine ? readPart(row, spec.wholeLine, "official") : void 0;
  const util = readSide(row, spec.utilitySide);
  const home = readSide(row, spec.homeSide);
  if (!whole && (!util?.official || !home?.official)) {
    throw new Error("classifyRecord needs an official part for every side");
  }
  const officials = [];
  if (whole)
    officials.push(whole.class);
  if (util?.official)
    officials.push(util.official.class);
  if (home?.official)
    officials.push(home.official.class);
  if (officials.length === 0) {
    throw new Error("classifyRecord needs at least one official part");
  }
  const raise = [...util?.raise ?? [], ...home?.raise ?? []].map((p) => p.class);
  const base = overallClass(officials);
  return {
    overall: applyRaise(base, raise),
    base,
    wholeLine: whole ?? "not-published",
    utilitySide: sideResult(util),
    homeSide: sideResult(home)
  };
}

// node_modules/@aavi/sources/dist/src/feed.js
import { createHash } from "node:crypto";

// node_modules/@aavi/sources/dist/src/dialects/arcgis.js
var arcgis_exports = {};
__export(arcgis_exports, {
  OBJECT_ID_FIELD: () => OBJECT_ID_FIELD,
  addressAtUrl: () => addressAtUrl,
  candidateUrl: () => candidateUrl,
  countUrl: () => countUrl,
  fieldListUrl: () => fieldListUrl,
  filterStyle: () => filterStyle,
  groupedUrl: () => groupedUrl,
  readAddressAt: () => readAddressAt,
  readCandidates: () => readCandidates,
  readCount: () => readCount,
  readFieldList: () => readFieldList,
  readGroups: () => readGroups,
  readRecordDate: () => readRecordDate,
  readRowAt: () => readRowAt,
  recordDateUrl: () => recordDateUrl,
  rowAtUrl: () => rowAtUrl,
  rowByIdUrl: () => rowByIdUrl
});

// node_modules/@aavi/sources/dist/src/address.js
function trimEdges(text) {
  const isEdge = (c) => c === " " || c === "	" || c === "\r" || c === "\n";
  let start = 0;
  let end = text.length;
  while (start < end && isEdge(text[start]))
    start++;
  while (end > start && isEdge(text[end - 1]))
    end--;
  return text.slice(start, end);
}
function nonEmptyString(value) {
  return typeof value === "string" && value.length > 0;
}
function rowAddress(spec, row) {
  if (spec.addressPattern === "split") {
    if (spec.houseNumberField === void 0)
      return null;
    const number = row[spec.houseNumberField];
    const street = row[spec.addressField];
    if (typeof number !== "string" || typeof street !== "string")
      return null;
    const trimmedNumber = trimEdges(number);
    const trimmedStreet = trimEdges(street);
    if (trimmedNumber === "" || trimmedStreet === "")
      return null;
    if (spec.fractionField === void 0)
      return `${trimmedNumber} ${trimmedStreet}`;
    const fraction = row[spec.fractionField];
    if (fraction === null || fraction === void 0)
      return `${trimmedNumber} ${trimmedStreet}`;
    if (typeof fraction !== "string")
      return null;
    const trimmedFraction = trimEdges(fraction);
    if (trimmedFraction === "")
      return `${trimmedNumber} ${trimmedStreet}`;
    return `${trimmedNumber} ${trimmedFraction} ${trimmedStreet}`;
  }
  const address = row[spec.addressField];
  return nonEmptyString(address) ? address : null;
}

// node_modules/@aavi/sources/dist/src/quote.js
var ROW_ID = /^row-[a-z0-9]{4}(?:[-._~][a-z0-9]{4}){2}$/;
function quoteRowId(text) {
  if (typeof text !== "string" || !ROW_ID.test(text))
    return null;
  return "'" + text + "'";
}

// node_modules/@aavi/sources/dist/src/where.js
var MATCH_ALL = "1=1";
var BARE_STYLE = { column: (field) => field, accepts: () => true };

// node_modules/@aavi/sources/dist/src/dialects/arcgis.js
var OBJECT_ID_FIELD = "OBJECTID";
function filterStyle(_spec) {
  return BARE_STYLE;
}
function isObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function queryUrl(spec, params) {
  return `${spec.endpoint}/query?${new URLSearchParams(params).toString()}`;
}
function hasErrorObject(body) {
  return "error" in body && body.error !== void 0 && body.error !== null;
}
function attributesOf(features) {
  if (!Array.isArray(features))
    return null;
  const out = [];
  for (const feature of features) {
    if (!isObject(feature) || !isObject(feature.attributes))
      return null;
    out.push(feature.attributes);
  }
  return out;
}
function candidateUrl(spec, where, fields, limit) {
  return queryUrl(spec, {
    f: "json",
    where,
    // Only the fields the answer reads, so no other column ever arrives (C27).
    outFields: [.../* @__PURE__ */ new Set([...fields, OBJECT_ID_FIELD])].join(","),
    returnGeometry: "false",
    orderByFields: OBJECT_ID_FIELD,
    resultRecordCount: String(limit)
  });
}
function readCandidates(body, _fields, limit) {
  if (!isObject(body))
    return { kind: "failed", reason: "bad-shape" };
  if (hasErrorObject(body))
    return { kind: "error" };
  const rows = attributesOf(body.features);
  if (rows === null)
    return { kind: "failed", reason: "bad-shape" };
  const withIds = [];
  for (const row of rows) {
    const id = row[OBJECT_ID_FIELD];
    if (typeof id !== "number" || !Number.isSafeInteger(id) || id < 0 || Object.is(id, -0)) {
      return { kind: "failed", reason: "bad-shape" };
    }
    withIds.push({ ...row, [ROW_ID_PROPERTY]: String(id) });
  }
  if (body.exceededTransferLimit === true || rows.length >= limit)
    return { kind: "incomplete" };
  return { kind: "rows", rows: withIds };
}
function groupedUrl(spec, fields, _cap) {
  return queryUrl(spec, {
    f: "json",
    where: MATCH_ALL,
    returnGeometry: "false",
    groupByFieldsForStatistics: fields.join(","),
    outStatistics: JSON.stringify([
      { statisticType: "count", onStatisticField: OBJECT_ID_FIELD, outStatisticFieldName: "n" }
    ])
  });
}
function readGroups(body, _fields) {
  if (!isObject(body))
    return { kind: "failed", reason: "bad-shape" };
  if (hasErrorObject(body))
    return { kind: "error" };
  const rows = attributesOf(body.features);
  if (rows === null)
    return { kind: "failed", reason: "bad-shape" };
  return { kind: "rows", rows, serverCut: body.exceededTransferLimit === true };
}
function countUrl(spec, where) {
  return queryUrl(spec, {
    f: "json",
    where: where ?? MATCH_ALL,
    returnCountOnly: "true"
  });
}
function readCount(body) {
  if (!isObject(body))
    return { kind: "failed", reason: "bad-shape" };
  if (hasErrorObject(body))
    return { kind: "error" };
  const count = body.count;
  if (typeof count !== "number" || !Number.isInteger(count) || count < 0)
    return { kind: "bad-count" };
  return { kind: "count", count };
}
function addressAtUrl(spec, index, where) {
  return queryUrl(spec, {
    f: "json",
    where,
    outFields: spec.addressField,
    returnGeometry: "false",
    orderByFields: OBJECT_ID_FIELD,
    resultOffset: String(index),
    resultRecordCount: "1"
  });
}
function readAddressAt(spec, body) {
  if (!isObject(body))
    return { kind: "failed", reason: "bad-shape" };
  if (hasErrorObject(body))
    return { kind: "error" };
  const rows = attributesOf(body.features);
  if (rows === null)
    return { kind: "failed", reason: "bad-shape" };
  const row = rows[0];
  if (row === void 0)
    return { kind: "none" };
  const address = row[spec.addressField];
  return { kind: "address", address: typeof address === "string" ? address : null, zip: null };
}
function rowAtUrl(spec, position, where, fields) {
  return queryUrl(spec, {
    f: "json",
    where,
    outFields: [.../* @__PURE__ */ new Set([...fields, OBJECT_ID_FIELD])].join(","),
    returnGeometry: "false",
    orderByFields: OBJECT_ID_FIELD,
    resultOffset: String(position),
    resultRecordCount: "1"
  });
}
function rowByIdUrl(spec, rowId, fields) {
  if (!/^(0|[1-9][0-9]*)$/.test(rowId) || !Number.isSafeInteger(Number(rowId)))
    return null;
  return queryUrl(spec, {
    f: "json",
    where: `${OBJECT_ID_FIELD} = ${rowId}`,
    outFields: [.../* @__PURE__ */ new Set([...fields, OBJECT_ID_FIELD])].join(","),
    returnGeometry: "false",
    resultRecordCount: "1"
  });
}
function readRowAt(body, fields) {
  if (!isObject(body))
    return { kind: "failed", reason: "bad-shape" };
  if (hasErrorObject(body))
    return { kind: "error" };
  const rows = attributesOf(body.features);
  if (rows === null)
    return { kind: "failed", reason: "bad-shape" };
  const raw = rows[0];
  if (raw === void 0)
    return { kind: "none" };
  const id = raw[OBJECT_ID_FIELD];
  if (typeof id !== "number" || !Number.isSafeInteger(id) || id < 0 || Object.is(id, -0)) {
    return { kind: "failed", reason: "bad-shape" };
  }
  const row = {};
  for (const field of fields)
    row[field] = Object.hasOwn(raw, field) ? raw[field] : null;
  row[ROW_ID_PROPERTY] = String(id);
  return { kind: "row", row };
}
function recordDateUrl(spec) {
  return `${spec.endpoint}?f=json`;
}
function readRecordDate(body) {
  if (!isObject(body))
    return { kind: "value", value: void 0 };
  if (hasErrorObject(body))
    return { kind: "error" };
  const info = body.editingInfo;
  return { kind: "value", value: isObject(info) ? info.dataLastEditDate : void 0 };
}
function byCodePoint(a, b) {
  const x = Array.from(a);
  const y = Array.from(b);
  const n = Math.min(x.length, y.length);
  for (let i = 0; i < n; i++) {
    const d = x[i].codePointAt(0) - y[i].codePointAt(0);
    if (d !== 0)
      return d;
  }
  return x.length - y.length;
}
function codesOf(domain) {
  if (!isObject(domain) || domain.type !== "codedValue" || !Array.isArray(domain.codedValues))
    return void 0;
  const codes = [];
  for (const value of domain.codedValues) {
    if (!isObject(value))
      return void 0;
    const code = value.code;
    if (typeof code !== "string" && typeof code !== "number")
      return void 0;
    codes.push(String(code));
  }
  return [...new Set(codes)].sort(byCodePoint);
}
function fieldListUrl(spec) {
  return `${spec.endpoint}?f=json`;
}
function readFieldList(_spec, bodies) {
  const body = bodies[0];
  if (bodies.length !== 1 || !isObject(body) || !Array.isArray(body.fields)) {
    return { kind: "failed", reason: "bad-shape" };
  }
  const fields = [];
  for (const entry of body.fields) {
    if (!isObject(entry) || typeof entry.name !== "string" || typeof entry.type !== "string") {
      return { kind: "failed", reason: "bad-shape" };
    }
    const codes = codesOf(entry.domain);
    fields.push(codes === void 0 ? { name: entry.name, type: entry.type } : { name: entry.name, type: entry.type, codes });
  }
  return { kind: "fields", fields };
}

// node_modules/@aavi/sources/dist/src/dialects/ckan.js
var ckan_exports = {};
__export(ckan_exports, {
  addressAtUrl: () => addressAtUrl2,
  candidateUrl: () => candidateUrl2,
  completeRow: () => completeRow,
  countUrl: () => countUrl2,
  fieldListUrl: () => fieldListUrl2,
  filterStyle: () => filterStyle2,
  groupedUrl: () => groupedUrl2,
  rangeUrl: () => rangeUrl,
  readAddressAt: () => readAddressAt2,
  readCandidates: () => readCandidates2,
  readCount: () => readCount2,
  readFieldList: () => readFieldList2,
  readGroups: () => readGroups2,
  readRange: () => readRange,
  readRecordDate: () => readRecordDate2,
  readRowAt: () => readRowAt2,
  readWholeNumber: () => readWholeNumber,
  recordDateUrl: () => recordDateUrl2,
  rowAtUrl: () => rowAtUrl2,
  rowByIdUrl: () => rowByIdUrl2
});
var ROW_ID_COLUMN = "_id";
function isObject2(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function leadColumn(field) {
  return `l."${field}"`;
}
function addressColumn(field) {
  return `a."${field}"`;
}
function column(spec, field) {
  if (spec.addressTable === void 0)
    return leadColumn(field);
  const inAddressTable = field === spec.addressField || field === spec.houseNumberField || field === spec.zipField || field === spec.fractionField || field === spec.unitField || field === spec.cityField;
  return inAddressTable ? addressColumn(field) : leadColumn(field);
}
function from(spec, joined) {
  const lead = `"${spec.resource ?? ""}" l`;
  if (joined && spec.addressTable !== void 0) {
    const t = spec.addressTable;
    return `FROM "${t.resource}" a JOIN ${lead} ON ${leadColumn(t.leadKey)} = ${addressColumn(t.key)}`;
  }
  return `FROM ${lead}`;
}
function sqlUrl(spec, sql) {
  const url = new URL(spec.endpoint);
  url.search = new URLSearchParams({ sql }).toString();
  return url.toString();
}
function filterStyle2(spec) {
  return {
    column: (field) => column(spec, field),
    accepts: (quoted) => !quoted.includes("--")
  };
}
function recordsOf(body) {
  if (!isObject2(body) || body.success !== true)
    return null;
  const result = body.result;
  if (!isObject2(result) || !Array.isArray(result.records))
    return null;
  const out = [];
  for (const record of result.records) {
    if (!isObject2(record))
      return null;
    out.push(record);
  }
  return out;
}
function completeRow(raw, fields) {
  const out = {};
  for (const field of fields)
    out[field] = Object.hasOwn(raw, field) ? raw[field] : null;
  return out;
}
function readWholeNumber(value) {
  if (typeof value !== "number")
    return null;
  if (!Number.isSafeInteger(value) || value < 0 || Object.is(value, -0))
    return null;
  return value;
}
function candidateUrl2(spec, where, fields, limit) {
  const list = [...fields.map((f) => column(spec, f)), `l."${ROW_ID_COLUMN}" AS ${ROW_ID_COLUMN}`].join(", ");
  return sqlUrl(spec, `SELECT ${list} ${from(spec, true)} WHERE ${where} LIMIT ${limit}`);
}
function readCandidates2(body, fields, limit) {
  const records = recordsOf(body);
  if (records === null)
    return { kind: "failed", reason: "bad-shape" };
  const rows = [];
  for (const record of records) {
    const id = readWholeNumber(record[ROW_ID_COLUMN]);
    if (id === null)
      return { kind: "failed", reason: "bad-shape" };
    rows.push({ ...completeRow(record, fields), [ROW_ID_PROPERTY]: String(id) });
  }
  if (records.length >= limit)
    return { kind: "incomplete" };
  return { kind: "rows", rows };
}
function groupedUrl2(spec, fields, cap) {
  const list = fields.map(leadColumn).join(", ");
  return sqlUrl(spec, `SELECT ${list}, count(*) AS n ${from(spec, false)} GROUP BY ${list} ORDER BY ${list} LIMIT ${cap + 1}`);
}
function readGroups2(body, fields) {
  const records = recordsOf(body);
  if (records === null)
    return { kind: "failed", reason: "bad-shape" };
  return {
    kind: "rows",
    rows: records.map((r) => ({ ...completeRow(r, fields), n: readWholeNumber(r.n) })),
    serverCut: false
  };
}
function countUrl2(spec, where) {
  if (where === void 0 || where === MATCH_ALL) {
    return sqlUrl(spec, `SELECT count(*) AS n ${from(spec, false)}`);
  }
  return sqlUrl(spec, `SELECT count(*) AS n ${from(spec, true)} WHERE ${where}`);
}
function readCount2(body) {
  const records = recordsOf(body);
  const row = records?.[0];
  if (records === null || records.length !== 1 || row === void 0 || !Object.hasOwn(row, "n")) {
    return { kind: "failed", reason: "bad-shape" };
  }
  const n = readWholeNumber(row.n);
  return n === null ? { kind: "bad-count" } : { kind: "count", count: n };
}
function rangeUrl(spec) {
  const id = leadColumn(ROW_ID_COLUMN);
  return sqlUrl(spec, `SELECT min(${id}) AS lo, max(${id}) AS hi ${from(spec, false)}`);
}
function readRange(body) {
  const records = recordsOf(body);
  const row = records?.[0];
  if (records === null || records.length !== 1 || row === void 0) {
    return { kind: "failed", reason: "bad-shape" };
  }
  const lo = readWholeNumber(row.lo);
  const hi = readWholeNumber(row.hi);
  if (lo === null || hi === null || lo > hi)
    return { kind: "bad-range" };
  return { kind: "range", lo, hi };
}
function addressAtUrl2(spec, id, where) {
  const names = [spec.addressField];
  if (spec.houseNumberField !== void 0)
    names.push(spec.houseNumberField);
  if (spec.fractionField !== void 0)
    names.push(spec.fractionField);
  if (spec.unitField !== void 0)
    names.push(spec.unitField);
  if (spec.zipField !== void 0)
    names.push(spec.zipField);
  const list = names.map((f) => column(spec, f)).join(", ");
  const filter = where === MATCH_ALL ? "" : ` AND ${where}`;
  return sqlUrl(spec, `SELECT ${list} ${from(spec, true)} WHERE ${leadColumn(ROW_ID_COLUMN)} = ${id}${filter} LIMIT 1`);
}
function readAddressAt2(spec, body) {
  const records = recordsOf(body);
  if (records === null)
    return { kind: "failed", reason: "bad-shape" };
  const row = records[0];
  if (row === void 0)
    return { kind: "unresolved" };
  const address = rowAddress(spec, row);
  if (address === null)
    return { kind: "unresolved" };
  const zip = spec.zipField === void 0 ? void 0 : row[spec.zipField];
  return { kind: "address", address, zip: typeof zip === "string" ? zip : null };
}
function rowAtUrl2(spec, position, where, fields) {
  const list = [...fields.map((f) => column(spec, f)), `l."${ROW_ID_COLUMN}" AS ${ROW_ID_COLUMN}`].join(", ");
  const filter = where === MATCH_ALL ? "" : ` AND ${where}`;
  return sqlUrl(spec, `SELECT ${list} ${from(spec, true)} WHERE ${leadColumn(ROW_ID_COLUMN)} = ${position}${filter} LIMIT 1`);
}
function rowByIdUrl2(spec, rowId, fields) {
  if (!/^(0|[1-9][0-9]*)$/.test(rowId) || !Number.isSafeInteger(Number(rowId)))
    return null;
  const list = [...fields.map((f) => column(spec, f)), `l."${ROW_ID_COLUMN}" AS ${ROW_ID_COLUMN}`].join(", ");
  return sqlUrl(spec, `SELECT ${list} ${from(spec, true)} WHERE ${leadColumn(ROW_ID_COLUMN)} = ${rowId} LIMIT 1`);
}
function readRowAt2(body, fields) {
  const records = recordsOf(body);
  if (records === null)
    return { kind: "failed", reason: "bad-shape" };
  const raw = records[0];
  if (raw === void 0)
    return { kind: "unresolved" };
  const id = readWholeNumber(raw[ROW_ID_COLUMN]);
  if (id === null)
    return { kind: "failed", reason: "bad-shape" };
  return { kind: "row", row: { ...completeRow(raw, fields), [ROW_ID_PROPERTY]: String(id) } };
}
function recordDateUrl2(spec) {
  const url = new URL(spec.endpoint);
  url.pathname = "/api/3/action/resource_show";
  url.search = new URLSearchParams({ id: spec.resource ?? "" }).toString();
  return url.toString();
}
function fieldListUrl2(spec) {
  const one = (resource) => {
    const url = new URL(spec.endpoint);
    url.pathname = "/api/3/action/datastore_search";
    url.search = new URLSearchParams({ resource_id: resource, limit: "0" }).toString();
    return url.toString();
  };
  const urls = [one(spec.resource ?? "")];
  if (spec.addressTable !== void 0)
    urls.push(one(spec.addressTable.resource));
  return urls;
}
function fieldsOf(body, prefix) {
  if (!isObject2(body) || body.success !== true || !isObject2(body.result))
    return null;
  const list = body.result.fields;
  if (!Array.isArray(list))
    return null;
  const out = [];
  for (const entry of list) {
    if (!isObject2(entry) || typeof entry.id !== "string" || typeof entry.type !== "string")
      return null;
    out.push({ name: `${prefix}${entry.id}`, type: entry.type });
  }
  return out;
}
function readFieldList2(spec, bodies) {
  const joined = spec.addressTable !== void 0;
  if (bodies.length !== (joined ? 2 : 1))
    return { kind: "failed", reason: "bad-shape" };
  const fields = [];
  for (const [index, body] of bodies.entries()) {
    const prefix = joined ? index === 0 ? "l." : "a." : "";
    const read = fieldsOf(body, prefix);
    if (read === null)
      return { kind: "failed", reason: "bad-shape" };
    fields.push(...read);
  }
  return { kind: "fields", fields };
}
function readRecordDate2(body) {
  if (!isObject2(body) || body.success !== true || !isObject2(body.result)) {
    return { kind: "failed", reason: "bad-shape" };
  }
  return { kind: "value", value: body.result.last_modified };
}

// node_modules/@aavi/sources/dist/src/dialects/socrata.js
var socrata_exports = {};
__export(socrata_exports, {
  addressAtUrl: () => addressAtUrl3,
  addressByIdUrl: () => addressByIdUrl,
  candidateUrl: () => candidateUrl3,
  completeRow: () => completeRow2,
  countUrl: () => countUrl3,
  fieldListUrl: () => fieldListUrl3,
  filterStyle: () => filterStyle3,
  groupedUrl: () => groupedUrl3,
  readAddressAt: () => readAddressAt3,
  readAddressById: () => readAddressById,
  readCandidates: () => readCandidates3,
  readCount: () => readCount3,
  readFieldList: () => readFieldList3,
  readGroups: () => readGroups3,
  readRecordDate: () => readRecordDate3,
  readRowAt: () => readRowAt3,
  readTextCount: () => readTextCount,
  recordDateUrl: () => recordDateUrl3,
  rowAtUrl: () => rowAtUrl3,
  rowByIdUrl: () => rowByIdUrl3
});
var ROW_ID_FIELD = ":id";
function filterStyle3(_spec) {
  return BARE_STYLE;
}
function isObject3(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function rowsOf(body) {
  if (!Array.isArray(body))
    return null;
  const out = [];
  for (const row of body) {
    if (!isObject3(row))
      return null;
    out.push(row);
  }
  return out;
}
function queryUrl2(spec, params) {
  return `${spec.endpoint}?${new URLSearchParams(params).toString()}`;
}
function completeRow2(raw, fields) {
  const out = {};
  for (const field of fields)
    out[field] = Object.hasOwn(raw, field) ? raw[field] : null;
  return out;
}
function readTextCount(value) {
  if (typeof value !== "string")
    return null;
  if (!/^(0|[1-9][0-9]*)$/.test(value))
    return null;
  const n = Number(value);
  return Number.isSafeInteger(n) ? n : null;
}
function candidateUrl3(spec, where, fields, limit) {
  return queryUrl2(spec, {
    $select: [ROW_ID_FIELD, ...fields].join(","),
    $where: where,
    $limit: String(limit)
  });
}
function readCandidates3(body, fields, limit) {
  const rows = rowsOf(body);
  if (rows === null)
    return { kind: "failed", reason: "bad-shape" };
  const withIds = [];
  for (const row of rows) {
    const id = row[ROW_ID_FIELD];
    if (typeof id !== "string" || id === "")
      return { kind: "failed", reason: "bad-shape" };
    withIds.push({ ...completeRow2(row, fields), [ROW_ID_PROPERTY]: id });
  }
  if (rows.length >= limit)
    return { kind: "incomplete" };
  return { kind: "rows", rows: withIds };
}
function groupedUrl3(spec, fields, cap) {
  const list = fields.join(",");
  return queryUrl2(spec, {
    $select: `${list},count(*) as n`,
    $group: list,
    $order: list,
    $limit: String(cap + 1)
  });
}
function readGroups3(body, fields) {
  const rows = rowsOf(body);
  if (rows === null)
    return { kind: "failed", reason: "bad-shape" };
  return {
    kind: "rows",
    rows: rows.map((row) => ({ ...completeRow2(row, fields), n: readTextCount(row.n) })),
    serverCut: false
  };
}
function countUrl3(spec, where) {
  const params = { $select: "count(*) as n" };
  if (where !== void 0 && where !== MATCH_ALL)
    params.$where = where;
  return queryUrl2(spec, params);
}
function readCount3(body) {
  const rows = rowsOf(body);
  if (rows === null || rows.length !== 1)
    return { kind: "failed", reason: "bad-shape" };
  const row = rows[0];
  if (row === void 0 || !Object.hasOwn(row, "n"))
    return { kind: "failed", reason: "bad-shape" };
  const n = readTextCount(row.n);
  return n === null ? { kind: "bad-count" } : { kind: "count", count: n };
}
function addressAtUrl3(spec, index, where) {
  const params = { $select: ROW_ID_FIELD };
  if (where !== MATCH_ALL)
    params.$where = where;
  params.$order = ROW_ID_FIELD;
  params.$offset = String(index);
  params.$limit = "1";
  return queryUrl2(spec, params);
}
function readAddressAt3(_spec, body) {
  const rows = rowsOf(body);
  if (rows === null)
    return { kind: "failed", reason: "bad-shape" };
  const row = rows[0];
  if (row === void 0)
    return { kind: "none" };
  const id = row[ROW_ID_FIELD];
  const quoted = typeof id === "string" ? quoteRowId(id) : null;
  return quoted === null ? { kind: "unresolved" } : { kind: "row-id", quoted };
}
function addressByIdUrl(spec, quotedId) {
  const select = spec.zipField === void 0 ? spec.addressField : `${spec.addressField},${spec.zipField}`;
  return queryUrl2(spec, { $select: select, $where: `${ROW_ID_FIELD} = ${quotedId}`, $limit: "1" });
}
function readAddressById(spec, body) {
  const rows = rowsOf(body);
  if (rows === null)
    return { kind: "failed", reason: "bad-shape" };
  const row = rows[0];
  if (rows.length !== 1 || row === void 0)
    return { kind: "unresolved" };
  const address = row[spec.addressField];
  const zip = spec.zipField === void 0 ? void 0 : row[spec.zipField];
  return {
    kind: "address",
    address: typeof address === "string" ? address : null,
    zip: typeof zip === "string" ? zip : null
  };
}
function rowAtUrl3(spec, position, where, fields) {
  const params = { $select: [ROW_ID_FIELD, ...fields].join(",") };
  if (where !== MATCH_ALL)
    params.$where = where;
  params.$order = ROW_ID_FIELD;
  params.$offset = String(position);
  params.$limit = "1";
  return queryUrl2(spec, params);
}
function rowByIdUrl3(spec, rowId, fields) {
  const quoted = quoteRowId(rowId);
  if (quoted === null)
    return null;
  return queryUrl2(spec, {
    $select: [ROW_ID_FIELD, ...fields].join(","),
    $where: `${ROW_ID_FIELD} = ${quoted}`,
    $limit: "1"
  });
}
function readRowAt3(body, fields) {
  const rows = rowsOf(body);
  if (rows === null)
    return { kind: "failed", reason: "bad-shape" };
  const raw = rows[0];
  if (raw === void 0)
    return { kind: "none" };
  const id = raw[ROW_ID_FIELD];
  if (typeof id !== "string" || id === "")
    return { kind: "unresolved" };
  return { kind: "row", row: { ...completeRow2(raw, fields), [ROW_ID_PROPERTY]: id } };
}
function recordDateUrl3(spec) {
  const id = new URL(spec.endpoint).pathname.split("/").pop()?.replace(/\.json$/, "") ?? "";
  return new URL(`/api/views/${id}.json`, spec.endpoint).toString();
}
function readRecordDate3(body) {
  return { kind: "value", value: isObject3(body) ? body.rowsUpdatedAt : void 0 };
}
function fieldListUrl3(spec) {
  return recordDateUrl3(spec);
}
var FIELD_LIMIT = 2e3;
function readFieldList3(_spec, bodies) {
  const failed = { kind: "failed", reason: "bad-shape" };
  const body = bodies[0];
  if (bodies.length !== 1 || !isObject3(body) || !Array.isArray(body.columns))
    return failed;
  if (body.columns.length > FIELD_LIMIT)
    return failed;
  const fields = [];
  const seen = /* @__PURE__ */ new Set();
  for (const column2 of body.columns) {
    if (!isObject3(column2))
      return failed;
    const { fieldName, dataTypeName } = column2;
    if (typeof fieldName !== "string" || typeof dataTypeName !== "string")
      return failed;
    if (seen.has(fieldName))
      return failed;
    seen.add(fieldName);
    fields.push({ name: fieldName, type: dataTypeName });
  }
  fields.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  return { kind: "fields", fields };
}

// node_modules/@aavi/sources/dist/src/net.js
var TIMEOUT_MS = 1e4;
var MAX_BODY_BYTES = 1048576;
var MAX_REDIRECTS = 3;
var REDIRECT_STATUSES = /* @__PURE__ */ new Set([301, 302, 303, 307, 308]);
var TLS_CODE = /^(CERT_|ERR_TLS_|ERR_SSL_|DEPTH_ZERO_SELF_SIGNED_CERT$|UNABLE_TO_VERIFY_LEAF_SIGNATURE$|SELF_SIGNED_CERT_IN_CHAIN$|UNABLE_TO_GET_ISSUER_CERT|ERROR_IN_CERT)/;
var Failure = class extends Error {
  reason;
  constructor(reason) {
    super(reason);
    this.reason = reason;
  }
};
function errorCode(error) {
  if (typeof error !== "object" || error === null)
    return "";
  const own = error.code;
  const cause = error.cause;
  const inner = typeof cause === "object" && cause !== null ? cause.code : void 0;
  if (typeof inner === "string")
    return inner;
  return typeof own === "string" ? own : "";
}
function classifyError(error, timedOut) {
  if (error instanceof Failure)
    return error.reason;
  if (timedOut)
    return "timeout";
  if (TLS_CODE.test(errorCode(error)))
    return "tls";
  const name = typeof error === "object" && error !== null ? error.name : void 0;
  if (name === "AbortError" || name === "TimeoutError")
    return "timeout";
  return "network";
}
function parseHttps(text, base) {
  try {
    const url = base === void 0 ? new URL(text) : new URL(text, base);
    return url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}
async function readCapped(response, aborted) {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    void response.body?.cancel().catch(() => {
    });
    throw new Failure("too-large");
  }
  if (response.body === null)
    return "";
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    for (; ; ) {
      const step = await Promise.race([reader.read(), aborted]);
      if (step.done)
        break;
      total += step.value.byteLength;
      if (total > MAX_BODY_BYTES)
        throw new Failure("too-large");
      chunks.push(step.value);
    }
  } catch (error) {
    void reader.cancel().catch(() => {
    });
    throw error;
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8").decode(bytes);
}
function withoutAccept(headers) {
  const kept = {};
  for (const [name, value] of Object.entries(headers ?? {})) {
    if (name.toLowerCase() !== "accept")
      kept[name] = value;
  }
  return kept;
}
async function guardedFetch(url, deps = {}, timeoutMs = TIMEOUT_MS, headers) {
  let current = parseHttps(url);
  if (current === null)
    return { ok: false, reason: "scheme" };
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const aborted = new Promise((_resolve, reject) => {
    controller.signal.addEventListener("abort", () => reject(new Failure("timeout")), { once: true });
  });
  aborted.catch(() => {
  });
  try {
    const doFetch = deps.fetch ?? globalThis.fetch;
    let redirects = 0;
    for (; ; ) {
      const response = await Promise.race([
        doFetch(current.href, {
          redirect: "manual",
          signal: controller.signal,
          // Header names are case-insensitive, so every spelling of accept is dropped.
          headers: { ...withoutAccept(headers), accept: "application/json" }
        }),
        aborted
      ]);
      if (REDIRECT_STATUSES.has(response.status)) {
        void response.body?.cancel().catch(() => {
        });
        const location = response.headers.get("location");
        if (location === null)
          return { ok: false, reason: "http-status" };
        const target = parseHttps(location, current.href);
        if (target === null) {
          let parsable = true;
          try {
            new URL(location, current.href);
          } catch {
            parsable = false;
          }
          return { ok: false, reason: parsable ? "scheme" : "redirect-host" };
        }
        if (target.host !== current.host)
          return { ok: false, reason: "redirect-host" };
        if (redirects >= MAX_REDIRECTS)
          return { ok: false, reason: "redirect-limit" };
        redirects += 1;
        current = target;
        continue;
      }
      if (response.status < 200 || response.status > 299) {
        void response.body?.cancel().catch(() => {
        });
        return { ok: false, reason: "http-status" };
      }
      return { ok: true, text: await readCapped(response, aborted) };
    }
  } catch (error) {
    return { ok: false, reason: classifyError(error, timedOut) };
  } finally {
    clearTimeout(timer);
  }
}
async function guardedJson(url, deps = {}, timeoutMs = TIMEOUT_MS, headers) {
  const result = await guardedFetch(url, deps, timeoutMs, headers);
  if (!result.ok)
    return result;
  if (result.text.length === 0)
    return { ok: false, reason: "bad-json" };
  try {
    return { ok: true, value: JSON.parse(result.text) };
  } catch {
    return { ok: false, reason: "bad-json" };
  }
}

// node_modules/@aavi/sources/dist/src/parts.js
function declaredParts(spec) {
  const out = [];
  if (spec.wholeLine) {
    out.push({ path: "wholeLine", slot: "wholeLine", role: "official", part: spec.wholeLine });
  }
  for (const slot of ["utilitySide", "homeSide"]) {
    const side = spec[slot];
    if (!side)
      continue;
    if (side.official) {
      out.push({ path: `${slot}.official`, slot, role: "official", part: side.official });
    }
    side.raiseOnly?.forEach((part, i) => {
      out.push({ path: `${slot}.raiseOnly[${i}]`, slot, role: "raise-only", part });
    });
  }
  return out;
}

// node_modules/@aavi/sources/dist/src/feed.js
var MAX_GROUPS = 1e3;
var SOCRATA_MAX_GROUPS = 5e3;
var ROW_ID_PROPERTY = "__rowId";
var MAX_FIELD_COUNT = 2e3;
var DIALECTS = { arcgis: arcgis_exports, socrata: socrata_exports, ckan: ckan_exports };
function dialectFor(spec) {
  const dialect = DIALECTS[spec.dialect];
  if (dialect === void 0)
    throw new Error("no dialect for spec");
  return dialect;
}
function groupCap(spec) {
  return spec.dialect === "arcgis" ? MAX_GROUPS : SOCRATA_MAX_GROUPS;
}
var MAX_SAMPLE_SIZE = 2 ** 48 - 1;
function timeoutFor(spec, kind) {
  if (kind === "group")
    return spec.groupTimeoutMs ?? spec.timeoutMs ?? TIMEOUT_MS;
  return spec.timeoutMs ?? TIMEOUT_MS;
}
async function readJson(spec, kind, url, deps) {
  if (deps.beforeRequest !== void 0 && !await deps.beforeRequest(spec.key)) {
    return { ok: false, reason: "network" };
  }
  let headers;
  if (spec.dialect === "socrata" && typeof deps.appToken === "string" && deps.appToken !== "" && new URL(url).host === new URL(spec.endpoint).host) {
    headers = { "X-App-Token": deps.appToken };
  }
  return guardedJson(url, deps, timeoutFor(spec, kind), headers);
}
function partFields(spec) {
  return [...new Set(declaredParts(spec).map((d) => d.part.field))];
}
async function groupedStatistics(spec, fields, deps) {
  const dialect = dialectFor(spec);
  const cap = groupCap(spec);
  const result = await readJson(spec, "group", dialect.groupedUrl(spec, fields, cap), deps);
  if (!result.ok)
    return { kind: "failed", reason: result.reason };
  const read = dialect.readGroups(result.value, fields);
  if (read.kind !== "rows")
    return read;
  return { kind: "rows", rows: read.rows, truncated: read.serverCut || read.rows.length > cap };
}
async function queryGroupedCounts(spec, deps = {}) {
  const field = spec.wholeLine?.field;
  if (field === void 0)
    return { kind: "error" };
  const reply = await groupedStatistics(spec, [field], deps);
  if (reply.kind !== "rows")
    return reply;
  if (reply.truncated)
    return { kind: "truncated" };
  return {
    kind: "groups",
    groups: reply.rows.map((attributes) => ({ value: attributes[field], n: attributes.n }))
  };
}
async function queryPartGroups(spec, deps = {}) {
  const fields = partFields(spec);
  const reply = await groupedStatistics(spec, fields, deps);
  if (reply.kind !== "rows")
    return reply;
  if (reply.truncated)
    return { kind: "truncated" };
  return {
    kind: "groups",
    groups: reply.rows.map((attributes) => ({
      values: Object.fromEntries(fields.map((f) => [f, attributes[f]])),
      n: attributes.n
    }))
  };
}
function compareCodePoints(a, b) {
  const x = Array.from(a);
  const y = Array.from(b);
  const n = Math.min(x.length, y.length);
  for (let i = 0; i < n; i++) {
    const d = x[i].codePointAt(0) - y[i].codePointAt(0);
    if (d !== 0)
      return d;
  }
  return x.length - y.length;
}
async function queryFieldList(spec, deps = {}) {
  const dialect = dialectFor(spec);
  const named = dialect.fieldListUrl(spec);
  const urls = typeof named === "string" ? [named] : named;
  const bodies = [];
  for (const url of urls) {
    const result = await readJson(spec, "fields", url, deps);
    if (!result.ok)
      return { kind: "failed", reason: result.reason };
    bodies.push(result.value);
  }
  const read = dialect.readFieldList(spec, bodies);
  if (read.kind !== "fields")
    return { kind: "failed", reason: "bad-shape" };
  if (!Array.isArray(read.fields) || read.fields.length > MAX_FIELD_COUNT) {
    return { kind: "failed", reason: "bad-shape" };
  }
  const fields = [];
  const seen = /* @__PURE__ */ new Set();
  for (const entry of read.fields) {
    if (typeof entry !== "object" || entry === null)
      return { kind: "failed", reason: "bad-shape" };
    const { name, type, codes } = entry;
    if (typeof name !== "string" || typeof type !== "string")
      return { kind: "failed", reason: "bad-shape" };
    if (seen.has(name))
      return { kind: "failed", reason: "bad-shape" };
    seen.add(name);
    if (codes === void 0) {
      fields.push({ name, type });
    } else if (Array.isArray(codes) && codes.every((c) => typeof c === "string")) {
      fields.push({ name, type, codes: [...codes].sort(compareCodePoints) });
    } else {
      return { kind: "failed", reason: "bad-shape" };
    }
  }
  fields.sort((a, b) => compareCodePoints(a.name, b.name));
  return { kind: "fields", fields };
}
function fieldFingerprint(fields) {
  const entries = [...fields].sort((a, b) => compareCodePoints(a.name, b.name)).map((f) => [f.name, f.type, f.codes === void 0 ? null : [...f.codes].sort(compareCodePoints)]);
  return createHash("sha256").update(JSON.stringify(entries)).digest("hex");
}
var FIELD_LIST_WINDOW_MS = 15 * 60 * 1e3;

// node_modules/@aavi/sources/dist/src/spec.js
var SpecError = class extends Error {
  field;
  constructor(field, condition) {
    super(`source spec rejected: ${field}: ${condition}`);
    this.name = "SpecError";
    this.field = field;
  }
};
var MAX_STRING = 2048;
var MAX_RAISE_ONLY = 20;
var CLASSES = SEVERITY_ORDER;
var IDENTIFIER = /^[A-Za-z][A-Za-z0-9_]*$/;
var REQUIRED_FIELDS = [
  "key",
  "name",
  "publisherPage",
  "dialect",
  "endpoint",
  "locality",
  "addressField",
  "addressPattern",
  "asOf",
  "order",
  "testBuilding",
  "fieldsHash"
];
var OPTIONAL_FIELDS = [
  "exclude",
  "wholeLine",
  "utilitySide",
  "homeSide",
  "cityField",
  "zipField",
  "timeoutMs",
  "groupTimeoutMs",
  "resource",
  "addressTable",
  "houseNumberField",
  "fractionField",
  "unitField"
];
var FIELDS_HASH = /^[0-9a-f]{64}$/;
var RESERVED_NAMES = ["n", "N"];
var GROUP_TIMEOUT_MIN_MS = 1e3;
var GROUP_TIMEOUT_MAX_MS = 12e4;
var SOCRATA_PATH = /^\/resource\/[a-z0-9]{4}-[a-z0-9]{4}\.json$/;
var CKAN_PATH = "/api/3/action/datastore_search_sql";
var UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
var TIMEOUT_MIN_MS = 1e3;
var TIMEOUT_MAX_MS = 3e4;
var KNOWN_FIELDS = [...REQUIRED_FIELDS, ...OPTIONAL_FIELDS];
var SIDE_SLOTS = ["utilitySide", "homeSide"];
function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function checkText(obj, field, label = field) {
  const value = obj[field];
  if (typeof value !== "string")
    throw new SpecError(label, "must be a string");
  if (value === "")
    throw new SpecError(label, "must not be empty");
  if (value.length > MAX_STRING)
    throw new SpecError(label, `must be at most ${MAX_STRING} characters`);
  return value;
}
function checkIdentifier(value, label) {
  if (typeof value !== "string")
    throw new SpecError(label, "must be a string");
  if (value.length < 1 || value.length > MAX_STRING) {
    throw new SpecError(label, `must be 1 to ${MAX_STRING} characters`);
  }
  if (!IDENTIFIER.test(value)) {
    throw new SpecError(label, "must be a plain field name (letters, digits, underscore)");
  }
  if (RESERVED_NAMES.includes(value))
    throw new SpecError(label, "must not be the reserved name n");
}
function checkSocrataEndpoint(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new SpecError("endpoint", "must be an absolute URL");
  }
  if (url.username !== "" || url.password !== "" || url.port !== "" || url.search !== "" || url.hash !== "") {
    throw new SpecError("endpoint", "must not carry credentials, a port, a query or a fragment");
  }
  if (!SOCRATA_PATH.test(url.pathname)) {
    throw new SpecError("endpoint", "must be a resource path of the form /resource/xxxx-xxxx.json");
  }
  if (value !== `${url.protocol}//${url.host}${url.pathname}`) {
    throw new SpecError("endpoint", "must be written in its plain form");
  }
}
function checkCkanEndpoint(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new SpecError("endpoint", "must be an absolute URL");
  }
  if (url.username !== "" || url.password !== "" || url.port !== "" || url.search !== "" || url.hash !== "") {
    throw new SpecError("endpoint", "must not carry credentials, a port, a query or a fragment");
  }
  if (url.pathname !== CKAN_PATH) {
    throw new SpecError("endpoint", `must be the path ${CKAN_PATH}`);
  }
  if (value !== `${url.protocol}//${url.host}${url.pathname}`) {
    throw new SpecError("endpoint", "must be written in its plain form");
  }
}
function checkUuid(value, label) {
  if (typeof value !== "string")
    throw new SpecError(label, "must be a string");
  if (!UUID.test(value))
    throw new SpecError(label, "must be a lower-case UUID");
}
function checkHttps(field, value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new SpecError(field, "must be an absolute URL");
  }
  if (url.protocol !== "https:")
    throw new SpecError(field, "must use the https scheme");
}
function checkOnlyKeys(obj, label, allowed) {
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key))
      throw new SpecError(`${label}.${key}`, "is not a known field");
  }
}
function checkPartShape(label, value) {
  if (!isPlainObject(value))
    throw new SpecError(label, "must be an object");
  checkOnlyKeys(value, label, ["field", "classMap"]);
  checkIdentifier(value.field, `${label}.field`);
  if (!isPlainObject(value.classMap))
    throw new SpecError(`${label}.classMap`, "must be an object");
}
function checkSideShape(label, value) {
  if (!isPlainObject(value))
    throw new SpecError(label, "must be an object");
  checkOnlyKeys(value, label, ["official", "raiseOnly"]);
  const hasOfficial = Object.hasOwn(value, "official");
  const hasRaise = Object.hasOwn(value, "raiseOnly");
  if (!hasOfficial && !hasRaise)
    throw new SpecError(label, "needs official, raiseOnly, or both");
  if (hasOfficial)
    checkPartShape(`${label}.official`, value.official);
  if (hasRaise) {
    const list = value.raiseOnly;
    if (!Array.isArray(list))
      throw new SpecError(`${label}.raiseOnly`, "must be a list");
    if (list.length < 1 || list.length > MAX_RAISE_ONLY) {
      throw new SpecError(`${label}.raiseOnly`, `must hold 1 to ${MAX_RAISE_ONLY} parts`);
    }
    list.forEach((part, i) => checkPartShape(`${label}.raiseOnly[${i}]`, part));
  }
}
function checkAsOf(value) {
  if (!isPlainObject(value))
    throw new SpecError("asOf", "must be an object");
  const kind = value.kind;
  if (kind === "none" || kind === "layer-edit") {
    checkOnlyKeys(value, "asOf", ["kind"]);
  } else if (kind === "row-field") {
    checkOnlyKeys(value, "asOf", ["kind", "field"]);
    checkIdentifier(value.field, "asOf.field");
  } else {
    throw new SpecError("asOf.kind", "must be none, row-field or layer-edit");
  }
}
var ORDER_MIN = 1;
var ORDER_MAX = 9999;
var BUILDING_FIELDS = ["number", "typedStreet", "word", "tail"];
var BUILDING_MAX = 64;
var BUILDING_TEXT = /^[\x20-\x7E]+$/;
var BUILDING_FORBIDDEN = /["\\<>{}]/;
var BUILDING_NUMBER = /^[0-9]{1,6}$/;
function checkOrder(value) {
  if (typeof value !== "number" || !Number.isInteger(value) || value < ORDER_MIN || value > ORDER_MAX) {
    throw new SpecError("order", `must be a whole number from ${ORDER_MIN} to ${ORDER_MAX}`);
  }
}
function checkTestBuilding(value) {
  if (!isPlainObject(value))
    throw new SpecError("testBuilding", "must be an object");
  checkOnlyKeys(value, "testBuilding", BUILDING_FIELDS);
  for (const field of BUILDING_FIELDS) {
    const label = `testBuilding.${field}`;
    if (!Object.hasOwn(value, field))
      throw new SpecError(label, "is required");
    const text = value[field];
    if (typeof text !== "string")
      throw new SpecError(label, "must be a string");
    if (text === "")
      throw new SpecError(label, "must not be empty");
    if (text.length > BUILDING_MAX)
      throw new SpecError(label, `must be at most ${BUILDING_MAX} characters`);
    if (!BUILDING_TEXT.test(text))
      throw new SpecError(label, "must be printable ASCII on one line");
    if (BUILDING_FORBIDDEN.test(text)) {
      throw new SpecError(label, "must not hold a double quote, backslash, angle bracket or brace");
    }
  }
  if (!BUILDING_NUMBER.test(value.number)) {
    throw new SpecError("testBuilding.number", "must be one to six digits");
  }
}
var STATE_FIPS = /^[0-9]{2}$/;
var PLACE_GEOID = /^[0-9]{7}$/;
var COUNTY_GEOID = /^[0-9]{5}$/;
function checkGeoidList(locality, name, shape, digits, stateFips) {
  const label = `locality.${name}`;
  const list = locality[name];
  if (!Array.isArray(list))
    throw new SpecError(label, "must be a list");
  if (list.length < 1)
    throw new SpecError(label, "must not be empty");
  list.forEach((code, i) => {
    const at = `${label}[${i}]`;
    if (typeof code !== "string" || !shape.test(code)) {
      throw new SpecError(at, `must be a code of exactly ${digits} digits`);
    }
    if (!code.startsWith(stateFips))
      throw new SpecError(at, "must start with locality.stateFips");
  });
}
function checkLocality(locality, spec) {
  if (!Object.hasOwn(locality, "stateFips"))
    throw new SpecError("locality.stateFips", "is required");
  const stateFips = locality.stateFips;
  if (typeof stateFips !== "string" || !STATE_FIPS.test(stateFips)) {
    throw new SpecError("locality.stateFips", "must be exactly 2 digits");
  }
  const hasPlaces = Object.hasOwn(locality, "placeGeoids");
  const hasCounties = Object.hasOwn(locality, "countyGeoids");
  if (hasPlaces)
    checkGeoidList(locality, "placeGeoids", PLACE_GEOID, 7, stateFips);
  if (hasCounties)
    checkGeoidList(locality, "countyGeoids", COUNTY_GEOID, 5, stateFips);
  if (hasPlaces && hasCounties) {
    throw new SpecError("locality", "must hold placeGeoids or countyGeoids, not both");
  }
  if (!hasPlaces && !Object.hasOwn(spec, "cityField") && !Object.hasOwn(spec, "zipField")) {
    throw new SpecError("locality.placeGeoids", "is required when the spec has neither cityField nor zipField");
  }
}
function checkDuplicateFields(spec) {
  const seen = /* @__PURE__ */ new Map();
  const note = (name, path) => {
    const first = seen.get(name);
    if (first !== void 0) {
      throw new SpecError(path, `repeats the field name ${name}, first used at ${first}`);
    }
    seen.set(name, path);
  };
  note(spec.addressField, "addressField");
  if (spec.exclude)
    note(spec.exclude.field, "exclude.field");
  if (spec.asOf.kind === "row-field")
    note(spec.asOf.field, "asOf.field");
  if (spec.cityField !== void 0)
    note(spec.cityField, "cityField");
  if (spec.zipField !== void 0)
    note(spec.zipField, "zipField");
  if (spec.houseNumberField !== void 0)
    note(spec.houseNumberField, "houseNumberField");
  if (spec.fractionField !== void 0)
    note(spec.fractionField, "fractionField");
  if (spec.unitField !== void 0)
    note(spec.unitField, "unitField");
  for (const declared of declaredParts(spec))
    note(declared.part.field, `${declared.path}.field`);
}
function assertValidSpec(spec) {
  if (!isPlainObject(spec))
    throw new SpecError("spec", "must be a JSON object");
  for (const field of REQUIRED_FIELDS) {
    if (!Object.hasOwn(spec, field))
      throw new SpecError(field, "is required");
  }
  for (const field of ["excludeField", "excludeValue"]) {
    if (Object.hasOwn(spec, field))
      throw new SpecError(field, "moved into exclude");
  }
  for (const field of Object.keys(spec)) {
    if (!KNOWN_FIELDS.includes(field))
      throw new SpecError(field, "is not a known field");
  }
  for (const field of ["key", "name", "publisherPage", "dialect", "endpoint", "addressField"]) {
    checkText(spec, field);
  }
  if (spec.dialect !== "arcgis" && spec.dialect !== "socrata" && spec.dialect !== "ckan") {
    throw new SpecError("dialect", "must be arcgis, socrata or ckan");
  }
  checkHttps("endpoint", spec.endpoint);
  if (spec.dialect === "socrata")
    checkSocrataEndpoint(spec.endpoint);
  if (spec.dialect === "ckan")
    checkCkanEndpoint(spec.endpoint);
  if (spec.dialect === "ckan") {
    if (!Object.hasOwn(spec, "resource"))
      throw new SpecError("resource", "is required for ckan");
    checkUuid(spec.resource, "resource");
    if (Object.hasOwn(spec, "addressTable")) {
      const table = spec.addressTable;
      if (!isPlainObject(table))
        throw new SpecError("addressTable", "must be an object");
      const keys = Object.keys(table);
      for (const name of ["resource", "key", "leadKey"]) {
        if (!keys.includes(name))
          throw new SpecError(`addressTable.${name}`, "is required");
      }
      checkOnlyKeys(table, "addressTable", ["resource", "key", "leadKey"]);
      checkUuid(table.resource, "addressTable.resource");
      checkIdentifier(table.key, "addressTable.key");
      checkIdentifier(table.leadKey, "addressTable.leadKey");
    }
  } else {
    if (Object.hasOwn(spec, "resource"))
      throw new SpecError("resource", "is only for ckan");
    if (Object.hasOwn(spec, "addressTable"))
      throw new SpecError("addressTable", "is only for ckan");
  }
  checkHttps("publisherPage", spec.publisherPage);
  checkIdentifier(spec.addressField, "addressField");
  const locality = spec.locality;
  if (!isPlainObject(locality))
    throw new SpecError("locality", "must be an object");
  checkOnlyKeys(locality, "locality", ["city", "state", "stateFips", "placeGeoids", "countyGeoids"]);
  if (Object.hasOwn(locality, "city") || !Object.hasOwn(spec, "zipField")) {
    checkText(locality, "city", "locality.city");
  }
  checkText(locality, "state", "locality.state");
  checkLocality(locality, spec);
  if (spec.addressPattern !== "prefix" && spec.addressPattern !== "spaced" && spec.addressPattern !== "split") {
    throw new SpecError("addressPattern", "must be prefix, spaced or split");
  }
  if (spec.addressPattern === "split") {
    if (!Object.hasOwn(spec, "houseNumberField")) {
      throw new SpecError("houseNumberField", "is required for the split pattern");
    }
    checkIdentifier(spec.houseNumberField, "houseNumberField");
  } else if (Object.hasOwn(spec, "houseNumberField")) {
    throw new SpecError("houseNumberField", "is only for the split pattern");
  }
  if (Object.hasOwn(spec, "exclude")) {
    const exclude = spec.exclude;
    if (!isPlainObject(exclude))
      throw new SpecError("exclude", "must be an object");
    checkOnlyKeys(exclude, "exclude", ["field", "value"]);
    checkIdentifier(exclude.field, "exclude.field");
    const value = exclude.value;
    if (typeof value !== "string")
      throw new SpecError("exclude.value", "must be a string");
    if (value.length < 1 || value.length > MAX_STRING) {
      throw new SpecError("exclude.value", `must be 1 to ${MAX_STRING} characters`);
    }
  }
  if (typeof spec.fieldsHash !== "string" || !FIELDS_HASH.test(spec.fieldsHash)) {
    throw new SpecError("fieldsHash", "must be 64 lowercase hex characters");
  }
  if (Object.hasOwn(spec, "fractionField"))
    checkIdentifier(spec.fractionField, "fractionField");
  if (Object.hasOwn(spec, "unitField"))
    checkIdentifier(spec.unitField, "unitField");
  if (Object.hasOwn(spec, "cityField"))
    checkIdentifier(spec.cityField, "cityField");
  if (Object.hasOwn(spec, "zipField"))
    checkIdentifier(spec.zipField, "zipField");
  if (Object.hasOwn(spec, "groupTimeoutMs")) {
    const group = spec.groupTimeoutMs;
    if (typeof group !== "number" || !Number.isInteger(group) || group < GROUP_TIMEOUT_MIN_MS || group > GROUP_TIMEOUT_MAX_MS) {
      throw new SpecError("groupTimeoutMs", `must be a whole number from ${GROUP_TIMEOUT_MIN_MS} to ${GROUP_TIMEOUT_MAX_MS}`);
    }
  }
  if (Object.hasOwn(spec, "timeoutMs")) {
    const timeout = spec.timeoutMs;
    if (typeof timeout !== "number" || !Number.isInteger(timeout) || timeout < TIMEOUT_MIN_MS || timeout > TIMEOUT_MAX_MS) {
      throw new SpecError("timeoutMs", `must be a whole number from ${TIMEOUT_MIN_MS} to ${TIMEOUT_MAX_MS}`);
    }
  }
  checkAsOf(spec.asOf);
  checkOrder(spec.order);
  checkTestBuilding(spec.testBuilding);
  if (Object.hasOwn(spec, "wholeLine"))
    checkPartShape("wholeLine", spec.wholeLine);
  for (const slot of SIDE_SLOTS) {
    if (Object.hasOwn(spec, slot))
      checkSideShape(slot, spec[slot]);
  }
  if (!Object.hasOwn(spec, "wholeLine")) {
    for (const slot of SIDE_SLOTS) {
      if (!Object.hasOwn(spec, slot))
        throw new SpecError(slot, "is required when there is no wholeLine");
      const side = spec[slot];
      if (!Object.hasOwn(side, "official")) {
        throw new SpecError(`${slot}.official`, "is required when there is no wholeLine");
      }
    }
  }
  const shaped = spec;
  for (const declared of declaredParts(shaped)) {
    for (const [key, mapped] of Object.entries(declared.part.classMap)) {
      if (typeof mapped !== "string" || !CLASSES.includes(mapped)) {
        throw new SpecError(`${declared.path}.classMap.${key}`, "must be one of the four classes");
      }
    }
  }
  checkDuplicateFields(shaped);
}

// node_modules/@aavi/sources/dist/package.json
var package_default = {
  name: "@aavi/sources",
  version: "0.11.1",
  type: "module",
  engines: {
    node: ">=22"
  },
  main: "dist/src/index.js",
  types: "dist/src/index.d.ts",
  exports: {
    ".": {
      types: "./dist/src/index.d.ts",
      default: "./dist/src/index.js"
    },
    "./buildings": {
      types: "./dist/scripts/buildings.d.ts",
      default: "./dist/scripts/buildings.js"
    }
  },
  files: [
    "dist",
    "sources",
    "!dist/scripts/record-fixtures.*"
  ],
  scripts: {
    gen: "node --dns-result-order=ipv4first scripts/gen-registry.ts",
    build: "npm run gen && tsc",
    test: "npm run gen && tsc --noEmit -p tsconfig.test.json && vitest --run",
    "agent-scope": "node --dns-result-order=ipv4first dist/scripts/agent-scope.js",
    accuracy: "node --dns-result-order=ipv4first dist/scripts/accuracy.js",
    census: "node --dns-result-order=ipv4first dist/scripts/census.js",
    crosscheck: "node --dns-result-order=ipv4first dist/scripts/crosscheck.js",
    fingerprint: "node --dns-result-order=ipv4first dist/scripts/fingerprint.js",
    gate: "node --dns-result-order=ipv4first dist/scripts/gate.js",
    lookup: "node --dns-result-order=ipv4first dist/scripts/lookup.js",
    prove: "node --dns-result-order=ipv4first dist/scripts/prove.js",
    "record-fixtures": "node --dns-result-order=ipv4first dist/scripts/record-fixtures.js",
    sample: "node --dns-result-order=ipv4first dist/scripts/sample.js"
  },
  devDependencies: {
    "@types/node": "26.6.6",
    esbuild: "0.28.2",
    "fast-check": "4.10.2",
    typescript: "7.0.2",
    vitest: "5.1.0"
  }
};

// node_modules/@aavi/sources/dist/src/version.js
function packageVersion() {
  const version = package_default.version;
  if (typeof version !== "string" || version.trim() === "") {
    throw new Error("the package version could not be read");
  }
  return version;
}

// node_modules/@aavi/sources/dist/src/census.js
var CensusError = class extends Error {
  kind;
  constructor(kind) {
    super(kind);
    this.name = "CensusError";
    this.kind = kind;
  }
};
function failFor(outcome) {
  if (outcome.kind === "truncated")
    throw new CensusError("too-many-groups");
  if (outcome.kind === "error")
    throw new CensusError("feed-error");
  throw new CensusError(outcome.reason === "bad-json" || outcome.reason === "bad-shape" ? "bad-json" : "transport-limit");
}
function checkCount(n) {
  if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 0)
    throw new CensusError("bad-count");
  return n;
}
function emptyCounts() {
  return Object.fromEntries(SEVERITY_ORDER.map((key) => [key, 0]));
}
function checkSums(counts, total) {
  if (!Number.isSafeInteger(total))
    throw new CensusError("bad-count");
  for (const key of SEVERITY_ORDER) {
    if (!Number.isSafeInteger(counts[key]))
      throw new CensusError("bad-count");
  }
}
async function census(spec, deps = {}) {
  let version;
  try {
    version = packageVersion();
  } catch {
    throw new CensusError("no-version");
  }
  try {
    assertValidSpec(spec);
  } catch {
    throw new CensusError("bad-spec");
  }
  const counts = emptyCounts();
  let total = 0;
  const merged = /* @__PURE__ */ new Map();
  let basis;
  const wholeLine = spec.wholeLine;
  if (wholeLine) {
    basis = "city class";
    const outcome = await queryGroupedCounts(spec, deps);
    if (outcome.kind !== "groups")
      failFor(outcome);
    for (const group of outcome.groups) {
      const { value, n } = group;
      if (value !== null && typeof value !== "string")
        throw new CensusError("bad-json");
      const count = checkCount(n);
      const key = value === null ? "" : value;
      merged.set(key, (merged.get(key) ?? 0) + count);
    }
    for (const [raw, n] of merged) {
      counts[classify(raw, wholeLine.classMap)] += n;
      total += n;
    }
  } else {
    basis = "combined sides";
    const fields = [...new Set(declaredParts(spec).map((d) => d.part.field))];
    const outcome = await queryPartGroups(spec, deps);
    if (outcome.kind !== "groups")
      failFor(outcome);
    for (const group of outcome.groups) {
      const raws = fields.map((f) => group.values[f]);
      for (const raw of raws) {
        if (raw !== null && typeof raw !== "string" && !(typeof raw === "number" && Number.isSafeInteger(raw) && !Object.is(raw, -0))) {
          throw new CensusError("bad-json");
        }
      }
      const count = checkCount(group.n);
      const key = JSON.stringify(raws);
      merged.set(key, (merged.get(key) ?? 0) + count);
      let overall;
      try {
        overall = classifyRecord(group.values, spec).overall;
      } catch {
        throw new CensusError("bad-spec");
      }
      counts[overall] += count;
      total += count;
    }
  }
  checkSums(counts, total);
  const now = deps.now ?? (() => /* @__PURE__ */ new Date());
  return {
    source: spec.key,
    takenAt: now().toISOString(),
    version,
    basis,
    total,
    counts,
    rawCounts: Object.fromEntries(merged)
  };
}

// node_modules/@aavi/sources/dist/sources/detroit.json
var detroit_default = {
  key: "detroit",
  order: 1,
  fieldsHash: "bd4c416b682f60b50a8658957b1a47667d40f919a19f77480912717650dad5ad",
  testBuilding: {
    number: "2",
    typedStreet: "Woodward Ave",
    word: "WOODWARD",
    tail: "Detroit, MI 48226"
  },
  name: "Detroit Water and Sewerage Department",
  publisherPage: "https://detroitmi.gov/LSLR",
  dialect: "arcgis",
  endpoint: "https://utility.arcgis.com/usrsvcs/servers/785ae3fe403c46e48434c9f3108f9c10/rest/services/Service_Lines_Public/FeatureServer/0",
  locality: {
    city: "Detroit",
    state: "MI",
    stateFips: "26",
    placeGeoids: ["2622000"]
  },
  addressField: "PROPERTYADDRESS",
  addressPattern: "prefix",
  exclude: {
    field: "SERVICETYPE",
    value: "Fire Line"
  },
  asOf: {
    kind: "none"
  },
  wholeLine: {
    field: "FEDERALCLASSIFICATION",
    classMap: {
      Lead: "lead",
      Galvanized: "galvanized-requiring-replacement",
      "Lead Status Unknown": "unknown",
      "Non-Lead": "non-lead"
    }
  },
  utilitySide: {
    raiseOnly: [
      {
        field: "PUBLICMATERIAL",
        classMap: {
          PB: "lead",
          GI: "galvanized-requiring-replacement",
          COP: "non-lead",
          Copper: "non-lead",
          CI: "non-lead",
          DI: "non-lead",
          PVC: "non-lead",
          PE: "non-lead",
          HDPE: "non-lead",
          AC: "non-lead",
          BS: "non-lead",
          UNK: "unknown",
          STL: "unknown",
          EP: "unknown",
          PU: "unknown",
          CP: "non-lead",
          SC: "non-lead"
        }
      }
    ]
  },
  homeSide: {
    raiseOnly: [
      {
        field: "PRIVATEMATERIAL",
        classMap: {
          PB: "lead",
          GI: "galvanized-requiring-replacement",
          COP: "non-lead",
          Copper: "non-lead",
          CI: "non-lead",
          DI: "non-lead",
          PVC: "non-lead",
          PE: "non-lead",
          HDPE: "non-lead",
          AC: "non-lead",
          BS: "non-lead",
          UNK: "unknown",
          STL: "unknown",
          EP: "unknown",
          PU: "unknown",
          CP: "non-lead",
          SC: "non-lead"
        }
      }
    ]
  }
};

// node_modules/@aavi/sources/dist/sources/denver.json
var denver_default = {
  key: "denver",
  order: 2,
  fieldsHash: "d51d181ce32c7a2e462796ae01ed561ce1ff633333ca87ea6cdd514a5d8fe60f",
  testBuilding: {
    number: "10",
    typedStreet: "W 14th Ave Pkwy",
    word: "14TH",
    tail: "Denver, CO 80204"
  },
  name: "Denver Water",
  publisherPage: "https://www.denverwater.org/your-water/water-quality/lead/lead-service-lines/investigative-process",
  dialect: "arcgis",
  endpoint: "https://services.arcgis.com/czCXlxn6hYtK4vdg/arcgis/rest/services/LRP_Inventory_LCRR_DEMO/FeatureServer/0",
  locality: { city: "Denver", state: "CO", stateFips: "08", placeGeoids: ["0820000"] },
  addressField: "prem_full_addr",
  addressPattern: "prefix",
  cityField: "PREM_CITY",
  timeoutMs: 3e4,
  asOf: { kind: "row-field", field: "Published_Date" },
  wholeLine: { field: "lsli_final_lead_cat", classMap: { "No lead service line. Not included in Lead Reduction Program.": "non-lead", "Confirmed lead service line; included in the Lead Reduction Program.": "lead", "Unknown; likely to have lead service line. Included in the Lead Reduction Program.": "unknown", "Unknown; unlikely to have lead service line. Not included in the Lead Reduction Program.": "unknown" } }
};

// node_modules/@aavi/sources/dist/sources/philadelphia.json
var philadelphia_default = {
  key: "philadelphia",
  order: 3,
  fieldsHash: "1f58e5ede6a214da634ab41f8c811d977b21b5cc698a923e6778b3e50f096be2",
  testBuilding: {
    number: "1400",
    typedStreet: "John F Kennedy Blvd",
    word: "JOHN",
    tail: "Philadelphia, PA 19107"
  },
  name: "Philadelphia Water Department",
  publisherPage: "https://water.phila.gov/service-line/",
  dialect: "arcgis",
  endpoint: "https://services2.arcgis.com/POWz8dBwmjnei8fu/arcgis/rest/services/vwPublicFacingInventory/FeatureServer/0",
  locality: { city: "Philadelphia", state: "PA", stateFips: "42", placeGeoids: ["4260000"] },
  addressField: "FullAddr",
  addressPattern: "prefix",
  cityField: "City",
  timeoutMs: 3e4,
  asOf: { kind: "layer-edit" },
  wholeLine: { field: "SLClass", classMap: { Lead: "lead", Galvanized: "galvanized-requiring-replacement", Unknown: "unknown", "Non-Lead": "non-lead" } },
  utilitySide: { raiseOnly: [{ field: "MainToCurb_Material", classMap: { Lead: "lead", Galvanized: "galvanized-requiring-replacement", "Non-Lead": "non-lead", "No Record": "unknown" } }] },
  homeSide: { raiseOnly: [{ field: "CurbToMeter_Material", classMap: { Lead: "lead", Galvanized: "galvanized-requiring-replacement", "Non-Lead": "non-lead", "No Record": "unknown" } }] }
};

// node_modules/@aavi/sources/dist/sources/dallas.json
var dallas_default = {
  key: "dallas",
  order: 4,
  fieldsHash: "72bd3728feb66533da4f299683596ce690fa685e06e620a0c176dc5b26acf862",
  testBuilding: {
    number: "1500",
    typedStreet: "Marilla St",
    word: "MARILLA",
    tail: "Dallas, TX 75201"
  },
  name: "Dallas Water Utilities",
  publisherPage: "https://dallascityhall.com/departments/waterutilities/Pages/Lead-and-Copper-.aspx",
  dialect: "arcgis",
  endpoint: "https://services2.arcgis.com/rwnOSbfKSwyTBcwN/arcgis/rest/services/ServiceLine_viewing_270d198a2a4f44cdbc63b617e6c52ff2/FeatureServer/0",
  locality: { city: "Dallas", state: "TX", stateFips: "48", placeGeoids: ["4819000"] },
  addressField: "address",
  addressPattern: "prefix",
  timeoutMs: 3e4,
  asOf: { kind: "layer-edit" },
  wholeLine: { field: "bothsidesstatus", classMap: { Unknown: "unknown", Lead: "lead", "Non-Lead": "non-lead", "Galvanized Requiring Replacement": "galvanized-requiring-replacement" } },
  utilitySide: { official: { field: "utilstatus", classMap: { "0": "unknown", "1": "lead", "2": "non-lead", "3": "galvanized-requiring-replacement" } }, raiseOnly: [{ field: "utilmaterial", classMap: { "Non-Lead - Copper": "non-lead", "Non-Lead - Plastic": "non-lead", "Non-Lead - Other": "non-lead", Ductile: "non-lead", Galvanized: "galvanized-requiring-replacement", Lead: "lead", "Lead-lined galvanized": "lead", "Unknown - Material Unknown": "unknown", "Unknown - Likely Lead": "unknown", "Unknown - Unlikely Lead": "unknown" } }] },
  homeSide: { official: { field: "custstatus", classMap: { "0": "unknown", "1": "lead", "2": "non-lead", "3": "galvanized-requiring-replacement" } }, raiseOnly: [{ field: "custmaterial", classMap: { "Non-Lead - Copper": "non-lead", "Non-Lead - Plastic": "non-lead", "Non-Lead - Other": "non-lead", Ductile: "non-lead", Galvanized: "galvanized-requiring-replacement", Lead: "lead", "Lead-lined galvanized": "lead", "Unknown - Material Unknown": "unknown", "Unknown - Likely Lead": "unknown", "Unknown - Unlikely Lead": "unknown" } }] }
};

// node_modules/@aavi/sources/dist/sources/stlouis.json
var stlouis_default = {
  key: "stlouis",
  order: 5,
  fieldsHash: "e61f65e5ea346f833c022434fce6a274db369617cd86d11eaa45d560d534b878",
  testBuilding: {
    number: "1200",
    typedStreet: "Market St",
    word: "MARKET",
    tail: "St. Louis, MO 63103"
  },
  name: "St. Louis Water Division",
  publisherPage: "https://www.arcgis.com/home/item.html?id=80c69343cc2d418fb1796a342a863aac",
  dialect: "arcgis",
  endpoint: "https://services6.arcgis.com/HZXbCkpCSqbGd0vK/arcgis/rest/services/STLWD_LSLI__Read_Only_View/FeatureServer/0",
  locality: { city: "St. Louis", state: "MO", stateFips: "29", placeGeoids: ["2965000"] },
  addressField: "address",
  addressPattern: "spaced",
  timeoutMs: 3e4,
  asOf: { kind: "layer-edit" },
  utilitySide: { official: { field: "utilstatus", classMap: { "0": "unknown", "1": "lead", "2": "non-lead", "3": "galvanized-requiring-replacement" } }, raiseOnly: [{ field: "utilmaterial", classMap: { "0": "unknown", "81": "non-lead", "83": "non-lead", "84": "non-lead", "88": "non-lead", "89": "galvanized-requiring-replacement", "93": "non-lead", "94": "non-lead", "109": "lead", "110": "non-lead" } }] },
  homeSide: { official: { field: "custstatus", classMap: { "0": "unknown", "1": "lead", "2": "non-lead", "3": "galvanized-requiring-replacement" } }, raiseOnly: [{ field: "custmaterial", classMap: { "0": "unknown", "81": "non-lead", "83": "non-lead", "84": "non-lead", "88": "non-lead", "89": "galvanized-requiring-replacement", "93": "non-lead", "94": "non-lead", "109": "lead", "110": "non-lead" } }] }
};

// node_modules/@aavi/sources/dist/sources/dc.json
var dc_default = {
  key: "dc",
  order: 6,
  fieldsHash: "3fc64ebc4e15ffaac4dc215d9bb84a321d82a13dc16a4ca8659b40636b2bf3fe",
  testBuilding: {
    number: "2000",
    typedStreet: "14th St NW",
    word: "14TH",
    tail: "Washington, DC 20009"
  },
  name: "DC Water",
  publisherPage: "https://www.dcwater.com/resources/lead/do-you-have-lead-pipes/let-us-help-you-find-out",
  dialect: "arcgis",
  endpoint: "https://geo.dcwater.com/arcgis/rest/services/Public/WaterServiceInfo/MapServer/0",
  locality: { city: "Washington", state: "DC", stateFips: "11", placeGeoids: ["1150000"] },
  addressField: "PremiseAddress",
  addressPattern: "prefix",
  timeoutMs: 3e4,
  asOf: { kind: "none" },
  utilitySide: { official: { field: "PublicServiceMaterial", classMap: { COPPER: "non-lead", "NON-LEAD": "non-lead", BRASS: "non-lead", "BRASS AND COPPER": "non-lead", BRASS_CU: "non-lead", DUCTILE: "non-lead", "DUCTILE IRON": "non-lead", CASTIRON: "non-lead", "CAST IRON": "non-lead", "PLASTIC OR PVC TYPE": "non-lead", PLAST_CU: "non-lead", "GALVANIZED IRON": "galvanized-requiring-replacement", "GALVANIZED IRON AND COPPER": "galvanized-requiring-replacement", "GALVANIZED IRON AND BRASS": "galvanized-requiring-replacement", LEAD: "lead", "LEAD AND COPPER": "lead", "LEAD AND BRASS": "lead", LEAD_BRASS: "lead", LEAD_CU: "lead", LEAD_GALV: "lead", "IRON WITH LEAD": "lead", "IRON AND LEAD": "lead", "GALVANIZED IRON WITH LEAD": "lead", "NO INFORMATION": "unknown", "IRON AND COPPER": "unknown", "BRASS AND IRON": "unknown", "IRON AND BRASS": "unknown" } } },
  homeSide: { official: { field: "PrivateServiceMaterial", classMap: { COPPER: "non-lead", "NON-LEAD": "non-lead", BRASS: "non-lead", "BRASS AND COPPER": "non-lead", BRASS_CU: "non-lead", DUCTILE: "non-lead", "DUCTILE IRON": "non-lead", CASTIRON: "non-lead", "CAST IRON": "non-lead", "PLASTIC OR PVC TYPE": "non-lead", PLAST_CU: "non-lead", "GALVANIZED IRON": "galvanized-requiring-replacement", "GALVANIZED IRON AND COPPER": "galvanized-requiring-replacement", "GALVANIZED IRON AND BRASS": "galvanized-requiring-replacement", LEAD: "lead", "LEAD AND COPPER": "lead", "LEAD AND BRASS": "lead", LEAD_BRASS: "lead", LEAD_CU: "lead", LEAD_GALV: "lead", "IRON WITH LEAD": "lead", "IRON AND LEAD": "lead", "GALVANIZED IRON WITH LEAD": "lead", "NO INFORMATION": "unknown", "IRON AND COPPER": "unknown", "BRASS AND IRON": "unknown", "IRON AND BRASS": "unknown" } }, raiseOnly: [{ field: "POEServiceMaterialType", classMap: { Copper: "non-lead", Brass: "non-lead", Plastic: "non-lead", Galvanized: "galvanized-requiring-replacement", Lead: "lead" } }] }
};

// node_modules/@aavi/sources/dist/sources/akron.json
var akron_default = {
  key: "akron",
  order: 7,
  fieldsHash: "8642b7eb3b27b7d6e5d1182f87accbf64c5ee3570f2977e004208d45ef496452",
  testBuilding: {
    number: "166",
    typedStreet: "S High St",
    word: "HIGH",
    tail: "Akron, OH 44308"
  },
  name: "City of Akron",
  publisherPage: "https://www.arcgis.com/home/item.html?id=1a24f272cd504e13a9943f1a8bd98493",
  dialect: "arcgis",
  endpoint: "https://services1.arcgis.com/8roChjXOF0iBhNoB/arcgis/rest/services/City_of_Akron_2024_Ohio_EPA_Service_Line_Inventory/FeatureServer/0",
  locality: { city: "Akron", state: "OH", stateFips: "39", placeGeoids: ["3901000"] },
  addressField: "Address",
  addressPattern: "prefix",
  cityField: "City",
  timeoutMs: 3e4,
  asOf: { kind: "layer-edit" },
  utilitySide: { official: { field: "Material_S", classMap: { PB: "lead", PBG: "lead", GAL: "galvanized-requiring-replacement", OT: "non-lead", CU: "non-lead", PL: "non-lead", LPB: "unknown", UPB: "unknown", MU: "unknown" } } },
  homeSide: { official: { field: "Material_HL", classMap: { PB: "lead", PBG: "lead", GAL: "galvanized-requiring-replacement", OT: "non-lead", CU: "non-lead", PL: "non-lead", LPB: "unknown", UPB: "unknown", MU: "unknown" } } }
};

// node_modules/@aavi/sources/dist/sources/nys.json
var nys_default = {
  key: "nys",
  order: 8,
  fieldsHash: "49bf677d5adf127d12ad21ce6c132f875e584279404d703c7f249a4be7b9d6f6",
  testBuilding: {
    number: "65",
    typedStreet: "Niagara Sq",
    word: "NIAGARA",
    tail: "Buffalo, NY 14202"
  },
  name: "New York State Department of Health",
  publisherPage: "https://health.data.ny.gov/Health/New-York-State-Lead-Service-Line-Inventory/j63k-4n92",
  dialect: "socrata",
  endpoint: "https://health.data.ny.gov/resource/j63k-4n92.json",
  locality: {
    state: "NY",
    stateFips: "36"
  },
  addressField: "street_address",
  addressPattern: "prefix",
  zipField: "zip_code",
  timeoutMs: 3e4,
  groupTimeoutMs: 12e4,
  asOf: {
    kind: "layer-edit"
  },
  wholeLine: {
    field: "sl_category",
    classMap: {
      "Non-Lead": "non-lead",
      "Non-lead": "non-lead",
      "non-Lead": "non-lead",
      "non lead": "non-lead",
      "Non lead": "non-lead",
      "non-lead": "non-lead",
      "Non -Lead": "non-lead",
      copper: "non-lead",
      Copper: "non-lead",
      plastic: "non-lead",
      Lead: "lead",
      lead: "lead",
      leads: "lead",
      GSLRR: "galvanized-requiring-replacement",
      Unknown: "unknown",
      "Unknown - Lead Status Unknown": "unknown",
      unknown: "unknown",
      "UNKNOWN-SL": "unknown",
      "unknown SL": "unknown",
      "un?known": "unknown"
    }
  },
  utilitySide: {
    raiseOnly: [
      {
        field: "current_public_side_sl",
        classMap: {
          "84": "unknown",
          Copper: "non-lead",
          "Known Other": "non-lead",
          Unknown: "unknown",
          "Lead including lead-lined galvanized": "lead",
          Plastic: "non-lead",
          "Unknown but unlikely lead": "unknown",
          "Unknown but could be lead": "unknown",
          Galvanized: "galvanized-requiring-replacement",
          copper: "non-lead",
          Lead: "lead",
          COPPER: "non-lead",
          unknown: "unknown",
          "Unknown but unlikely Lead": "unknown",
          "Non Lead": "non-lead",
          plastic: "non-lead",
          "Non-lead": "non-lead",
          "Galvanized Iron": "galvanized-requiring-replacement",
          "Non-Lead - Plastic": "non-lead",
          "unknown unlikely lead": "unknown",
          "K- Copper": "non-lead",
          "Non-Lead - Other": "non-lead",
          "Known other": "non-lead",
          PLASTIC: "non-lead",
          "Lead including lead-lined": "lead",
          "Non-Lead - Copper": "non-lead",
          "Non-Lead": "non-lead",
          Pex: "non-lead",
          "Cast Iron": "non-lead",
          Coppper: "non-lead",
          "Ductile Iron": "non-lead",
          "known other": "non-lead",
          "Lead Lined Galvanized Pipes": "lead",
          galvanized: "galvanized-requiring-replacement",
          Other: "unknown",
          Cooper: "non-lead",
          "Unknown but likely lead": "unknown",
          "Cast Iron/Ductile Iron": "non-lead",
          "Pe (Dr-9)": "non-lead",
          brass: "non-lead",
          '1" HDPE': "non-lead",
          UNKNOWN: "unknown",
          lead: "lead",
          "Cast/Ductile": "non-lead",
          "No Water Service": "unknown",
          "Unknown - Unlikely Lead": "unknown",
          HDPE: "non-lead",
          Dip: "non-lead",
          DIP: "non-lead",
          Galvinized: "galvanized-requiring-replacement",
          "Unlikely lead": "unknown",
          "Unknow but unlikely lead": "unknown",
          "Non lead": "non-lead",
          "KNOWN OTHER": "non-lead",
          Pe: "unknown",
          "CAN BE DELETED": "unknown",
          iron: "unknown",
          "Galvanized and PVC": "galvanized-requiring-replacement",
          "no service": "unknown",
          "Unknown - Likely Lead": "unknown",
          Ductile: "unknown",
          "non lead": "non-lead",
          CU: "unknown",
          "Unknown - Material Unknown": "unknown",
          No: "unknown",
          '2" plastic': "unknown",
          "Plastic, Copper": "unknown",
          "Galvanized Metal": "galvanized-requiring-replacement",
          "1/2\u201D copper": "unknown",
          "Vacant Water Shut Off": "unknown",
          cooper: "non-lead",
          UPL: "unknown",
          "SERVICE DISCONNECTED": "unknown",
          ductile: "unknown",
          "Unknown but Could be Lead": "unknown",
          "Vacant Lot": "unknown",
          Iron: "unknown",
          pex: "non-lead",
          NULL: "unknown",
          "unknown but unlikely lead": "unknown",
          "C.I.P": "unknown",
          'Plastic 2 "': "unknown",
          "1/2\u201D plastic": "unknown",
          "Poly CTS": "unknown",
          Unkown: "unknown",
          dip: "non-lead",
          COpper: "non-lead",
          '4" plastic': "unknown",
          DI: "unknown",
          "Unknown But Unlikely Lead": "unknown",
          Brass: "non-lead",
          "no serv.": "unknown",
          KnownOther: "unknown",
          '2" HDPE': "unknown",
          PEX: "non-lead",
          "plastic and Galvanized": "galvanized-requiring-replacement",
          "Duck Tile": "unknown",
          UNKNOWM: "unknown",
          "Other Known": "unknown",
          PVC: "unknown",
          "Cast iron": "non-lead",
          DEMOLISHED: "unknown",
          tubeloy: "unknown",
          UUL: "unknown",
          "1/2\u201Dcopper": "unknown",
          '1" plastic': "unknown",
          "SERVICE IN ACTIVE": "unknown",
          "n.s.": "unknown",
          "empty lot": "unknown",
          "Unknown - likely lead": "unknown",
          "Ductile iron": "non-lead",
          "Iron Calvanized & Copper": "galvanized-requiring-replacement",
          "KNOW OTHER": "unknown",
          "D.I": "unknown",
          "None (Cold Storage)": "unknown",
          "Copper & HDPE": "unknown",
          CIP: "unknown",
          cast: "unknown",
          "SERVICE INACTIVE": "unknown",
          steel: "unknown",
          "unknown but likely lead": "unknown",
          Pvc: "unknown",
          'plastic 1"': "unknown",
          removed: "unknown",
          SERVICE: "unknown",
          "Dustile Iron": "unknown",
          PLastic: "non-lead",
          Galvainzed: "galvanized-requiring-replacement",
          Steel: "unknown",
          "Asbestos Cement": "unknown",
          Tubeloy: "unknown",
          Plastc: "unknown",
          "Other known": "unknown",
          "n.s": "unknown",
          "Not Hooked": "unknown",
          "'Copper": "unknown",
          "NON-LEAD": "non-lead",
          "COPPER/PLASTIC": "unknown",
          "Extra record - can be deleted": "unknown",
          "NEEDS TO BE DELETED - SHERIDAN AVE": "unknown",
          "Unknown but likely Lead including lead-lined galvanized": "unknown",
          "N/A": "unknown",
          "1/2\u201Dplastic": "unknown",
          "1/2\u201D galvanized": "galvanized-requiring-replacement",
          "Unknown but Unlikely Lead": "unknown",
          "Lead to Copper": "lead",
          "GALV.": "galvanized-requiring-replacement",
          "Lead-lined galvanized": "lead",
          "Lead including-lead lined galvanized": "lead",
          "UNKNOWN - NEEDS TO BE DELETED": "unknown",
          "1/2\u201D\u201D copper": "unknown",
          "Known - Other": "unknown",
          "1 1/4\u201D plastic": "unknown",
          Ductail: "unknown",
          "Unlilkely lead": "unknown",
          "K Copper": "unknown",
          Galvenized: "galvanized-requiring-replacement",
          Poly: "unknown",
          PLASTOC: "unknown",
          "private well": "unknown"
        }
      }
    ]
  },
  homeSide: {
    raiseOnly: [
      {
        field: "customer_sl_material",
        classMap: {
          "0": "unknown",
          "1997": "unknown",
          "Known Other": "non-lead",
          Copper: "non-lead",
          Unknown: "unknown",
          "Lead including lead-lined galvanized": "lead",
          "Unknown but unlikely lead": "unknown",
          Plastic: "non-lead",
          Galvanized: "galvanized-requiring-replacement",
          "Unknown but could be lead": "unknown",
          COPPER: "non-lead",
          copper: "non-lead",
          Lead: "lead",
          unknown: "unknown",
          "Non Lead": "non-lead",
          "Galvanized Iron": "galvanized-requiring-replacement",
          plastic: "non-lead",
          "Known other": "non-lead",
          "Unknown but unlikely Lead": "unknown",
          PLASTIC: "non-lead",
          Other: "unknown",
          "Non-lead": "non-lead",
          Polyethlene: "non-lead",
          galvanized: "galvanized-requiring-replacement",
          "Unknown - Unlikely Lead": "unknown",
          "Lead including lead-lined": "lead",
          "known other": "non-lead",
          iron: "unknown",
          "unknown but unlikely lead": "unknown",
          "Non-Lead - Copper": "non-lead",
          LEAD: "lead",
          "Non-Lead - Plastic": "non-lead",
          "Cast Iron": "non-lead",
          "Ductile Iron": "non-lead",
          lead: "lead",
          HDPE: "non-lead",
          Galvinized: "galvanized-requiring-replacement",
          UNKNOWN: "unknown",
          PEX: "non-lead",
          "Cast Iron/Ductile Iron": "non-lead",
          Pex: "non-lead",
          Iron: "unknown",
          "K- Copper": "non-lead",
          dip: "non-lead",
          Galvenized: "galvanized-requiring-replacement",
          "Galvanized Steel": "galvanized-requiring-replacement",
          '3/4" Copper': "unknown",
          "1'' HDPE": "unknown",
          "Cast/Ductile": "non-lead",
          "Un/Unlikely": "unknown",
          "Unknown - Can't Verify": "unknown",
          OTHER: "unknown",
          "no service": "unknown",
          "KNOWN OTHER": "non-lead",
          IRON: "unknown",
          PVC: "unknown",
          "Lead including lead-lined Galvanized": "lead",
          "Non lead": "non-lead",
          "Copper to plastic": "unknown",
          GALVANIZED: "galvanized-requiring-replacement",
          "U/Unlikely": "unknown",
          "Galvanized and PVC": "galvanized-requiring-replacement",
          Ductile: "unknown",
          Brass: "non-lead",
          "Non-Lead - Other": "non-lead",
          "Unknown - Likely Lead": "unknown",
          '3/4" Galvanized': "galvanized-requiring-replacement",
          poly: "unknown",
          "No Water Service": "unknown",
          "Unknown but likely lead": "unknown",
          "non lead": "non-lead",
          pvc: "unknown",
          '3/4" Plastic': "unknown",
          '1" HDPE': "non-lead",
          "Non Existant": "unknown",
          "Plastic/Copper": "unknown",
          Unkown: "unknown",
          "Future Hook Up": "unknown",
          'Upto 1"': "unknown",
          "Unknown but Unlikely Lead": "unknown",
          brass: "non-lead",
          DIP: "non-lead",
          "Plastic w/Hose Clamp": "unknown",
          "Empty Lot": "unknown",
          UUL: "unknown",
          '1/2" Copper': "unknown",
          "cast iron": "non-lead",
          '1" Copper': "unknown",
          "SERVICE DISCONNECTED": "unknown",
          "Galvanized Metal": "galvanized-requiring-replacement",
          Pe: "unknown",
          "Copper/Plastic": "unknown",
          pex: "non-lead",
          Coppper: "non-lead",
          none: "unknown",
          "COPPER/PLASTIC": "unknown",
          KnownOther: "unknown",
          "Unknown But Could Be Lead": "unknown",
          "2' plastic x 2 lines": "unknown",
          "Unknown - Material Unknown": "unknown",
          BRASS: "non-lead",
          "Unknown but Could be Lead including lead-lined galvanized": "unknown",
          "Unk/Unlikely": "unknown",
          '4" plastic': "unknown",
          steel: "unknown",
          "non-lead": "non-lead",
          "C.I.P": "unknown",
          '2" HDPE': "unknown",
          "n.s.": "unknown",
          "Plastic / PEX": "unknown",
          "Copper to Meter Pit Plastic to House": "unknown",
          Uknown: "unknown",
          "Other Known": "unknown",
          cOPPER: "non-lead",
          Poly: "unknown",
          Hdpe: "non-lead",
          '2" Copper': "unknown",
          "Copper to MP, Plastic to House": "unknown",
          NA: "unknown",
          '2" plastic single line': "unknown",
          "Non-Lead": "non-lead",
          "Duck Tile": "unknown",
          "No Service Line": "unknown",
          Dip: "non-lead",
          '1" Plastic': "unknown",
          UPL: "unknown",
          '2" Plastic': "unknown",
          "Plastic to Galvanized": "galvanized-requiring-replacement",
          "UNKNOWN BUT COULD BE LEAD": "unknown",
          "Plastic/Pvc": "unknown",
          "Copper, plastic": "unknown",
          '4" Ductile': "unknown",
          "Other known": "unknown",
          '2"plastic 3 lines': "unknown",
          "Part of a Manifold connection - service info in another record. See Notes.": "unknown",
          Galavnized: "galvanized-requiring-replacement",
          "SERVICE IN ACTIVE": "unknown",
          "UNKNOWN BUT UNLIKELY LEAD": "unknown",
          "Copper Or Pe": "unknown",
          "Lead inc. Lead Lined Galvinized": "lead",
          '1.5" HDPE': "unknown",
          "Lead including Lead-lined Galvanized": "lead",
          COOPER: "non-lead",
          '1/2" Plastic': "unknown",
          "Galvinized Steel": "galvanized-requiring-replacement",
          "SERVICE INACTIVE": "unknown",
          galvinized: "galvanized-requiring-replacement",
          '3/4" Galvinized': "galvanized-requiring-replacement",
          galvenized: "galvanized-requiring-replacement",
          '1/2" Galvanized': "galvanized-requiring-replacement",
          "known Other": "non-lead",
          Steel: "unknown",
          "Copper/Lead": "lead",
          Galavanized: "galvanized-requiring-replacement",
          "3/4' Copper": "unknown",
          "Ductile then Copper": "unknown",
          "Lead-lined galvanized": "lead",
          No: "unknown",
          "No Access": "unknown",
          None: "unknown",
          '8" Ductile': "unknown",
          '6" Ductile': "unknown",
          "cast iron in vault": "unknown",
          "Vacant Lot No Service Line": "unknown",
          "no serv.": "unknown",
          'Vacant Lot   1/2" Copper': "unknown",
          "No Service Line House Torn Down": "unknown",
          "No Service Line Parking Lot": "unknown",
          "No Service Line Vacant Lot": "unknown",
          "Now Trinity Church Parking Lot": "unknown",
          Plasitc: "unknown",
          COpper: "non-lead",
          CoppeR: "non-lead",
          GSLRR: "galvanized-requiring-replacement",
          "Know Other": "unknown",
          '1" plastic single line': "unknown",
          "Black Iron": "unknown",
          "Black Plastic": "unknown",
          "Black Plastic\\Pex": "unknown",
          "Black Plastic\\Poly Pipe": "unknown",
          "Black Poly Pipe": "unknown",
          "Brass - BRS": "unknown",
          C: "unknown",
          cast: "unknown",
          Cooper: "non-lead",
          "'Copper": "unknown",
          "Copper & Brass": "unknown",
          "copper/brass in vault": "unknown",
          "Copper/Galv": "galvanized-requiring-replacement",
          "Copper & Galvanized": "galvanized-requiring-replacement",
          "Copper/Galvanized": "galvanized-requiring-replacement",
          "Copper/Pex": "unknown",
          "Copper, PEX": "unknown",
          "copper/plastic": "unknown",
          "Copper/plastic": "unknown",
          "Copper & Plastic": "unknown",
          "Copper, Plastic": "unknown",
          "Copper, PVC": "unknown",
          CoppPlasticr: "unknown",
          Copprt: "unknown",
          CPVC: "unknown",
          "Customer SL Material \u24D8": "unknown",
          Ductail: "unknown",
          ductile: "unknown",
          "ductile iron": "non-lead",
          eliminated: "unknown",
          Galv: "galvanized-requiring-replacement",
          "Galvanized\\Copper": "galvanized-requiring-replacement",
          "Galvanized/Lead?": "lead",
          Galvanzied: "galvanized-requiring-replacement",
          "Iron to Copper": "unknown",
          "lead including lead-lined galvanized": "lead",
          "N/A": "unknown",
          "NON-LEAD": "non-lead",
          "Not Hooked": "unknown",
          "Not installed": "unknown",
          null: "unknown",
          other: "unknown",
          "other known": "unknown",
          PB: "lead",
          "Pex Line": "unknown",
          "Pex Pipe": "unknown",
          "PEX to GIP": "galvanized-requiring-replacement",
          plactic: "unknown",
          Plastc: "unknown",
          "Plastic/Galv": "galvanized-requiring-replacement",
          "Plastic PVC": "unknown",
          "PL/Copper": "unknown",
          PLEX: "unknown",
          Polyethylene: "non-lead",
          Pvc: "unknown",
          "PVC, Cast iron": "unknown",
          "PVC-Copper": "unknown",
          "PVC Flex": "unknown",
          SERVICE: "unknown",
          "so service": "unknown",
          "Statistical Analysis/Predictive Model": "unknown",
          "Stub line record - cut off at main or otherwise Abandoned.": "unknown",
          Terminated: "unknown",
          tubeloy: "unknown",
          Unk: "unknown",
          "Unknown But Unlikely Lead": "unknown",
          "Unkn/Unlikey": "unknown"
        }
      }
    ]
  }
};

// node_modules/@aavi/sources/dist/sources/pittsburgh.json
var pittsburgh_default = {
  key: "pittsburgh",
  order: 9,
  fieldsHash: "4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945",
  testBuilding: {
    number: "414",
    typedStreet: "Grant St",
    word: "GRANT",
    tail: "Pittsburgh, PA 15219"
  },
  name: "Western Pennsylvania Regional Data Center, Parcel-level Lead Hazard Data",
  publisherPage: "https://data.wprdc.org/dataset/lead-risk",
  dialect: "ckan",
  endpoint: "https://data.wprdc.org/api/3/action/datastore_search_sql",
  resource: "2ddfd798-b71a-4f78-bc17-8c54c6a30511",
  addressTable: { resource: "65855e14-549e-4992-b5be-d629afc676fa", key: "PARID", leadKey: "parcel_id" },
  locality: { state: "PA", stateFips: "42", countyGeoids: ["42003"] },
  addressField: "PROPERTYADDRESS",
  houseNumberField: "PROPERTYHOUSENUM",
  fractionField: "PROPERTYFRACTION",
  unitField: "PROPERTYUNIT",
  addressPattern: "split",
  zipField: "PROPERTYZIP",
  timeoutMs: 3e4,
  asOf: { kind: "layer-edit" },
  utilitySide: { official: { field: "public_status", classMap: { LEAD: "lead", "NOT LEAD": "non-lead", UNKNOWN: "unknown" } } },
  homeSide: { official: { field: "private_status", classMap: { LEAD: "lead", "NOT LEAD": "non-lead", UNKNOWN: "unknown" } } }
};

// node_modules/@aavi/sources/dist/sources/norfolk.json
var norfolk_default = {
  key: "norfolk",
  order: 10,
  fieldsHash: "d9369fd4975c1e7a58b95ff59ff78b4d93ef6b31012757d5910b9715e0ad479e",
  testBuilding: {
    number: "810",
    typedStreet: "Union St",
    word: "UNION",
    tail: "Norfolk, VA 23510"
  },
  name: "City of Norfolk Department of Utilities",
  publisherPage: "https://data.norfolk.gov/dataset/LCRI-Water-Service-Line-Inventory/62wx-9fci",
  dialect: "socrata",
  endpoint: "https://data.norfolk.gov/resource/62wx-9fci.json",
  locality: {
    city: "Norfolk",
    state: "VA",
    stateFips: "51",
    placeGeoids: ["5157000"]
  },
  addressField: "address",
  addressPattern: "prefix",
  cityField: "location",
  timeoutMs: 3e4,
  groupTimeoutMs: 12e4,
  asOf: {
    kind: "layer-edit"
  },
  wholeLine: {
    field: "bothsidesstatus",
    classMap: {
      Lead: "lead",
      "Galvanized Requiring Replacement": "galvanized-requiring-replacement",
      Unknown: "unknown",
      "Non-Lead": "non-lead"
    }
  },
  utilitySide: {
    official: {
      field: "utilstatus",
      classMap: {
        Lead: "lead",
        Unknown: "unknown",
        "Non-Lead": "non-lead"
      }
    },
    raiseOnly: [
      {
        field: "utilmaterial",
        classMap: {
          Lead: "lead",
          Unknown: "unknown",
          "Non-Lead": "non-lead"
        }
      }
    ]
  },
  homeSide: {
    official: {
      field: "custstatus",
      classMap: {
        Lead: "lead",
        "Galvanized Requiring Replacement": "galvanized-requiring-replacement",
        Unknown: "unknown",
        "Non-Lead": "non-lead"
      }
    },
    raiseOnly: [
      {
        field: "custmaterial",
        classMap: {
          Lead: "lead",
          "Galvanized Requiring Replacement": "galvanized-requiring-replacement",
          Unknown: "unknown",
          "Non-Lead": "non-lead"
        }
      }
    ]
  }
};

// node_modules/@aavi/sources/dist/src/registry.generated.js
var REGISTERED = [
  ["detroit", detroit_default],
  ["denver", denver_default],
  ["philadelphia", philadelphia_default],
  ["dallas", dallas_default],
  ["stlouis", stlouis_default],
  ["dc", dc_default],
  ["akron", akron_default],
  ["nys", nys_default],
  ["pittsburgh", pittsburgh_default],
  ["norfolk", norfolk_default]
];

// node_modules/@aavi/sources/dist/src/specs.js
function register(entries) {
  const map = /* @__PURE__ */ new Map();
  for (const [name, spec] of entries) {
    assertValidSpec(spec);
    if (spec.key !== name)
      throw new Error("a bundled spec key does not match its registered name");
    map.set(name, spec);
  }
  return map;
}
var specs = register(REGISTERED);
function specFor(key) {
  if (typeof key !== "string")
    return void 0;
  return specs.get(key);
}
var detroitSpec = specFor("detroit");

// node_modules/@aavi/sources/dist/src/censusRow.js
var CENSUS_TABLE = {
  name: "census_days",
  columns: [
    "source",
    "day",
    "taken_at",
    "status",
    "version",
    "basis",
    "total",
    "lead",
    "grr",
    "unknown",
    "non_lead"
  ]
};
var FIELDS_TABLE = {
  name: "field_days",
  columns: ["source", "day", "taken_at", "status", "field_count", "fields_hash"]
};
var COUNT_COLUMNS = CENSUS_TABLE.columns.slice(7);
var EARLIEST_MS = Date.parse("2026-11-17T00:00:00.000Z");
var FUTURE_SLACK_MS = 10 * 60 * 1e3;
var STORED_CENSUS_KEYS = CENSUS_TABLE.columns;
var STORED_FIELDS_KEYS = FIELDS_TABLE.columns;

// src/run.ts
import { mkdir, open, readFile, rename, rm, stat, truncate, writeFile } from "node:fs/promises";
import { Buffer as Buffer2 } from "node:buffer";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// src/fields.ts
function byName(a, b) {
  if (a.name < b.name) return -1;
  if (a.name > b.name) return 1;
  return 0;
}
function diffFields(oldFields, newFields) {
  const before = new Map(oldFields.map((f) => [f.name, f.type]));
  const after = new Map(newFields.map((f) => [f.name, f.type]));
  const added = [];
  const removed = [];
  const changedTypes = [];
  for (const [name, type] of after) {
    if (!before.has(name)) added.push(name);
    else if (before.get(name) !== type) changedTypes.push(name);
  }
  for (const name of before.keys()) {
    if (!after.has(name)) removed.push(name);
  }
  return { added, removed, changedTypes };
}
async function fieldLine(key, spec, deps) {
  const takenAt = (/* @__PURE__ */ new Date()).toISOString();
  try {
    const outcome = await deps.queryFieldList(spec);
    if (outcome.kind === "fields") {
      const fields = outcome.fields.map((f) => f.codes === void 0 ? { name: f.name, type: f.type } : { name: f.name, type: f.type, codes: [...f.codes] }).sort(byName);
      return { source: key, takenAt, fields, hash: fieldFingerprint(fields) };
    }
  } catch {
  }
  return { source: key, takenAt, failure: "field-list-failed" };
}

// src/flags.ts
function fellSharply(previous, current) {
  if (!Number.isSafeInteger(previous) || !Number.isSafeInteger(current)) return false;
  if (previous <= 0 || current >= previous) return false;
  return (BigInt(previous) - BigInt(current)) * 10n > BigInt(previous);
}
function countDrop(previous, current, takenAt) {
  if (previous === null) return null;
  if (!fellSharply(previous.lead, current.lead) && !fellSharply(previous.unknown, current.unknown)) return null;
  return {
    kind: "count-drop",
    since: takenAt,
    lead: { previous: previous.lead, current: current.lead },
    unknown: { previous: previous.unknown, current: current.unknown }
  };
}
function isStringArray(v) {
  return Array.isArray(v) && v.every((x) => typeof x === "string");
}
function isFlagRecord(v) {
  if (typeof v !== "object" || v === null) return false;
  const r = v;
  return typeof r.since === "string" && typeof r.oldHash === "string" && typeof r.newHash === "string" && isStringArray(r.added) && isStringArray(r.removed) && isStringArray(r.changedTypes);
}
function isCountPair(v) {
  if (typeof v !== "object" || v === null) return false;
  const r = v;
  return typeof r.previous === "number" && typeof r.current === "number";
}
function isCountDropRecord(v) {
  if (typeof v !== "object" || v === null) return false;
  const r = v;
  return r.kind === "count-drop" && typeof r.since === "string" && isCountPair(r.lead) && isCountPair(r.unknown);
}
async function readFlags(files, path) {
  const text = await files.read(path);
  if (text === null) return {};
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("bad-flags");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error("bad-flags");
  const flags = /* @__PURE__ */ Object.create(null);
  for (const [key, value] of Object.entries(parsed)) {
    if (!isFlagRecord(value) && !isCountDropRecord(value)) throw new Error("bad-flags");
    flags[key] = value;
  }
  return flags;
}
async function writeFlags(files, path, flags) {
  await files.write(path, JSON.stringify(flags) + "\n");
}
async function setFlag(files, path, key, record) {
  const flags = await readFlags(files, path);
  flags[key] = record;
  await writeFlags(files, path, flags);
}
async function setCountDropFlag(files, path, key, record) {
  const flags = await readFlags(files, path);
  const existing = flags[key];
  if (existing !== void 0 && !("kind" in existing)) return;
  flags[key] = record;
  await writeFlags(files, path, flags);
}

// src/sourcesList.ts
function buildSourcesList(registry) {
  const entries = [];
  for (const [key, spec] of registry) {
    entries.push({ key, name: spec.name, publisherPage: spec.publisherPage });
  }
  return entries;
}
var SOURCES_WRITE_FAILED_LINE = "error: sources-write-failed";
async function writeSourcesList(files, path, entries, out) {
  try {
    const text = JSON.stringify({ sources: entries }) + "\n";
    const size = await files.size(path);
    if (size !== null) await files.truncate(path, 0);
    const written = await files.append(path, text);
    if (written !== Buffer.byteLength(text, "utf8")) throw new Error("short write");
    return true;
  } catch {
    out(SOURCES_WRITE_FAILED_LINE);
    return false;
  }
}

// src/run.ts
function formatSummary(result) {
  const c = result.counts;
  return `${result.source} ${result.takenAt} total ${String(result.total)} lead ${String(c.lead)} grr ${String(c["galvanized-requiring-replacement"])} unknown ${String(c.unknown)} non-lead ${String(c["non-lead"])}`;
}
function realFiles() {
  return {
    async makeDataFolder(dir) {
      await mkdir(dir, { recursive: true });
    },
    async size(path) {
      try {
        return (await stat(path)).size;
      } catch (error) {
        if (error.code === "ENOENT") return null;
        throw error;
      }
    },
    async append(path, text) {
      const handle = await open(path, "a");
      try {
        const { bytesWritten } = await handle.write(text);
        return bytesWritten;
      } finally {
        await handle.close();
      }
    },
    async truncate(path, size) {
      await truncate(path, size);
    },
    async remove(path) {
      await rm(path, { force: true });
    },
    async read(path) {
      try {
        return await readFile(path, "utf8");
      } catch (error) {
        if (error.code === "ENOENT") return null;
        throw error;
      }
    },
    async write(path, text) {
      const temp = `${path}.tmp-${randomUUID()}`;
      try {
        await writeFile(temp, text, "utf8");
        await rename(temp, path);
      } catch (error) {
        await rm(temp, { force: true }).catch(() => void 0);
        throw error;
      }
    }
  };
}
function appFolderFromUrl(metaUrl) {
  return dirname(dirname(fileURLToPath(metaUrl)));
}
var KINDS = [
  "feed-error",
  "bad-json",
  "transport-limit",
  "bad-count",
  "no-version",
  "bad-spec",
  "too-many-groups"
];
function kindOf(e) {
  try {
    const kind = typeof e === "object" && e !== null ? e.kind : void 0;
    if (typeof kind === "string" && KINDS.includes(kind)) return kind;
  } catch {
  }
  return null;
}
function errorLine(e) {
  const kind = kindOf(e);
  return kind === null ? "error: unexpected" : `error: ${kind}`;
}
function registryOrder(registry) {
  return [...registry.keys()];
}
async function writeLine(files, dataDir, logPath, line) {
  let before;
  try {
    await files.makeDataFolder(dataDir);
    before = await files.size(logPath);
    const written = await files.append(logPath, line);
    if (written !== Buffer2.byteLength(line, "utf8")) throw new Error("short write");
    return true;
  } catch {
    try {
      if (typeof before === "number") await files.truncate(logPath, before);
      else if (before === null) await files.remove(logPath);
    } catch {
    }
    return false;
  }
}
var FLAG_SAVE_FAILED = "flag-save-failed";
function baselineHash(stored, fields) {
  try {
    return fieldFingerprint(fields);
  } catch {
    return stored;
  }
}
function lastSuccessful(text, key) {
  if (text === null) return null;
  let found = null;
  for (const raw of text.split("\n")) {
    if (raw === "") continue;
    try {
      const v = JSON.parse(raw);
      if (v.source === key && typeof v.hash === "string" && Array.isArray(v.fields)) {
        found = { hash: baselineHash(v.hash, v.fields), fields: v.fields };
      }
    } catch {
    }
  }
  return found;
}
function censusLine(result) {
  const c = result.counts;
  const line = {
    source: result.source,
    takenAt: result.takenAt,
    version: result.version,
    ...typeof result.basis === "string" ? { basis: result.basis } : {},
    total: result.total,
    counts: {
      lead: c.lead,
      "galvanized-requiring-replacement": c["galvanized-requiring-replacement"],
      unknown: c.unknown,
      "non-lead": c["non-lead"]
    },
    rawCounts: Object.fromEntries(
      Object.entries(result.rawCounts).filter((entry) => typeof entry[1] === "number")
    )
  };
  return line;
}
function lastOkCensusLine(text, key) {
  if (text === null) return null;
  let found = null;
  for (const raw of text.split("\n")) {
    if (raw === "") continue;
    try {
      const v = JSON.parse(raw);
      if (v.source !== key || v.failure !== void 0) continue;
      const lead = v.counts?.lead;
      const unknown = v.counts?.unknown;
      if (typeof lead === "number" && typeof unknown === "number") found = { lead, unknown };
    } catch {
    }
  }
  return found;
}
async function censusOne(key, spec, deps, dataDir) {
  const logPath = join(dataDir, "census.jsonl");
  let ok = false;
  let summary;
  let line;
  let result = null;
  let previous = null;
  try {
    result = await deps.census(spec);
    summary = formatSummary(result);
    line = JSON.stringify(censusLine(result)) + "\n";
    try {
      previous = lastOkCensusLine(await deps.files.read(logPath), key);
    } catch {
      previous = null;
    }
    ok = true;
  } catch (e) {
    const failure = { source: key, takenAt: (/* @__PURE__ */ new Date()).toISOString(), failure: kindOf(e) ?? "bad-spec" };
    line = JSON.stringify(failure) + "\n";
    summary = `${key} ${errorLine(e)}`;
  }
  if (!await writeLine(deps.files, dataDir, logPath, line)) {
    deps.out(`${key} error: write-failed`);
    return false;
  }
  deps.out(summary);
  if (ok && result !== null) await flagCountDrop(key, previous, result, deps, dataDir);
  return ok;
}
async function flagCountDrop(key, previous, result, deps, dataDir) {
  const record = countDrop(previous, { lead: result.counts.lead, unknown: result.counts.unknown }, result.takenAt);
  if (record === null) return;
  try {
    await setCountDropFlag(deps.files, join(dataDir, "flags.json"), key, record);
  } catch {
    deps.out(`${key} error: write-failed`);
    return;
  }
  deps.out(`count-drop: ${key}`);
}
async function fieldsOne(key, spec, deps, dataDir) {
  const fieldsPath = join(dataDir, "fields.jsonl");
  const flagsPath = join(dataDir, "flags.json");
  const previous = lastSuccessful(await deps.files.read(fieldsPath), key);
  const outcome = await fieldLine(key, spec, deps);
  let changed = false;
  if ("hash" in outcome && previous !== null && previous.hash !== outcome.hash) {
    changed = true;
    const diff = diffFields(previous.fields, outcome.fields);
    try {
      await setFlag(deps.files, flagsPath, key, {
        since: outcome.takenAt,
        oldHash: previous.hash,
        newHash: outcome.hash,
        ...diff
      });
    } catch {
      throw new Error(FLAG_SAVE_FAILED);
    }
  }
  if (!await writeLine(deps.files, dataDir, fieldsPath, JSON.stringify(outcome) + "\n")) {
    deps.out(`${key} error: write-failed`);
    return;
  }
  if (changed) deps.out(`field-change: ${key}`);
}
async function run(deps) {
  const dataDir = join(deps.appFolder, "data");
  let exitCode = 0;
  try {
    await deps.files.makeDataFolder(dataDir);
  } catch {
  }
  const listed = await writeSourcesList(
    deps.files,
    join(dataDir, "sources.json"),
    buildSourcesList(deps.registry),
    deps.out
  );
  if (!listed) exitCode = 1;
  for (const key of registryOrder(deps.registry)) {
    const spec = deps.registry.get(key);
    try {
      if (!await censusOne(key, spec, deps, dataDir)) exitCode = 1;
    } catch {
      exitCode = 1;
      deps.out(`${key} error: unexpected`);
    }
    try {
      await fieldsOne(key, spec, deps, dataDir);
    } catch (e) {
      if (e instanceof Error && e.message === FLAG_SAVE_FAILED) {
        exitCode = 1;
        deps.out(`${key} error: flag-save-failed`);
      } else {
        deps.out(`${key} error: unexpected`);
      }
    }
  }
  return exitCode;
}

// src/census.ts
try {
  process.exitCode = await run({
    registry: specs,
    census,
    queryFieldList,
    appFolder: appFolderFromUrl(import.meta.url),
    out: (line) => console.log(line),
    files: realFiles()
  });
} catch {
  process.exitCode = 1;
}
