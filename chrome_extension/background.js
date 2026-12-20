// background.js - Service Worker tổng hợp & đồng bộ PACS Lung-RADS v2026 sang RIS cho AutoRIS
importScripts("defaults.js");

// 1. Khởi tạo cấu hình ban đầu khi cài đặt Extension (Zero-click Auto-migration)
chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.get(null, (items) => {
    const toSet = {};
    for (const [k, v] of Object.entries(DEFAULT_CONFIG)) {
      if (items[k] === undefined) toSet[k] = v;
    }
    if (!items[STORAGE_KEYS.SYSTEM_PROMPT] || !items[STORAGE_KEYS.SYSTEM_PROMPT].includes("Lung-RADS v2026")) {
      toSet[STORAGE_KEYS.SYSTEM_PROMPT] = LUNG_RADS_SYSTEM_PROMPT;
    }
    const legacyDefaultModels = new Set([
      "gemini-3.5-flash-lite",
      "gemini-3.8-flash",
      "gemini/gemini-3.8-flash",
      "gemini-3.7-flash",
      "gemini-3.5-flash",
      "DI/google/gemini-3.5-flash",
      "DI/google/gemini-3.7-flash",
      "combo1"
    ]);
    if (!items[STORAGE_KEYS.AI_MODEL] || legacyDefaultModels.has(items[STORAGE_KEYS.AI_MODEL])) {
      toSet[STORAGE_KEYS.AI_MODEL] = DEFAULT_CONFIG.aiModel;
    }
    toSet[STORAGE_KEYS.INSTALLED_VERSION] = chrome.runtime.getManifest().version;
    if (Object.keys(toSet).length > 0) {
      chrome.storage.local.set(toSet);
    }
    console.log("[AutoRIS BG] Extension installed & defaults set.");
  });

  checkAndUpdateSynthesizerCode(true);
  checkExtensionPackageUpdate(true);
  chrome.alarms.create('autoris-keepalive', { periodInMinutes: 5 });
});

chrome.runtime.onStartup.addListener(() => {
  checkAndUpdateSynthesizerCode(true);
  checkExtensionPackageUpdate(true);
});

checkAndUpdateSynthesizerCode(true);
checkExtensionPackageUpdate(true);

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'autoris-keepalive') {
    checkAndUpdateSynthesizerCode();
    checkExtensionPackageUpdate();
  }
});

// 2.2. Kiểm tra và tự động cập nhật luật ClinicalSynthesizer từ VPS
async function checkAndUpdateSynthesizerCode(force = false) {
  try {
    const config = await chrome.storage.local.get([
      STORAGE_KEYS.SERVER_URL,
      STORAGE_KEYS.API_TOKEN,
      STORAGE_KEYS.SYNTHESIZER_VERSION,
      STORAGE_KEYS.SYNTHESIZER_CODE
    ]);
    const serverUrl = (config[STORAGE_KEYS.SERVER_URL] || DEFAULT_CONFIG.serverUrl).trim().replace(/\/+$/, "");
    const token = (config[STORAGE_KEYS.API_TOKEN] || "").trim();
    const currentVersion = config[STORAGE_KEYS.SYNTHESIZER_VERSION] || 0;
    const hasCode = !!config[STORAGE_KEYS.SYNTHESIZER_CODE];

    const headers = {};
    if (token) {
      headers["X-Client-Token"] = token;
      headers["Authorization"] = `Bearer ${token}`;
    }

    // 1. Kiểm tra version nhẹ từ server trước
    const verUrl = `${serverUrl}/api/clinical_synthesizer/version?t=${Date.now()}`;
    const verRes = await fetch(verUrl, { cache: "no-store", headers });
    if (!verRes.ok) return { updated: false, reason: "server_offline" };
    const verData = await verRes.json();

    if (verData.status === "ok" && verData.version) {
      if (force || !hasCode || verData.version !== currentVersion) {
        // 2. Tải toàn bộ mã JS mới từ server
        const codeUrl = `${serverUrl}/api/clinical_synthesizer.js?t=${Date.now()}`;
        const codeRes = await fetch(codeUrl, { cache: "no-store", headers });
        if (!codeRes.ok) return { updated: false, reason: "fetch_code_failed" };
        const newCode = await codeRes.text();

        if (newCode && newCode.includes("ClinicalSynthesizer")) {
          // Kiểm tra toàn vẹn SHA-256 chống MITM / file hỏng
          if (verData.sha256) {
            const encoder = new TextEncoder();
            const dataBuffer = encoder.encode(newCode);
            const hashBuffer = await crypto.subtle.digest("SHA-256", dataBuffer);
            const hashArray = Array.from(new Uint8Array(hashBuffer));
            const computedSha256 = hashArray.map(b => b.toString(16).padStart(2, "0")).join("");
            if (computedSha256.toLowerCase() !== verData.sha256.toLowerCase()) {
              console.error(`[AutoRIS BG] ❌ Lỗi kiểm tra toàn vẹn mã JS! Hash không khớp: tính toán ${computedSha256} vs server ${verData.sha256}`);
              return { updated: false, reason: "integrity_check_failed" };
            }
          }

          await chrome.storage.local.set({
            [STORAGE_KEYS.SYNTHESIZER_CODE]: newCode,
            [STORAGE_KEYS.SYNTHESIZER_VERSION]: verData.version,
            [STORAGE_KEYS.SYNTHESIZER_SYNC_TIME]: Date.now()
          });
          console.log(`[AutoRIS BG] ⚡ Nhận thành công luật ClinicalSynthesizer mới (v${verData.version}) từ ${serverUrl} (xác thực SHA-256 toàn vẹn)!`);
          return { updated: true, version: verData.version };
        }
      }
    }
    return { updated: false, reason: "already_latest", version: currentVersion };
  } catch (err) {
    return { updated: false, reason: err.message };
  }
}

// 2.3. So sánh phiên bản semver (v1.2.1 > v1.2.0)
function compareVersions(v1, v2) {
  const p1 = (v1 || "0").toString().replace(/^v/i, "").split(".").map(x => parseInt(x, 10) || 0);
  const p2 = (v2 || "0").toString().replace(/^v/i, "").split(".").map(x => parseInt(x, 10) || 0);
  const len = Math.max(p1.length, p2.length);
  for (let i = 0; i < len; i++) {
    const num1 = p1[i] || 0;
    const num2 = p2[i] || 0;
    if (num1 > num2) return 1;
    if (num1 < num2) return -1;
  }
  return 0;
}

// 2.4. Kiểm tra phiên bản gói Extension từ máy chủ AutoRIS
async function checkExtensionPackageUpdate(force = false) {
  try {
    const config = await chrome.storage.local.get([
      STORAGE_KEYS.SERVER_URL,
      STORAGE_KEYS.API_TOKEN,
      STORAGE_KEYS.EXTENSION_LAST_CHECK_TIME
    ]);
    const serverUrl = (config[STORAGE_KEYS.SERVER_URL] || DEFAULT_CONFIG.serverUrl).trim().replace(/\/+$/, "");
    const token = (config[STORAGE_KEYS.API_TOKEN] || "").trim();
    const lastCheck = config[STORAGE_KEYS.EXTENSION_LAST_CHECK_TIME] || 0;

    // Giới hạn kiểm tra 5 phút 1 lần nếu không phải ép buộc
    if (!force && Date.now() - lastCheck < 300000) {
      return { checked: false, reason: "throttled" };
    }

    const currentVersion = chrome.runtime.getManifest().version;
    const url = `${serverUrl}/api/extension/version?t=${Date.now()}`;
    const headers = {};
    if (token) {
      headers["X-Client-Token"] = token;
      headers["Authorization"] = `Bearer ${token}`;
    }
    const res = await fetch(url, { cache: "no-store", headers });
    if (!res.ok) return { checked: false, reason: "server_offline" };

    const data = await res.json();
    const remoteVersion = data.version || "1.0.0";
    const downloadPath = data.zip_url || "/autoris-extension.zip";
    const fullDownloadUrl = downloadPath.startsWith("http") ? downloadPath : `${serverUrl}${downloadPath}`;
    const releaseNotes = data.release_notes || "";

    const hasNewUpdate = compareVersions(remoteVersion, currentVersion) > 0;

    await chrome.storage.local.set({
      [STORAGE_KEYS.EXTENSION_LAST_CHECK_TIME]: Date.now(),
      [STORAGE_KEYS.EXTENSION_UPDATE_AVAILABLE]: hasNewUpdate,
      [STORAGE_KEYS.LATEST_EXTENSION_VERSION]: remoteVersion,
      [STORAGE_KEYS.EXTENSION_DOWNLOAD_URL]: fullDownloadUrl,
      [STORAGE_KEYS.EXTENSION_RELEASE_NOTES]: releaseNotes
    });

    if (hasNewUpdate) {
      chrome.action.setBadgeText({ text: "NEW" });
      chrome.action.setBadgeBackgroundColor({ color: "#ef4444" });
      console.log(`[AutoRIS BG] ⚡ Có bản cập nhật Extension mới v${remoteVersion} (Hiện tại: v${currentVersion})!`);
    } else {
      chrome.action.setBadgeText({ text: "" });
    }

    return {
      checked: true,
      hasUpdate: hasNewUpdate,
      currentVersion,
      latestVersion: remoteVersion,
      downloadUrl: fullDownloadUrl,
      releaseNotes
    };
  } catch (err) {
    console.warn("[AutoRIS BG] Lỗi kiểm tra cập nhật Extension:", err);
    return { checked: false, error: err.message };
  }
}

// 2.5. Kiểm tra URL trang xem ảnh DICOM viewer (tránh phát sóng vào tab xem ảnh)
function isViewerUrl(url) {
  if (!url) return false;
  const lower = url.toLowerCase();
  return lower.includes("vrviewer") ||
         lower.includes("dicomviewer") ||
         lower.includes("dcmviewer") ||
         lower.includes("study/viewer") ||
         lower.includes("/ris/viewer") ||
         lower.includes("/viewer") ||
         lower.includes("viewer.") ||
         lower.includes("pacsviewer") ||
         lower.includes("webviewer") ||
         lower.includes("ohif") ||
         lower.includes("cornerstone") ||
         lower.includes("weasis");
}

// 3. Phát sóng kết quả dịch PACS Lung-RADS sang các tab RIS
function broadcastPACSToRISTabs(pacsReportText, timestamp, rawText = "") {
  chrome.tabs.query({}, (tabs) => {
    if (!tabs || tabs.length === 0) return;

    for (const tab of tabs) {
      if (!tab.url) continue;
      const url = tab.url.toLowerCase();
      if (isViewerUrl(url)) continue; // Bỏ qua tab DICOM viewer/vrViewer

      const isTarget = url.includes("192.168.50.105") ||
                       url.includes("benhviendaihocyhanoi.com") ||
                       url.includes("study/reading") ||
                       url.includes("/ris/") ||
                       url.includes("ris_") ||
                       url.includes("diagnosis");

      if (isTarget) {
        chrome.tabs.sendMessage(tab.id, {
          action: ACTIONS.AUTO_APPLY_PACS,
          report: pacsReportText,
          rawText: rawText,
          timestamp: timestamp
        }, () => {
          if (chrome.runtime.lastError) { /* ignore */ }
        });
      }
    }
  });
}

// 5. Lắng nghe yêu cầu từ Content Script (RIS & PACS) và Popup
chrome.runtime.onMessage.addListener((req, sender, sendResponse) => {
  // A. Mở trang Cài đặt (Options / Popup)
  if (req.action === ACTIONS.OPEN_OPTIONS) {
    chrome.runtime.openOptionsPage();
    sendResponse({ success: true });
    return false;
  }

  // A1. Kiểm tra cập nhật Extension
  if (req.action === ACTIONS.CHECK_EXTENSION_UPDATE || req.action === "CHECK_EXTENSION_UPDATE") {
    checkExtensionPackageUpdate(true).then(res => {
      sendResponse({ success: true, ...res });
    });
    return true;
  }

  // A2. Tự động tải bản cập nhật Extension
  if (req.action === ACTIONS.DOWNLOAD_EXTENSION_UPDATE || req.action === "DOWNLOAD_EXTENSION_UPDATE") {
    (async () => {
      const data = await chrome.storage.local.get([
        STORAGE_KEYS.EXTENSION_DOWNLOAD_URL,
        STORAGE_KEYS.SERVER_URL
      ]);
      const serverUrl = (data[STORAGE_KEYS.SERVER_URL] || DEFAULT_CONFIG.serverUrl).trim().replace(/\/+$/, "");
      const dlUrl = data[STORAGE_KEYS.EXTENSION_DOWNLOAD_URL] || `${serverUrl}/autoris-extension.zip`;
      const urlFileName = dlUrl.split("/").pop().split("?")[0] || "autoris-extension.zip";

      if (chrome.downloads && chrome.downloads.download) {
        chrome.downloads.download({
          url: dlUrl,
          filename: urlFileName,
          saveAs: true
        }, (downloadId) => {
          if (chrome.runtime.lastError) {
            chrome.tabs.create({ url: dlUrl });
          }
          sendResponse({ success: true, downloadId, url: dlUrl });
        });
      } else {
        chrome.tabs.create({ url: dlUrl });
        sendResponse({ success: true, url: dlUrl });
      }
    })();
    return true;
  }

  // B. Kiểm tra trạng thái máy chủ AutoRIS
  if (req.action === "CHECK_SERVER_STATUS") {
    const serverUrl = (req.serverUrl || DEFAULT_CONFIG.serverUrl).trim().replace(/\/+$/, "");
    fetch(`${serverUrl}/api/health`, { cache: "no-store" })
      .then(res => res.json())
      .then(data => sendResponse({ success: true, data }))
      .catch(err => sendResponse({ success: false, error: err.message }));
    return true;
  }

  // D. Tổng hợp PACS Chest CT Lung-RADS (Từ nút PACS F9)
  if (req.action === ACTIONS.SYNTHESIZE || req.action === ACTIONS.SYNTHESIZE_LUNG || (req.action === "SYNTHESIZE_REPORT" && req.payload?.rawText)) {
    const rawInputText = req.payload?.rawText || "";
    handlePACSSynthesizeReport(req.payload || {})
      .then((rawResult) => {
        const result = typeof sanitizeLungRADSReport === "function" ? sanitizeLungRADSReport(rawResult, rawInputText) : rawResult;
        const now = Date.now();
        chrome.storage.local.set({
          [STORAGE_KEYS.LAST_REPORT]: result,
          [STORAGE_KEYS.LAST_REPORT_TIME]: now,
          "lastRawInput": rawInputText
        });
        // Tự động phát sóng kết quả sang các tab RIS đang mở
        broadcastPACSToRISTabs(result, now, rawInputText);
        sendResponse({ success: true, data: result });
      })
      .catch((err) => {
        console.error("[AutoRIS BG] PACS synthesis error:", err);
        sendResponse({ success: false, error: err.message });
      });
    return true;
  }

  // D0. Kiểm tra kết nối AI từ Popup
  if (req.action === "TEST_AI_CONNECTION") {
    (async () => {
      const startTime = Date.now();
      try {
        const config = await chrome.storage.local.get([
          STORAGE_KEYS.CONNECTION_MODE,
          STORAGE_KEYS.AI_API_ENDPOINT,
          STORAGE_KEYS.AI_API_KEY,
          STORAGE_KEYS.AI_MODEL,
          STORAGE_KEYS.GOOGLE_KEYS_POOL,
          STORAGE_KEYS.SERVER_URL
        ]);

        const rawResult = await handlePACSSynthesizeReport({
          connectionMode: config[STORAGE_KEYS.CONNECTION_MODE] || DEFAULT_CONFIG.connectionMode,
          apiEndpoint: config[STORAGE_KEYS.AI_API_ENDPOINT] || DEFAULT_CONFIG.aiEndpoint,
          apiKey: config[STORAGE_KEYS.AI_API_KEY] || DEFAULT_CONFIG.aiKey,
          googleKeysPool: config[STORAGE_KEYS.GOOGLE_KEYS_POOL] || DEFAULT_CONFIG.googleKeysPool,
          preferredModel: config[STORAGE_KEYS.AI_MODEL] || DEFAULT_CONFIG.aiModel,
          systemPrompt: "Bạn là trợ lý kiểm tra kết nối hệ thống. Trả về đúng 1 câu ngắn: 'AutoRIS AI Connected'.",
          rawText: "Test ping",
          serverUrl: config[STORAGE_KEYS.SERVER_URL] || DEFAULT_CONFIG.serverUrl
        });

        const elapsed = Date.now() - startTime;
        sendResponse({ success: true, latencyMs: elapsed, preview: (rawResult || "").slice(0, 80) });
      } catch (err) {
        sendResponse({ success: false, error: err.message });
      }
    })();
    return true;
  }

  // D1. Phát sóng lại báo cáo PACS sang các tab RIS theo yêu cầu
  if (req.action === "BROADCAST_PACS") {
    const report = req.payload?.report;
    const rawText = req.payload?.rawText || "";
    const now = req.payload?.timestamp || Date.now();
    if (report) {
      broadcastPACSToRISTabs(report, now, rawText);
    }
    sendResponse({ success: true });
    return false;
  }

  // F. Lưu phản hồi / báo lỗi ca bệnh của bác sĩ lên server
  if (req.action === "SUBMIT_FEEDBACK") {
    handleFeedbackSubmission(req.payload || {})
      .then(result => sendResponse({ success: true, data: result }))
      .catch(err => {
        console.error("[AutoRIS BG] Feedback error:", err);
        sendResponse({ success: false, error: err.message });
      });
    return true;
  }

  // G. Cập nhật thủ công luật ClinicalSynthesizer từ Popup / Content
  if (req.action === "SYNC_SYNTHESIZER") {
    checkAndUpdateSynthesizerCode(true)
      .then(result => sendResponse({ success: true, data: result }))
      .catch(err => sendResponse({ success: false, error: err.message }));
    return true;
  }

  // H. Mở thẳng cửa sổ tìm nốt phổi uAI (app=3) từ RIS theo PID / Accession / StudyUID
  if (req.action === ACTIONS.OPEN_UAI_NODULE_VIEWER || req.action === "OPEN_UAI_NODULE_VIEWER") {
    handleOpenUaiNoduleViewer(req.payload || {})
      .then((data) => sendResponse({ success: true, data }))
      .catch((err) => {
        console.error("[AutoRIS BG] uAI quick-open error:", err);
        sendResponse({ success: false, error: err.message });
      });
    return true;
  }
});

// 5.2. Gọi API uAI nội bộ để tra cứu StudyUID & mở thẳng cửa sổ tìm nốt phổi (app=3)
async function fetchUaiStudyList(uaiBaseUrl, filterOverrides = {}) {
  const cleanBase = String(uaiBaseUrl || DEFAULT_CONFIG.uaiBaseUrl).trim().replace(/\/+$/, "");
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 10000);

  const body = {
    patientID: "",
    patientName: "",
    gender: 0,
    accessionNum: "",
    beginDate: "",
    endDate: "",
    updateBeginTime: "",
    updateEndTime: "",
    modality: "CT",
    calStatusIndex: 1,
    readStatus: 0,
    pageNumber: 0,
    pageSize: 20,
    label: "CT_LUNG",
    diseaseParam: null,
    diseaseParam1: null,
    sortBy: 0,
    updateTimeSortBy: 0,
    clientIp: null,
    sortDimension: 0,
    ...filterOverrides
  };

  try {
    const res = await fetch(`${cleanBase}/api/pa/new_study_list`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      cache: "no-store",
      body: JSON.stringify(body),
      signal: controller.signal
    });
    if (!res.ok) {
      throw new Error(`uAI tra cứu ca bệnh lỗi HTTP ${res.status}`);
    }
    const json = await res.json();
    if (Array.isArray(json?.data)) return json.data;
    if (Array.isArray(json?.data?.list)) return json.data.list;
    return [];
  } catch (err) {
    if (err.name === "AbortError") {
      throw new Error("Kết nối tới uAI vượt quá thời gian chờ (10s)");
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }
}

async function fetchUaiFirstImageInfo(uaiBaseUrl, studyUid) {
  const cleanBase = String(uaiBaseUrl || DEFAULT_CONFIG.uaiBaseUrl).trim().replace(/\/+$/, "");
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 8000);

  try {
    const res = await fetch(`${cleanBase}/api/v1/ct_lung/get_first_image_info`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      cache: "no-store",
      body: JSON.stringify({
        study_uid: studyUid,
        param_ip: "",
        param_user_id: "",
        param_mac: ""
      }),
      signal: controller.signal
    });
    if (!res.ok) return null;
    const json = await res.json();
    return json?.data || null;
  } catch (err) {
    console.warn("[AutoRIS BG] Không lấy được first_image_info từ uAI (vẫn mở StudyUID trực tiếp):", err.message);
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}

async function handleOpenUaiNoduleViewer(payload = {}) {
  const stored = await chrome.storage.local.get([STORAGE_KEYS.UAI_BASE_URL]);
  const uaiBaseUrl = String(payload.uaiBaseUrl || stored[STORAGE_KEYS.UAI_BASE_URL] || DEFAULT_CONFIG.uaiBaseUrl)
    .trim()
    .replace(/\/+$/, "");

  const pid = String(payload.pid || "").trim();
  const accessionNumber = String(payload.accessionNumber || "").trim();
  const directStudyUid = String(payload.studyUid || "").trim();

  if (!pid && !accessionNumber && !directStudyUid) {
    throw new Error("Không tìm thấy PID, mã chỉ định hoặc StudyUID trên RIS.");
  }

  let targetStudyUid = directStudyUid;
  let selectedStudy = null;
  let lastLookupErr = null;

  if (!targetStudyUid) {
    let studies = [];

    if (pid) {
      try {
        studies = await fetchUaiStudyList(uaiBaseUrl, {
          patientID: pid,
          label: "CT_LUNG",
          modality: "CT",
          calStatusIndex: 1
        });
      } catch (err) {
        lastLookupErr = err;
      }
    }

    if (studies.length === 0 && pid) {
      try {
        studies = await fetchUaiStudyList(uaiBaseUrl, {
          patientID: pid,
          label: "ALL",
          modality: "ALL",
          calStatusIndex: 0
        });
      } catch (err) {
        lastLookupErr = err;
      }
    }

    if (studies.length === 0 && accessionNumber) {
      try {
        studies = await fetchUaiStudyList(uaiBaseUrl, {
          accessionNum: accessionNumber,
          label: "ALL",
          modality: "ALL",
          calStatusIndex: 0
        });
      } catch (err) {
        lastLookupErr = err;
      }
    }

    if (studies.length === 0) {
      if (lastLookupErr) {
        throw new Error(`Không kết nối được uAI (${lastLookupErr.message})`);
      }
      throw new Error(`Không tìm thấy ca CT phổi trên uAI cho PID "${pid || accessionNumber}".`);
    }

    selectedStudy = selectBestUaiStudy(studies, { studyUid: directStudyUid, accessionNumber });
    targetStudyUid = String(selectedStudy?.study_uid || selectedStudy?.studyUid || "").trim();
    if (!targetStudyUid) {
      throw new Error(`Ca bệnh trên uAI không có StudyUID hợp lệ (PID "${pid || accessionNumber}").`);
    }
  }

  const firstImageInfo = await fetchUaiFirstImageInfo(uaiBaseUrl, targetStudyUid);
  const viewerUrl = buildUaiViewerUrl(uaiBaseUrl, targetStudyUid, firstImageInfo);
  if (!viewerUrl) {
    throw new Error("Không tạo được đường dẫn mở uAI-Viewer.");
  }

  const allTabs = await chrome.tabs.query({});
  const viewerPrefix = `${uaiBaseUrl.toLowerCase()}/index`;
  const existingTab = (allTabs || []).find(
    (t) => t.url && t.url.toLowerCase().startsWith(viewerPrefix)
  );

  let tabInfo = null;
  let reused = false;
  if (existingTab && existingTab.id) {
    tabInfo = await chrome.tabs.update(existingTab.id, { url: viewerUrl, active: true });
    if (existingTab.windowId) {
      await chrome.windows.update(existingTab.windowId, { focused: true }).catch(() => {});
    }
    reused = true;
  } else {
    tabInfo = await chrome.tabs.create({ url: viewerUrl, active: true });
  }

  return {
    viewerUrl,
    studyUid: targetStudyUid,
    patientId: selectedStudy?.patient_id || pid,
    patientName: selectedStudy?.patient_name || "",
    studyDate: selectedStudy?.study_date || "",
    studyDescription: selectedStudy?.study_description || "",
    reused,
    tabId: tabInfo?.id || null
  };
}

// 5.5. Gửi log phản hồi ca bệnh của bác sĩ lên server AutoRIS (VPS)
async function handleFeedbackSubmission(payload) {
  const config = await chrome.storage.local.get([STORAGE_KEYS.SERVER_URL, STORAGE_KEYS.API_TOKEN]);
  const serverUrl = (config[STORAGE_KEYS.SERVER_URL] || DEFAULT_CONFIG.serverUrl).trim().replace(/\/+$/, "");
  const token = (config[STORAGE_KEYS.API_TOKEN] || "").trim();

  const headers = { "Content-Type": "application/json" };
  if (token) {
    headers["X-Client-Token"] = token;
    headers["Authorization"] = `Bearer ${token}`;
  }

  const res = await fetch(`${serverUrl}/api/feedback/submit`, {
    method: "POST",
    headers,
    body: JSON.stringify(payload)
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Server lỗi HTTP ${res.status}: ${errText}`);
  }

  return await res.json();
}

// 5.5. Gọi Server Proxy (AutoRIS VPS Proxy - Bảo vệ API Key & Tích hợp Few-Shot)
async function callAutorisServerProxy(serverUrl, rawText, systemPrompt, preferredModel, timeoutMs = TIMING.PROXY_TIMEOUT_MS, externalSignal = null) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  const onAbort = () => controller.abort();
  if (externalSignal) {
    externalSignal.addEventListener("abort", onAbort, { once: true });
  }

  try {
    const config = await chrome.storage.local.get([STORAGE_KEYS.API_TOKEN]);
    const token = (config[STORAGE_KEYS.API_TOKEN] || "").trim();
    const cleanUrl = (serverUrl || DEFAULT_CONFIG.serverUrl).trim().replace(/\/+$/, "");

    const headers = { "Content-Type": "application/json" };
    if (token) {
      headers["X-Client-Token"] = token;
      headers["Authorization"] = `Bearer ${token}`;
    }

    const response = await fetch(`${cleanUrl}/api/ai/synthesize`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        rawText: rawText,
        systemPrompt: systemPrompt,
        preferredModel: preferredModel || DEFAULT_CONFIG.aiModel
      }),
      signal: controller.signal
    });

    clearTimeout(timeoutId);
    if (externalSignal) externalSignal.removeEventListener("abort", onAbort);

    if (!response.ok) {
      throw new Error(`Server proxy error: HTTP ${response.status}`);
    }

    const resJson = await response.json();
    if (resJson.status === "success" && resJson.data) {
      return resJson.data;
    }
    throw new Error(resJson.error || "Không nhận được dữ liệu hợp lệ từ Server Proxy");
  } catch (err) {
    clearTimeout(timeoutId);
    if (externalSignal) externalSignal.removeEventListener("abort", onAbort);
    throw err;
  }
}

// Biến đếm round-robin toàn cục cho các key Google Gemini Direct
let roundRobinGoogleKeyIndex = 0;

// 7. Xử lý gọi AI Synthesizer cho PACS Chest CT Lung-RADS (Server Proxy -> 9router -> Fallback Direct Google)
async function handlePACSSynthesizeReport(payload) {
  const { connectionMode, apiEndpoint, apiKey, googleKeysPool, preferredModel, systemPrompt, rawText, serverUrl } = payload;
  const mode = connectionMode || DEFAULT_CONFIG.connectionMode;

  const targetServerUrl = (serverUrl || DEFAULT_CONFIG.serverUrl).trim().replace(/\/+$/, "");
  const serverEndpoint = (apiEndpoint || DEFAULT_CONFIG.aiEndpoint).trim().replace(/\/+$/, "");
  const serverKey = apiKey || DEFAULT_CONFIG.aiKey;
  const activeGooglePool = (googleKeysPool && googleKeysPool.length > 0) ? googleKeysPool : DEFAULT_CONFIG.googleKeysPool;
  const activePrompt = systemPrompt || LUNG_RADS_SYSTEM_PROMPT;

  const abortController = new AbortController();
  let timeoutId = null;

  const totalTimeoutPromise = new Promise((_, reject) => {
    timeoutId = setTimeout(() => {
      abortController.abort();
      reject(new Error(`Tác vụ tổng hợp vượt quá thời gian tối đa (${TIMING.TOTAL_TIMEOUT_MS / 1000}s)`));
    }, TIMING.TOTAL_TIMEOUT_MS);
  });

  const executionPromise = (async () => {
    try {
      if (mode === "direct") {
        return await callGoogleGeminiDirect(activeGooglePool, preferredModel, activePrompt, `BÁO CÁO ĐẦU VÀO:
${rawText}`, 10000, abortController.signal);
      }
      if (mode === "server") {
        try {
          return await callAutorisServerProxy(targetServerUrl, rawText, activePrompt, preferredModel, TIMING.PROXY_TIMEOUT_MS, abortController.signal);
        } catch (proxyErr) {
          if (abortController.signal.aborted) throw proxyErr;
          console.warn("[AutoRIS BG] Server proxy lỗi, chuyển sang 9router trực tiếp:", proxyErr.message);
          return await callOpenAICompatibleServer(serverEndpoint, serverKey, preferredModel, activePrompt, `BÁO CÁO ĐẦU VÀO:
${rawText}`, TIMING.MODEL_TIMEOUT_MS, abortController.signal);
        }
      }
      // Chế độ "auto": Ưu tiên 9router qua Server Proxy -> nếu lỗi thử 9router trực tiếp -> nếu lỗi fallback Google Direct luân phiên 3 key
      try {
        return await callAutorisServerProxy(targetServerUrl, rawText, activePrompt, preferredModel, TIMING.PROXY_TIMEOUT_MS, abortController.signal);
      } catch (proxyErr) {
        if (abortController.signal.aborted) throw proxyErr;
        console.warn("[AutoRIS BG] Server Proxy lỗi, chuyển sang 9router trực tiếp...", proxyErr.message);
        try {
          return await callOpenAICompatibleServer(serverEndpoint, serverKey, preferredModel, activePrompt, `BÁO CÁO ĐẦU VÀO:
${rawText}`, TIMING.MODEL_TIMEOUT_MS, abortController.signal);
        } catch (routerErr) {
          if (abortController.signal.aborted) throw routerErr;
          console.warn("[AutoRIS BG] 9router gặp lỗi, tự động chuyển sang Google Direct luân phiên 3 key...", routerErr.message);
          return await callGoogleGeminiDirect(activeGooglePool, preferredModel, activePrompt, `BÁO CÁO ĐẦU VÀO:
${rawText}`, 10000, abortController.signal);
        }
      }
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }
  })();

  return await Promise.race([executionPromise, totalTimeoutPromise]);
}

// 8. Gọi 9router (OpenAI Compatible Format)
async function callOpenAICompatibleServer(endpoint, apiKey, preferredModel, systemPrompt, userPrompt, timeoutMs = TIMING.MODEL_TIMEOUT_MS, externalSignal = null) {
  const candidateModels = [
    preferredModel || DEFAULT_CONFIG.aiModel,
    "gemini-4-hydrogen",
    "gemini-3.5-flash-lite",
    "combo1"
  ];
  const models = Array.from(new Set(candidateModels.filter(Boolean)));

  const messages = [
    { role: "system", content: systemPrompt },
    { role: "user", content: userPrompt }
  ];

  let lastError = null;

  for (const model of models) {
    if (externalSignal && externalSignal.aborted) {
      throw new Error("Tác vụ đã bị hủy");
    }

    const perModelTimeout = model.includes("hydrogen") ? timeoutMs : Math.min(timeoutMs, TIMING.FALLBACK_TIMEOUT_MS);
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), perModelTimeout);

    const onAbort = () => controller.abort();
    if (externalSignal) {
      externalSignal.addEventListener("abort", onAbort, { once: true });
    }

    try {
      const response = await fetch(`${endpoint}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${apiKey}`
        },
        body: JSON.stringify({
          model: model,
          messages: messages,
          temperature: 0.1,
          stream: false
        }),
        signal: controller.signal
      });

      clearTimeout(timeoutId);
      if (externalSignal) externalSignal.removeEventListener("abort", onAbort);

      if (!response.ok) {
        const errData = await response.json().catch(() => ({}));
        const errMsg = errData.error?.message || errData.message || `HTTP ${response.status}`;
        if (response.status === 401 || response.status === 403) {
          throw Object.assign(new Error(errMsg), { fatal: true });
        }
        throw new Error(errMsg);
      }

      const rawBody = await response.text();
      let outputText = "";

      // Dọn dẹp token kết thúc [DONE] nếu có
      const cleanBody = rawBody.replace(/data:\s*\[DONE\]\s*$/i, "").trim();
      try {
        const data = JSON.parse(cleanBody);
        outputText = data.choices?.[0]?.message?.content?.trim() || "";
      } catch (parseErr) {
        if (rawBody.includes("data:")) {
          const chunks = rawBody.split(/(?:^|\n)data:\s*/);
          for (const chunk of chunks) {
            const trimmed = chunk.trim();
            if (trimmed && trimmed !== "[DONE]") {
              try {
                const data = JSON.parse(trimmed);
                outputText += data.choices?.[0]?.message?.content || data.choices?.[0]?.delta?.content || data.choices?.[0]?.text || "";
              } catch (e) {}
            }
          }
        }
      }

      if (!outputText && rawBody.includes('"content":')) {
        const m = rawBody.match(/"content"\s*:\s*"((?:[^"\\]|\\.)*)"/);
        if (m) {
          try {
            outputText = JSON.parse(`"${m[1]}"`);
          } catch (e) {
            outputText = m[1];
          }
        }
      }

      if (outputText && outputText.trim()) {
        return outputText.trim();
      }
      throw new Error("Phản hồi rỗng từ 9router");
    } catch (err) {
      clearTimeout(timeoutId);
      if (externalSignal) externalSignal.removeEventListener("abort", onAbort);
      if (err.fatal) throw err;
      lastError = err;
    }
  }

  throw lastError || new Error("Không thể kết nối tới Server AI");
}

// 9. Gọi trực tiếp Google Gemini API khi dự phòng (Luân phiên 3 key round-robin để giảm tải)
async function callGoogleGeminiDirect(keysPool, preferredModel, systemPrompt, userPrompt, timeoutMs = 10000, externalSignal = null) {
  let activeKeys = (keysPool && keysPool.length > 0) ? keysPool : null;
  if (!activeKeys || activeKeys.length === 0) {
    const stored = await chrome.storage.local.get([STORAGE_KEYS.GOOGLE_KEYS_POOL, STORAGE_KEYS.AI_API_KEY]);
    if (stored[STORAGE_KEYS.GOOGLE_KEYS_POOL] && Array.isArray(stored[STORAGE_KEYS.GOOGLE_KEYS_POOL]) && stored[STORAGE_KEYS.GOOGLE_KEYS_POOL].length > 0) {
      activeKeys = stored[STORAGE_KEYS.GOOGLE_KEYS_POOL].filter(k => typeof k === "string" && k.trim());
    } else if (stored[STORAGE_KEYS.AI_API_KEY] && stored[STORAGE_KEYS.AI_API_KEY].trim()) {
      activeKeys = [stored[STORAGE_KEYS.AI_API_KEY].trim()];
    }
  }

  if (!activeKeys || activeKeys.length === 0) {
    activeKeys = DEFAULT_CONFIG.googleKeysPool;
  }

  if (!activeKeys || activeKeys.length === 0) {
    throw new Error("Chưa có Google Gemini API Key. Vui lòng mở tiện ích AutoRIS trên thanh công cụ trình duyệt để nhập API Key của bạn.");
  }

  // Load balancing luân phiên các key round-robin: Key 1 -> Key 2 -> Key 3 -> Key 1
  const numKeys = activeKeys.length;
  const startIdx = roundRobinGoogleKeyIndex % numKeys;
  roundRobinGoogleKeyIndex = (roundRobinGoogleKeyIndex + 1) % numKeys;

  const rotatedKeys = [];
  for (let i = 0; i < numKeys; i++) {
    rotatedKeys.push(activeKeys[(startIdx + i) % numKeys]);
  }

  const candidateModels = [
    GOOGLE_MODEL_MAP[preferredModel] || "gemini-4-hydrogen",
    "gemini-4-hydrogen",
    "gemini-3.5-flash-lite"
  ];
  const models = Array.from(new Set(candidateModels.filter(Boolean)));
  const contents = [
    {
      role: "user",
      parts: [{ text: `${systemPrompt}

${userPrompt}` }]
    }
  ];

  let lastError = null;

  for (const model of models) {
    const perModelTimeout = model.includes("hydrogen") ? timeoutMs : Math.min(timeoutMs, TIMING.FALLBACK_TIMEOUT_MS);
    for (const apiKey of rotatedKeys) {
      if (externalSignal && externalSignal.aborted) {
        throw new Error("Tác vụ đã bị hủy");
      }

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), perModelTimeout);

      const onAbort = () => controller.abort();
      if (externalSignal) {
        externalSignal.addEventListener("abort", onAbort, { once: true });
      }

      try {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
        const response = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: contents,
            generationConfig: { temperature: 0.1 }
          }),
          signal: controller.signal
        });

        clearTimeout(timeoutId);
        if (externalSignal) externalSignal.removeEventListener("abort", onAbort);

        if (!response.ok) {
          const errData = await response.json().catch(() => ({}));
          const errMsg = errData.error?.message || `HTTP ${response.status}`;
          lastError = new Error(`Google API (${model}): ${errMsg}`);
          if (response.status === 400 || response.status === 403 || response.status === 429) {
            console.warn(`[AutoRIS BG] Google Key ...${apiKey.slice(-6)} gặp mã ${response.status}, tự động chuyển key kế tiếp...`);
            continue; // Thử key tiếp theo cho model này
          }
          break; // Chuyển sang model fallback
        }

        const data = await response.json();
        const candidate = data.candidates?.[0];
        const output = candidate?.content?.parts?.[0]?.text?.trim();
        if (output) {
          return output;
        }
        if (candidate?.finishReason === "SAFETY") {
          throw new Error("Google AI chặn do bộ lọc an toàn y tế");
        }
      } catch (err) {
        clearTimeout(timeoutId);
        if (externalSignal) externalSignal.removeEventListener("abort", onAbort);
        lastError = err;
        if (err.name === "AbortError") {
          console.warn(`[AutoRIS BG] Google Direct (${model}) timeout (${perModelTimeout}ms), chuyển nhanh sang model fallback...`);
          break;
        }
      }
    }
  }

  throw lastError || new Error("Không thể kết nối tới Google Gemini Trực tiếp sau khi đã thử tất cả các key luân phiên");
}
