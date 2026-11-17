var __defProp = Object.defineProperty;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __esm = (fn, res, err) => function __init() {
  if (err) throw err[0];
  try {
    return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
  } catch (e) {
    throw err = [e], e;
  }
};
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};

// node_modules/@aavi/sources/dist/src/classify.js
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
function classify(rawValue, spec) {
  if (typeof rawValue !== "string")
    return "unknown";
  const trimmed = trimAscii(rawValue);
  if (trimmed === "")
    return "unknown";
  if (!Object.hasOwn(spec.classMap, trimmed))
    return "unknown";
  const mapped = spec.classMap[trimmed];
  return isClass(mapped) ? mapped : "unknown";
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
var SEVERITY_ORDER;
var init_classify = __esm({
  "node_modules/@aavi/sources/dist/src/classify.js"() {
    SEVERITY_ORDER = [
      "lead",
      "galvanized-requiring-replacement",
      "unknown",
      "non-lead"
    ];
  }
});

// node_modules/@aavi/sources/dist/src/net.js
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
async function guardedFetch(url, deps = {}) {
  let current = parseHttps(url);
  if (current === null)
    return { ok: false, reason: "scheme" };
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, TIMEOUT_MS);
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
          headers: { accept: "application/json" }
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
async function guardedJson(url, deps = {}) {
  const result = await guardedFetch(url, deps);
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
var TIMEOUT_MS, MAX_BODY_BYTES, MAX_REDIRECTS, REDIRECT_STATUSES, TLS_CODE, Failure;
var init_net = __esm({
  "node_modules/@aavi/sources/dist/src/net.js"() {
    TIMEOUT_MS = 1e4;
    MAX_BODY_BYTES = 1048576;
    MAX_REDIRECTS = 3;
    REDIRECT_STATUSES = /* @__PURE__ */ new Set([301, 302, 303, 307, 308]);
    TLS_CODE = /^(CERT_|ERR_TLS_|ERR_SSL_|DEPTH_ZERO_SELF_SIGNED_CERT$|UNABLE_TO_VERIFY_LEAF_SIGNATURE$|SELF_SIGNED_CERT_IN_CHAIN$|UNABLE_TO_GET_ISSUER_CERT|ERROR_IN_CERT)/;
    Failure = class extends Error {
      reason;
      constructor(reason) {
        super(reason);
        this.reason = reason;
      }
    };
  }
});

// node_modules/@aavi/sources/dist/src/address.js
function asciiUpper(s) {
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    out += code >= 97 && code <= 122 ? String.fromCharCode(code - 32) : s[i];
  }
  return out;
}
function nonEmptyString(value) {
  return typeof value === "string" && value.length > 0;
}
function splitMatched(match) {
  const components = match?.addressComponents;
  if (typeof match?.matchedAddress !== "string" || components === null || typeof components !== "object") {
    return null;
  }
  const firstToken = match.matchedAddress.split(/\s+/).find((t) => t.length > 0);
  if (!nonEmptyString(firstToken))
    return null;
  if (!nonEmptyString(components.streetName))
    return null;
  if (!nonEmptyString(components.zip))
    return null;
  const parts = [
    components.preQualifier,
    components.preDirection,
    components.preType,
    components.streetName
  ].filter(nonEmptyString);
  return { houseNumber: firstToken, streetPart: parts.join(" "), zip: components.zip };
}
var init_address = __esm({
  "node_modules/@aavi/sources/dist/src/address.js"() {
  }
});

// node_modules/@aavi/sources/dist/src/quote.js
function quoteLiteral(text) {
  if (typeof text !== "string" || !ALLOWED.test(text))
    return null;
  return "'" + text.replaceAll("'", "''") + "'";
}
var ALLOWED;
var init_quote = __esm({
  "node_modules/@aavi/sources/dist/src/quote.js"() {
    ALLOWED = /^[A-Za-z0-9 '.\-/]*$/;
  }
});

// node_modules/@aavi/sources/dist/src/where.js
function buildCandidateWhere(spec, key) {
  const quotedKey = quoteLiteral(asciiUpper(`${key.houseNumber} ${key.streetPart}`));
  const quotedExclude = quoteLiteral(spec.excludeValue);
  if (quotedKey === null || quotedExclude === null)
    return null;
  const likePattern = quotedKey.slice(0, -1) + "%'";
  return `UPPER(${spec.addressField}) LIKE ${likePattern} AND (${spec.excludeField} IS NULL OR ${spec.excludeField} <> ${quotedExclude})`;
}
var init_where = __esm({
  "node_modules/@aavi/sources/dist/src/where.js"() {
    init_address();
    init_quote();
  }
});

// node_modules/@aavi/sources/dist/src/feed.js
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
async function queryCandidates(spec, where, deps = {}, read = readFeedReply) {
  const url = queryUrl(spec, {
    f: "json",
    where,
    // Only the four fields the answer reads, so no other column ever arrives (C27).
    outFields: [spec.addressField, spec.wholeLineField, spec.utilitySideField, spec.homeSideField].join(","),
    returnGeometry: "false",
    orderByFields: OBJECT_ID_FIELD,
    resultRecordCount: String(CANDIDATE_LIMIT)
  });
  const result = await guardedJson(url, deps);
  if (!result.ok)
    return { kind: "failed", reason: result.reason };
  return read(result.value);
}
function readFeedReply(body) {
  if (!isObject(body))
    return { kind: "failed", reason: "bad-shape" };
  if (hasErrorObject(body))
    return { kind: "error" };
  const rows = attributesOf(body.features);
  if (rows === null)
    return { kind: "failed", reason: "bad-shape" };
  if (body.exceededTransferLimit === true || rows.length >= CANDIDATE_LIMIT)
    return { kind: "incomplete" };
  return { kind: "rows", rows };
}
async function queryGroupedCounts(spec, deps = {}) {
  const url = queryUrl(spec, {
    f: "json",
    where: "1=1",
    returnGeometry: "false",
    groupByFieldsForStatistics: spec.wholeLineField,
    outStatistics: JSON.stringify([
      { statisticType: "count", onStatisticField: OBJECT_ID_FIELD, outStatisticFieldName: "n" }
    ])
  });
  const result = await guardedJson(url, deps);
  if (!result.ok)
    return { kind: "failed", reason: result.reason };
  const body = result.value;
  if (!isObject(body))
    return { kind: "failed", reason: "bad-shape" };
  if (hasErrorObject(body))
    return { kind: "error" };
  const rows = attributesOf(body.features);
  if (rows === null)
    return { kind: "failed", reason: "bad-shape" };
  return {
    kind: "groups",
    groups: rows.map((attributes) => ({ value: attributes[spec.wholeLineField], n: attributes.n }))
  };
}
var OBJECT_ID_FIELD, CANDIDATE_LIMIT;
var init_feed = __esm({
  "node_modules/@aavi/sources/dist/src/feed.js"() {
    init_net();
    init_where();
    OBJECT_ID_FIELD = "OBJECTID";
    CANDIDATE_LIMIT = 6;
  }
});

// node_modules/@aavi/sources/dist/sources/detroit.json
var detroit_default;
var init_detroit = __esm({
  "node_modules/@aavi/sources/dist/sources/detroit.json"() {
    detroit_default = {
      key: "detroit",
      name: "Detroit Water and Sewerage Department",
      publisherPage: "https://detroitmi.gov/LSLR",
      dialect: "arcgis",
      endpoint: "https://utility.arcgis.com/usrsvcs/servers/785ae3fe403c46e48434c9f3108f9c10/rest/services/Service_Lines_Public/FeatureServer/0",
      locality: {
        city: "Detroit",
        state: "MI"
      },
      addressField: "PROPERTYADDRESS",
      wholeLineField: "FEDERALCLASSIFICATION",
      utilitySideField: "PUBLICMATERIAL",
      homeSideField: "PRIVATEMATERIAL",
      excludeField: "SERVICETYPE",
      excludeValue: "Fire Line",
      classMap: {
        Lead: "lead",
        Galvanized: "galvanized-requiring-replacement",
        "Lead Status Unknown": "unknown",
        "Non-Lead": "non-lead"
      }
    };
  }
});

// node_modules/@aavi/sources/dist/src/spec.js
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
function assertValidSpec(spec) {
  if (!isPlainObject(spec))
    throw new SpecError("spec", "must be a JSON object");
  for (const field of ALL_FIELDS) {
    if (!Object.hasOwn(spec, field))
      throw new SpecError(field, "is required");
  }
  for (const field of Object.keys(spec)) {
    if (!ALL_FIELDS.includes(field))
      throw new SpecError(field, "is not a known field");
  }
  for (const field of TEXT_FIELDS)
    checkText(spec, field);
  if (spec.dialect !== "arcgis")
    throw new SpecError("dialect", "must be arcgis, the only implemented dialect");
  for (const field of IDENTIFIER_FIELDS) {
    if (!IDENTIFIER.test(spec[field])) {
      throw new SpecError(field, "must be a plain field name (letters, digits, underscore)");
    }
  }
  checkHttps("endpoint", spec.endpoint);
  checkHttps("publisherPage", spec.publisherPage);
  const locality = spec.locality;
  if (!isPlainObject(locality))
    throw new SpecError("locality", "must be an object");
  checkText(locality, "city", "locality.city");
  checkText(locality, "state", "locality.state");
  const classMap = spec.classMap;
  if (!isPlainObject(classMap))
    throw new SpecError("classMap", "must be an object");
  for (const [key, value] of Object.entries(classMap)) {
    if (typeof value !== "string" || !CLASSES.includes(value)) {
      throw new SpecError(`classMap.${key}`, "must be one of the four classes");
    }
  }
}
function parseSpec(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new SpecError("spec", "is not valid JSON");
  }
  assertValidSpec(parsed);
  return parsed;
}
var SpecError, MAX_STRING, CLASSES, TEXT_FIELDS, IDENTIFIER_FIELDS, IDENTIFIER, ALL_FIELDS, detroitSpec;
var init_spec = __esm({
  "node_modules/@aavi/sources/dist/src/spec.js"() {
    init_detroit();
    init_classify();
    SpecError = class extends Error {
      field;
      constructor(field, condition) {
        super(`source spec rejected: ${field}: ${condition}`);
        this.name = "SpecError";
        this.field = field;
      }
    };
    MAX_STRING = 2048;
    CLASSES = SEVERITY_ORDER;
    TEXT_FIELDS = [
      "key",
      "name",
      "publisherPage",
      "dialect",
      "endpoint",
      "addressField",
      "wholeLineField",
      "utilitySideField",
      "homeSideField",
      "excludeField",
      "excludeValue"
    ];
    IDENTIFIER_FIELDS = ["addressField", "wholeLineField", "utilitySideField", "homeSideField", "excludeField"];
    IDENTIFIER = /^[A-Za-z][A-Za-z0-9_]*$/;
    ALL_FIELDS = [...TEXT_FIELDS, "locality", "classMap"];
    assertValidSpec(detroit_default);
    detroitSpec = detroit_default;
  }
});

// node_modules/@aavi/sources/dist/package.json
var package_default;
var init_package = __esm({
  "node_modules/@aavi/sources/dist/package.json"() {
    package_default = {
      name: "@aavi/sources",
      version: "0.1.0",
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
        }
      },
      files: [
        "dist",
        "sources",
        "!dist/scripts/record-fixtures.*"
      ],
      scripts: {
        build: "tsc",
        test: "vitest --run",
        census: "node dist/scripts/census.js",
        lookup: "node dist/scripts/lookup.js",
        sample: "node dist/scripts/sample.js"
      },
      devDependencies: {
        "@types/node": "26.6.6",
        esbuild: "0.28.2",
        "fast-check": "4.10.2",
        typescript: "7.0.2",
        vitest: "5.1.0"
      }
    };
  }
});

// node_modules/@aavi/sources/dist/src/version.js
function packageVersion() {
  const version = package_default.version;
  if (typeof version !== "string" || version.trim() === "") {
    throw new Error("the package version could not be read");
  }
  return version;
}
var init_version = __esm({
  "node_modules/@aavi/sources/dist/src/version.js"() {
    init_package();
  }
});

// node_modules/@aavi/sources/dist/src/census.js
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
  const outcome = await queryGroupedCounts(spec, deps);
  if (outcome.kind === "error")
    throw new CensusError("feed-error");
  if (outcome.kind === "failed") {
    throw new CensusError(outcome.reason === "bad-json" || outcome.reason === "bad-shape" ? "bad-json" : "transport-limit");
  }
  const merged = /* @__PURE__ */ new Map();
  for (const group of outcome.groups) {
    const { value, n } = group;
    if (value !== null && typeof value !== "string")
      throw new CensusError("bad-json");
    if (typeof n !== "number" || !Number.isInteger(n) || n < 0)
      throw new CensusError("bad-count");
    const key = value === null ? "" : value;
    merged.set(key, (merged.get(key) ?? 0) + n);
  }
  const counts = Object.fromEntries(SEVERITY_ORDER.map((key) => [key, 0]));
  let total = 0;
  for (const [raw, n] of merged) {
    counts[classify(raw, spec)] += n;
    total += n;
  }
  for (const key of SEVERITY_ORDER) {
    if (!Number.isSafeInteger(counts[key]))
      throw new CensusError("bad-count");
  }
  const now = deps.now ?? (() => /* @__PURE__ */ new Date());
  return {
    source: spec.key,
    takenAt: now().toISOString(),
    version,
    total,
    counts,
    rawCounts: Object.fromEntries(merged)
  };
}
var CensusError;
var init_census = __esm({
  "node_modules/@aavi/sources/dist/src/census.js"() {
    init_classify();
    init_feed();
    init_spec();
    init_version();
    CensusError = class extends Error {
      kind;
      constructor(kind) {
        super(kind);
        this.name = "CensusError";
        this.kind = kind;
      }
    };
  }
});

// node_modules/@aavi/sources/dist/src/answer.js
function nonEmpty(value) {
  return typeof value === "string" && value.length > 0;
}
function buildAnswer(spec, matchedAddress, kept) {
  const classes = kept.map((row) => classify(row[spec.wholeLineField], spec));
  const overall = overallClass(classes);
  const pick = kept[classes.indexOf(overall)];
  if (pick === void 0)
    throw new Error("no row carries the overall class");
  if (!nonEmpty(matchedAddress))
    throw new Error("matched address unusable");
  if (!nonEmpty(spec.name) || !nonEmpty(spec.publisherPage))
    throw new Error("source unusable");
  const raw = (field) => pick[field] === void 0 ? null : pick[field];
  return {
    state: "answer",
    matchedAddress,
    class: overall,
    wholeLineRaw: raw(spec.wholeLineField),
    utilitySideRaw: raw(spec.utilitySideField),
    homeSideRaw: raw(spec.homeSideField),
    recordCount: kept.length,
    sourceName: spec.name,
    sourceUrl: spec.publisherPage,
    asOf: "date not published"
  };
}
var init_answer = __esm({
  "node_modules/@aavi/sources/dist/src/answer.js"() {
    init_classify();
  }
});

// node_modules/@aavi/sources/dist/src/geocode.js
function isObject2(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
async function geocode(address, deps = {}) {
  const query = new URLSearchParams({
    address,
    benchmark: "Public_AR_Current",
    format: "json"
  });
  const reply = await guardedJson(`${GEOCODER_URL}?${query.toString()}`, deps);
  if (!reply.ok)
    return { ok: false, reason: reply.reason };
  if (!isObject2(reply.value) || !isObject2(reply.value.result))
    return { ok: false, reason: "bad-shape" };
  const raw = reply.value.result.addressMatches;
  if (!Array.isArray(raw))
    return { ok: false, reason: "bad-shape" };
  const matches = [];
  for (const item of raw) {
    if (!isObject2(item))
      return { ok: false, reason: "bad-shape" };
    if (typeof item.matchedAddress !== "string")
      return { ok: false, reason: "bad-shape" };
    if (!isObject2(item.addressComponents))
      return { ok: false, reason: "bad-shape" };
    matches.push({ matchedAddress: item.matchedAddress, addressComponents: item.addressComponents });
  }
  return { ok: true, matches };
}
var GEOCODER_URL;
var init_geocode = __esm({
  "node_modules/@aavi/sources/dist/src/geocode.js"() {
    init_net();
    GEOCODER_URL = "https://geocoding.geo.census.gov/geocoder/locations/onelineaddress";
  }
});

// node_modules/@aavi/sources/dist/src/confirm.js
async function runPool(count, limit, task, stop = () => false) {
  let next = 0;
  const worker = async () => {
    while (!stop()) {
      const index = next++;
      if (index >= count)
        return;
      await task(index);
    }
  };
  const workers = [];
  for (let i = 0; i < Math.min(limit, count); i++)
    workers.push(worker());
  await Promise.all(workers);
}
async function confirmCandidates(spec, home, visitorMatched, rows, deps) {
  const keep = rows.map(() => false);
  const unsure = rows.map(() => false);
  let failed = false;
  await runPool(rows.length, POOL_SIZE, async (index) => {
    const address = rows[index]?.[spec.addressField];
    if (typeof address !== "string" || address.length === 0) {
      unsure[index] = true;
      return;
    }
    const input = `${address}, ${spec.locality.city}, ${spec.locality.state} ${home.zip}`;
    const reply = await geocode(input, deps);
    if (!reply.ok) {
      failed = true;
      return;
    }
    if (reply.matches.length !== 1) {
      unsure[index] = true;
      return;
    }
    keep[index] = reply.matches[0]?.matchedAddress === visitorMatched;
  }, () => failed);
  if (failed)
    return "failed";
  return {
    kept: rows.filter((_, index) => keep[index]),
    unconfirmed: rows.filter((_, index) => unsure[index]).map((row) => row[spec.wholeLineField])
  };
}
function unconfirmedIsMoreSevere(spec, result) {
  if (result.unconfirmed.length === 0 || result.kept.length === 0)
    return false;
  const rank = (raw) => SEVERITY_ORDER.indexOf(classify(raw, spec));
  const worstKept = Math.min(...result.kept.map((row) => rank(row[spec.wholeLineField])));
  const worstUnconfirmed = Math.min(...result.unconfirmed.map(rank));
  return worstUnconfirmed < worstKept;
}
var POOL_SIZE;
var init_confirm = __esm({
  "node_modules/@aavi/sources/dist/src/confirm.js"() {
    init_classify();
    init_geocode();
    POOL_SIZE = 5;
  }
});

// node_modules/@aavi/sources/dist/src/lookup.js
function nonAnswer(state) {
  return Object.freeze({ state });
}
async function lookup(spec, typedAddress, deps = {}) {
  try {
    assertValidSpec(spec);
    if (typeof typedAddress !== "string")
      return nonAnswer("address-not-found");
    if (typedAddress.trim().length === 0 || typedAddress.length > MAX_TYPED_LENGTH) {
      return nonAnswer("address-not-found");
    }
    const geo = await geocode(typedAddress, deps);
    if (!geo.ok)
      return nonAnswer("source-unavailable");
    if (geo.matches.length === 0)
      return nonAnswer("address-not-found");
    if (geo.matches.length > 1)
      return nonAnswer("more-than-one-address");
    const visitor = geo.matches[0];
    if (visitor === void 0)
      return nonAnswer("source-unavailable");
    const home = splitMatched(visitor);
    if (home === null)
      return nonAnswer("source-unavailable");
    const where = buildCandidateWhere(spec, home);
    if (where === null)
      return nonAnswer("no-exact-match");
    const feed = await queryCandidates(spec, where, deps, readFeedReply);
    if (feed.kind === "failed" || feed.kind === "error")
      return nonAnswer("source-unavailable");
    if (feed.kind === "incomplete")
      return nonAnswer("could-not-confirm-unique-match");
    if (feed.rows.length === 0)
      return nonAnswer("no-exact-match");
    const confirmed = await confirmCandidates(spec, home, visitor.matchedAddress, feed.rows, deps);
    if (confirmed === "failed")
      return nonAnswer("source-unavailable");
    if (confirmed.kept.length === 0)
      return nonAnswer("no-exact-match");
    if (unconfirmedIsMoreSevere(spec, confirmed))
      return nonAnswer("could-not-confirm-unique-match");
    return buildAnswer(spec, visitor.matchedAddress, confirmed.kept);
  } catch {
    return nonAnswer("source-unavailable");
  }
}
var MAX_TYPED_LENGTH;
var init_lookup = __esm({
  "node_modules/@aavi/sources/dist/src/lookup.js"() {
    init_answer();
    init_address();
    init_confirm();
    init_feed();
    init_geocode();
    init_spec();
    init_where();
    init_answer();
    init_confirm();
    MAX_TYPED_LENGTH = 100;
  }
});

// node_modules/@aavi/sources/dist/src/index.js
var src_exports = {};
__export(src_exports, {
  SEVERITY_ORDER: () => SEVERITY_ORDER,
  census: () => census,
  classify: () => classify,
  detroitSpec: () => detroitSpec,
  lookup: () => lookup,
  overallClass: () => overallClass,
  parseSpec: () => parseSpec,
  quoteLiteral: () => quoteLiteral
});
var init_src = __esm({
  "node_modules/@aavi/sources/dist/src/index.js"() {
    init_classify();
    init_census();
    init_lookup();
    init_quote();
    init_spec();
  }
});

// src/run.ts
import { mkdir, open, rm, stat, truncate } from "node:fs/promises";
import { Buffer as Buffer2 } from "node:buffer";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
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
    }
  };
}
function appFolderFromUrl(metaUrl) {
  return dirname(dirname(fileURLToPath(metaUrl)));
}
var KINDS = ["feed-error", "bad-json", "transport-limit", "bad-count", "no-version", "bad-spec"];
function errorLine(e) {
  try {
    const kind = typeof e === "object" && e !== null ? e.kind : void 0;
    if (typeof kind === "string" && KINDS.includes(kind)) return `error: ${kind}`;
  } catch {
  }
  return "error: unexpected";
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
async function run(deps) {
  let summary;
  let line;
  try {
    const sources = await deps.loadSources();
    const result = await sources.census(sources.detroitSpec);
    summary = formatSummary(result);
    line = JSON.stringify(result) + "\n";
  } catch (e) {
    deps.out(errorLine(e));
    return 1;
  }
  const dataDir = join(deps.appFolder, "data");
  const logPath = join(dataDir, "census.jsonl");
  if (!await writeLine(deps.files, dataDir, logPath, line)) {
    deps.out("error: write-failed");
    return 1;
  }
  deps.out(summary);
  return 0;
}

// src/census.ts
try {
  process.exitCode = await run({
    loadSources: () => Promise.resolve().then(() => (init_src(), src_exports)),
    appFolder: appFolderFromUrl(import.meta.url),
    out: (line) => console.log(line),
    files: realFiles()
  });
} catch {
  process.exitCode = 1;
}
