/**
 * test_uai_quick_open.js - Unit tests for v2.4.0 uAI Quick-Open helpers
 * Tests selectBestUaiStudy, buildUaiViewerUrl (no double-encoding), and RIS identifier extraction.
 */
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

// Load defaults.js in an isolated context
const defaultsCode = fs.readFileSync(path.join(__dirname, "chrome_extension", "defaults.js"), "utf-8");
const sandbox = { console, atob: (s) => Buffer.from(s, "base64").toString("utf-8"), Buffer, URL, Date, Math };
vm.createContext(sandbox);
vm.runInContext(defaultsCode, sandbox);

const { selectBestUaiStudy, buildUaiViewerUrl, ACTIONS, STORAGE_KEYS, DEFAULT_CONFIG } =
  vm.runInContext("({ selectBestUaiStudy, buildUaiViewerUrl, ACTIONS, STORAGE_KEYS, DEFAULT_CONFIG })", sandbox);

// Extract pure identifier helpers directly from content.js so tests verify production logic
const contentCode = fs.readFileSync(path.join(__dirname, "chrome_extension", "content.js"), "utf-8");
const helperStart = contentCode.indexOf("function normalizeCandidatePid(");
const helperEnd = contentCode.indexOf("function extractRISPatientIdentifiers(");
assert(helperStart !== -1 && helperEnd > helperStart, "Identifier helper block not found in content.js");
const helperSnippet = contentCode.slice(helperStart, helperEnd);
const domSandbox = { console, String, RegExp, decodeURIComponent };
vm.createContext(domSandbox);
vm.runInContext(helperSnippet, domSandbox);

let passed = 0;
let total = 0;

function runTest(name, fn) {
  total++;
  try {
    fn();
    console.log(`✅ [PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`❌ [FAIL] ${name}:`, err.message);
  }
}

console.log("=== KIỂM THỬ MỞ NHANH uAI TÌM NỐT PHỔI (v2.4.0) ===");

runTest("Config constants tồn tại đầy đủ", () => {
  assert.strictEqual(STORAGE_KEYS.UAI_BASE_URL, "autoris_uai_base_url");
  assert.strictEqual(ACTIONS.OPEN_UAI_NODULE_VIEWER, "open_uai_nodule_viewer");
  assert.strictEqual(DEFAULT_CONFIG.uaiBaseUrl, "http://192.168.50.110:30979");
});

runTest("selectBestUaiStudy: trả null nếu danh sách rỗng", () => {
  assert.strictEqual(selectBestUaiStudy([]), null);
  assert.strictEqual(selectBestUaiStudy(null), null);
});

runTest("selectBestUaiStudy: ưu tiên khớp chính xác study_uid", () => {
  const studies = [
    { study_uid: "1.2.840.1", accession_number: "AAA", modality: "CT", study_description: "CT long nguc" },
    { study_uid: "1.2.840.2", accession_number: "BBB", modality: "CT", study_description: "CT so nao" }
  ];
  const picked = selectBestUaiStudy(studies, { studyUid: "1.2.840.2", accessionNumber: "AAA" });
  assert.strictEqual(picked.study_uid, "1.2.840.2");
});

runTest("selectBestUaiStudy: ưu tiên khớp chính xác accession_number", () => {
  const studies = [
    { study_uid: "1.2.840.1", accession_number: "11111111", modality: "CT", study_description: "CT long nguc 16 day" },
    { study_uid: "1.2.840.2", accession_number: "33168157", modality: "CT", study_description: "CT nguc khong tiem" }
  ];
  const picked = selectBestUaiStudy(studies, { accessionNumber: "33168157" });
  assert.strictEqual(picked.study_uid, "1.2.840.2");
});

runTest("selectBestUaiStudy: ưu tiên CT ngực/phổi trước CT bụng/sọ", () => {
  const studies = [
    { study_uid: "1.2.840.abd", accession_number: "1", modality: "CT", study_description: "CT o bung co tiem" },
    { study_uid: "1.2.840.lung", accession_number: "2", modality: "CT", study_description: "CT long nguc 16 day [khong tiem]" },
    { study_uid: "1.2.840.mr", accession_number: "3", modality: "MR", study_description: "MRI phoi" }
  ];
  const picked = selectBestUaiStudy(studies);
  assert.strictEqual(picked.study_uid, "1.2.840.lung");
});

runTest("selectBestUaiStudy: fallback CT bất kỳ rồi studies[0]", () => {
  const onlyNonChest = [
    { study_uid: "1.2.840.dx", modality: "DX", study_description: "X-quang nguc" },
    { study_uid: "1.2.840.ct", modality: "CT", study_description: "CT so nao" }
  ];
  assert.strictEqual(selectBestUaiStudy(onlyNonChest).study_uid, "1.2.840.ct");

  const onlyMr = [
    { study_uid: "1.2.840.mr1", modality: "MR", study_description: "MRI cot song" }
  ];
  assert.strictEqual(selectBestUaiStudy(onlyMr).study_uid, "1.2.840.mr1");
});

runTest("buildUaiViewerUrl: giữ nguyên %2F trong imagePath (không mã hoá kép %252F)", () => {
  const uid = "1.2.840.113619.2.491.3.2831158057.5.1797637217.491";
  const url = buildUaiViewerUrl("http://192.168.50.110:30979/", uid, {
    imagePath: "%2Ffs%2F20261220%2FCT%2Fsample.dcm",
    wl: -600,
    ww: 1500
  });
  assert(url.startsWith("http://192.168.50.110:30979/index?"), `Unexpected prefix: ${url}`);
  assert(url.includes(`StudyUID=${encodeURIComponent(uid)}`), "Missing StudyUID");
  assert(url.includes("app=3"), "Missing app=3");
  assert(url.includes("random="), "Missing random");
  assert(url.includes("imagePath=%2Ffs%2F20261220%2FCT%2Fsample.dcm"), `imagePath altered: ${url}`);
  assert(!url.includes("%252F"), `Double-encoded %252F found: ${url}`);
  assert(url.includes("wl=-600"), "Missing wl=-600");
  assert(url.includes("ww=1500"), "Missing ww=1500");
});

runTest("buildUaiViewerUrl: encode imagePath chưa encode và default wl/ww", () => {
  const url = buildUaiViewerUrl("http://192.168.50.110:30979", "1.2.840.999", {
    imagePath: "/fs/20261220/CT/raw.dcm"
  });
  assert(url.includes("imagePath=%2Ffs%2F20261220%2FCT%2Fraw.dcm"), url);
  assert(!url.includes("%252F"), url);
  assert(url.includes("wl=-600&ww=1500"), url);

  const minimalUrl = buildUaiViewerUrl("http://192.168.50.110:30979", "1.2.840.999", null);
  assert(minimalUrl.includes("StudyUID=1.2.840.999&app=3"), minimalUrl);
  assert(minimalUrl.includes("wl=-600&ww=1500"), minimalUrl);
});

runTest("extractIdsFromDocument: trích xuất PID từ vùng bôi đen (selection)", () => {
  const doc = { querySelectorAll: () => [], body: { innerText: "" } };
  const win = { location: { href: "http://192.168.50.105/ris/study/reading" }, getSelection: () => "2612035268" };
  const res = domSandbox.extractIdsFromDocument(doc, win);
  assert.strictEqual(res.pid, "2612035268");
  assert.strictEqual(res.pidSource, "selection");
});

runTest("extractIdsFromDocument: trích xuất StudyUID từ link vrViewer & PID từ selector", () => {
  const fakeLink = {
    getAttribute: (attr) => attr === "href" ? "http://192.168.50.105/ris/vrViewer?StudyUID=1.2.840.113619.2.491.3.2831158057.5.1797637217.491" : null
  };
  const fakePidEl = {
    getAttribute: () => null,
    innerText: "PID: 2612035268",
    textContent: "PID: 2612035268"
  };
  const doc = {
    querySelectorAll: (sel) => {
      if (sel.includes("vrViewer")) return [fakeLink];
      if (sel.includes("#lbl-mabenhnhan")) return [fakePidEl];
      return [];
    },
    body: { innerText: "" }
  };
  const win = { location: { href: "http://192.168.50.105/ris/study/reading" }, getSelection: () => "" };
  const res = domSandbox.extractIdsFromDocument(doc, win);
  assert.strictEqual(res.pid, "2612035268");
  assert.strictEqual(res.pidSource, "selector");
  assert.strictEqual(res.studyUid, "1.2.840.113619.2.491.3.2831158057.5.1797637217.491");
});

runTest("extractIdsFromDocument: trích xuất PID & Accession từ label-sibling DOM", () => {
  const pidLabel = {
    innerText: "Mã bệnh nhân:",
    nextElementSibling: { innerText: "2612035268" }
  };
  const accLabel = {
    innerText: "Mã chỉ định:",
    nextElementSibling: { innerText: "33168157" }
  };
  const doc = {
    querySelectorAll: (sel) => {
      if (sel === "label, th, dt, span, div, td, b, strong") return [pidLabel, accLabel];
      return [];
    },
    body: { innerText: "" }
  };
  const win = { location: { href: "http://192.168.50.105/ris/study/reading" }, getSelection: () => "" };
  const res = domSandbox.extractIdsFromDocument(doc, win);
  assert.strictEqual(res.pid, "2612035268");
  assert.strictEqual(res.pidSource, "label");
  assert.strictEqual(res.accessionNumber, "33168157");
});

runTest("extractIdsFromDocument: fallback regex body text & selected table row", () => {
  const docRegex = {
    querySelectorAll: () => [],
    body: { innerText: "Bệnh nhân: NGUYEN VAN A | Mã BN: 2612035268 | Số phiếu: 33168157" }
  };
  const win = { location: { href: "http://192.168.50.105/ris/study/reading" }, getSelection: () => "" };
  const r1 = domSandbox.extractIdsFromDocument(docRegex, win);
  assert.strictEqual(r1.pid, "2612035268");
  assert.strictEqual(r1.pidSource, "regex");
  assert.strictEqual(r1.accessionNumber, "33168157");

  const docRow = {
    querySelectorAll: (sel) => sel.includes("tr.selected") ? [{ innerText: "2612035268 NGUYEN VAN A CT long nguc" }] : [],
    body: { innerText: "" }
  };
  const r2 = domSandbox.extractIdsFromDocument(docRow, win);
  assert.strictEqual(r2.pid, "2612035268");
  assert.strictEqual(r2.pidSource, "selected_row");
});

console.log(`=== KẾT QUẢ: ${passed}/${total} PASS ===`);
if (passed !== total) {
  process.exit(1);
}
