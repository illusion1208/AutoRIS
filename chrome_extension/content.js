// content.js - PACS Lung-RADS v2026 Translator (F9) & RIS Auto-Fill
(() => {
  "use strict";

  const BUTTON_CONTAINER_ID = "pacs-reporter-container";
  const BUTTON_ID = "pacs-translate-copy-btn";
  const SETTINGS_BTN_ID = "pacs-settings-btn";
  const MODAL_ID = "pacs-settings-modal";
  const TOAST_ID = "autoris-translate-toast";

  let lastInputText = "";
  let lastCanonicalReport = "";
  let lastSynthesizedReport = "";
  let lastAppliedReportTime = 0;
  let observerTimer = null;
  let toastTimeout = null;
  const undoStack = [];

  // Định danh duy nhất cho từng Tab RIS đang mở (để phân biệt khi mở nhiều tab cùng lúc)
  const TAB_INSTANCE_ID = "tab_" + Date.now() + "_" + Math.random().toString(36).substring(2, 8);
  let userExplicitlyUnchecked = false;

  // =========================================================================
  // 0. BỘ KẾT NỐI SANDBOX CLINICAL SYNTHESIZER (TẢI LUẬT ĐỘNG TỪ VPS)
  // =========================================================================
  const SynthesizerBridge = {
    iframe: null,
    isReady: false,
    pending: new Map(),
    currentVersion: 0,
    initStarted: false,

    init() {
      if (this.initStarted) return;
      this.initStarted = true;

      const ensureIframe = () => {
        if (this.iframe || !document.body) return;
        this.iframe = document.createElement("iframe");
        this.iframe.id = "autoris-synthesizer-sandbox";
        this.iframe.src = chrome.runtime.getURL("sandbox.html");
        this.iframe.style.position = "absolute";
        this.iframe.style.top = "-9999px";
        this.iframe.style.left = "-9999px";
        this.iframe.style.width = "1px";
        this.iframe.style.height = "1px";
        this.iframe.style.border = "none";
        document.body.appendChild(this.iframe);

        this.iframe.onload = async () => {
          this.isReady = true;
          console.log("[AutoRIS Content] Synthesizer Sandbox loaded.");
          try {
            const stored = await chrome.storage.local.get([
              STORAGE_KEYS.SYNTHESIZER_CODE,
              STORAGE_KEYS.SYNTHESIZER_VERSION
            ]);
            if (stored[STORAGE_KEYS.SYNTHESIZER_CODE]) {
              await this.updateCode(
                stored[STORAGE_KEYS.SYNTHESIZER_CODE],
                stored[STORAGE_KEYS.SYNTHESIZER_VERSION]
              );
            }
          } catch (e) {
            console.warn("[AutoRIS Content] Lỗi khởi tạo code Sandbox:", e);
          }
        };
      };

      if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", ensureIframe, { once: true });
      } else {
        ensureIframe();
      }

      window.addEventListener("message", (event) => {
        const data = event.data;
        if (!data || !data.id) return;

        if (this.pending.has(data.id)) {
          const { resolve, reject, timer } = this.pending.get(data.id);
          clearTimeout(timer);
          this.pending.delete(data.id);

          if (data.success) {
            resolve(data.result);
          } else {
            reject(new Error(data.error || "Lỗi thực thi Sandbox"));
          }
        }
      });

      if (chrome.storage && chrome.storage.onChanged) {
        chrome.storage.onChanged.addListener((changes, area) => {
          if (area === "local" && changes[STORAGE_KEYS.SYNTHESIZER_CODE]) {
            const newCode = changes[STORAGE_KEYS.SYNTHESIZER_CODE].newValue;
            const newVer = changes[STORAGE_KEYS.SYNTHESIZER_VERSION]?.newValue || Date.now();
            if (newCode) {
              this.updateCode(newCode, newVer)
                .then(() => {
                  showToast("⚡ Đã cập nhật luật mô tả lâm sàng mới từ VPS!");
                })
                .catch(err => {
                  console.error("[AutoRIS Content] Lỗi cập nhật code từ storage:", err);
                });
            }
          }
        });
      }
    },

    updateCode(code, version) {
      return new Promise((resolve, reject) => {
        if (!this.iframe || !this.iframe.contentWindow) {
          return reject(new Error("Sandbox iframe chưa sẵn sàng"));
        }
        const id = "upd_" + Math.random().toString(36).slice(2) + "_" + Date.now();
        const timer = setTimeout(() => {
          this.pending.delete(id);
          reject(new Error("Timeout cập nhật code Sandbox"));
        }, 3000);

        this.pending.set(id, {
          resolve: () => {
            this.currentVersion = version;
            console.log(`[AutoRIS Content] ⚡ Sandbox đã nạp luật mới (v${version})!`);
            resolve(true);
          },
          reject,
          timer
        });

        this.iframe.contentWindow.postMessage({
          action: "UPDATE_CODE",
          id,
          code,
          version
        }, "*");
      });
    },

    invoke(method, args = []) {
      return new Promise((resolve, reject) => {
        if (!this.isReady || !this.iframe || !this.iframe.contentWindow) {
          if (window.ClinicalSynthesizer && typeof window.ClinicalSynthesizer[method] === "function") {
            try {
              const res = window.ClinicalSynthesizer[method](...args);
              return resolve(res);
            } catch (e) {
              return reject(e);
            }
          }
          return reject(new Error("Sandbox chưa sẵn sàng và không có fallback local"));
        }

        const id = "inv_" + Math.random().toString(36).slice(2) + "_" + Date.now();
        const timer = setTimeout(() => {
          this.pending.delete(id);
          if (window.ClinicalSynthesizer && typeof window.ClinicalSynthesizer[method] === "function") {
            try {
              const res = window.ClinicalSynthesizer[method](...args);
              return resolve(res);
            } catch (e) {
              return reject(e);
            }
          }
          reject(new Error(`Timeout gọi ${method} từ Sandbox`));
        }, 4000);

        this.pending.set(id, { resolve, reject, timer });

        this.iframe.contentWindow.postMessage({
          action: "INVOKE",
          id,
          method,
          args
        }, "*");
      });
    },

    cleanFillerWords(text) {
      return this.invoke("cleanFillerWords", [text]);
    },
    parseEditorSections(rawText) {
      return this.invoke("parseEditorSections", [rawText]);
    },
    isSecretaryCommand(cleanDictation) {
      return this.invoke("isSecretaryCommand", [cleanDictation]);
    },
    executeSecretaryCommand(currentMota, currentKetluan, cleanDictation) {
      return this.invoke("executeSecretaryCommand", [currentMota, currentKetluan, cleanDictation]);
    },
    synthesize(currentMota, currentKetluan, cleanDictation, useSmartSynthesize) {
      return this.invoke("synthesize", [currentMota, currentKetluan, cleanDictation, useSmartSynthesize]);
    },
    localDeterministicFallback(currentMota, currentKetluan, cleanDictation) {
      return this.invoke("localDeterministicFallback", [currentMota, currentKetluan, cleanDictation]);
    },
    async sanitizeLungRADSReport(reportText, rawText = "") {
      try {
        const res = await this.invoke("sanitizeLungRADSReport", [reportText, rawText]);
        if (res && typeof res === "string") return res;
      } catch (e) {
        // Fallback local
      }
      return (typeof sanitizeLungRADSReport === "function")
        ? sanitizeLungRADSReport(reportText, rawText)
        : reportText;
    }
  };
  const SandboxBridge = SynthesizerBridge;

  // =========================================================================
  // 1. NHẬN DIỆN TRANG WEB & BẢO VỆ PHẠM VI (GATE CHECKS)
  // =========================================================================
  function isViewerPage(urlStr) {
    const url = (urlStr || window.location.href).toLowerCase();
    return url.includes("vrviewer") ||
           url.includes("dicomviewer") ||
           url.includes("dcmviewer") ||
           url.includes("study/viewer") ||
           url.includes("/ris/viewer") ||
           url.includes("/viewer") ||
           url.includes("viewer.") ||
           url.includes("pacsviewer") ||
           url.includes("webviewer") ||
           url.includes("ohif") ||
           url.includes("cornerstone") ||
           url.includes("weasis");
  }

  function isRISPage() {
    if (isViewerPage()) {
      return false;
    }
    const url = window.location.href.toLowerCase();
    return url.includes("192.168.50.105") ||
           url.includes("benhviendaihocyhanoi.com") ||
           url.includes("study/reading") ||
           url.includes("/ris/") ||
           url.includes("ris_") ||
           !!document.querySelector(".text-diagnosis, #txt-mota, #txt-ketluan, div[id^='txt-']");
  }

  function isPACSPage() {
    const url = window.location.href.toLowerCase();
    return url.includes("192.168.50.110") ||
           url.includes("30979") ||
           !!document.getElementById("uai_report_ex");
  }

  // Dừng ngay lập tức nếu không phải trang RIS và không phải trang PACS (hoặc nếu là trang xem ảnh DICOM viewer)
  if (!isRISPage() && !isPACSPage()) {
    return;
  }

  function isExtensionValid() {
    try {
      return !!(typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.id);
    } catch (e) {
      return false;
    }
  }

  function escapeHTML(str) {
    if (!str) return "";
    return str.replace(/[&<>'"]/g, tag => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;"
    }[tag] || tag));
  }

  async function getCompactNoduleSizeSetting() {
    try {
      if (!isExtensionValid()) return !!DEFAULT_CONFIG.compactNoduleSize;
      const stored = await chrome.storage.local.get([STORAGE_KEYS.COMPACT_NODULE_SIZE]);
      return stored[STORAGE_KEYS.COMPACT_NODULE_SIZE] !== undefined
        ? !!stored[STORAGE_KEYS.COMPACT_NODULE_SIZE]
        : !!DEFAULT_CONFIG.compactNoduleSize;
    } catch (e) {
      return !!DEFAULT_CONFIG.compactNoduleSize;
    }
  }

  function formatLungReportOutput(canonicalReport, compactMode) {
    if (!canonicalReport) return canonicalReport;
    if (compactMode && typeof stripMeanDiameterFromReport === "function") {
      return stripMeanDiameterFromReport(canonicalReport);
    }
    return canonicalReport;
  }

  // =========================================================================
  // 2. TÌM KIẾM EDITOR TRÊN RIS & PACS
  // =========================================================================
  const RIS_SELECTORS = [
    "div[contenteditable='true'].text-diagnosis",
    "div.text-diagnosis[contenteditable='true']",
    "div[id^='txt-'][contenteditable='true']",
    ".text-diagnosis[contenteditable='true']",
    ".text-diagnosis",
    "textarea.text-diagnosis",
    "div.cke_editable[contenteditable='true']",
    "body.cke_editable[contenteditable='true']",
    "div.note-editable[contenteditable='true']",
    "div[contenteditable='true']",
    "textarea"
  ];

  function findRISEditor() {
    const active = document.activeElement;
    if (active && (active.isContentEditable || active.tagName === "TEXTAREA" || (active.tagName === "INPUT" && active.type === "text"))) {
      return active;
    }

    for (const sel of RIS_SELECTORS) {
      const el = document.querySelector(sel);
      if (el && isElementVisible(el)) return el;
    }

    try {
      const iframes = document.querySelectorAll("iframe, frame");
      for (const iframe of iframes) {
        try {
          const doc = iframe.contentDocument || iframe.contentWindow?.document;
          if (doc) {
            for (const sel of RIS_SELECTORS) {
              const el = doc.querySelector(sel);
              if (el && isElementVisible(el)) return el;
            }
          }
        } catch (e) {}
      }
    } catch (e) {}

    return null;
  }

  function findSeparateFields() {
    const motaSelectors = ["#txt-mota", "#mota", "[name*='mota']", "[name*='mo_ta']", ".mo-ta"];
    const ketluanSelectors = ["#txt-ketluan", "#ketluan", "[name*='ketluan']", "[name*='ket_luan']", ".ket-luan"];

    let motaEl = null;
    let ketluanEl = null;

    for (const s of motaSelectors) {
      const el = document.querySelector(s);
      if (el && isElementVisible(el)) { motaEl = el; break; }
    }
    for (const s of ketluanSelectors) {
      const el = document.querySelector(s);
      if (el && isElementVisible(el)) { ketluanEl = el; break; }
    }

    if (motaEl || ketluanEl) {
      return { motaEl, ketluanEl };
    }
    return null;
  }

  function findPACSElement() {
    const pacsSelectors = ["#uai_report_ex", "div[contenteditable='true']"];
    for (const sel of pacsSelectors) {
      const el = document.querySelector(sel);
      if (el) return el;
    }
    return null;
  }

  function isElementVisible(el) {
    if (!el) return false;
    const style = window.getComputedStyle(el);
    return style.display !== "none" && style.visibility !== "hidden" && style.opacity !== "0";
  }

  function getElementText(el) {
    if (!el) return "";
    const isCE = el.isContentEditable || el.getAttribute("contenteditable") === "true";
    if (isCE) {
      return (el.innerText || el.textContent || "").normalize("NFC");
    }
    return (el.value || "").normalize("NFC");
  }

  function triggerInputEvents(el) {
    if (!el) return;
    try {
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    } catch (e) {}
  }

  function highlightElement(el) {
    if (!el) return;
    el.classList.add("autoris-highlight-pulse");
    setTimeout(() => el.classList.remove("autoris-highlight-pulse"), 2000);
  }

  // =========================================================================
  // 3. THAY THẾ PHẪU THUẬT (SURGICAL DOM REPLACEMENT) CHO RIS EDITOR
  // =========================================================================

  /**
   * Thay thế phẫu thuật cho ca ngực CT Lung-RADS v2026 (Từ PACS sang RIS)
   * CHỈ sửa: Phổi phải, Phổi trái và Kết luận. Mọi cơ quan khác giữ nguyên.
   */
  function applySynthesizedReportToRISEditor(editorEl, aiResult) {
    if (!editorEl || !aiResult) return false;

    lastSynthesizedReport = aiResult;
    saveUndoSnapshot(null, null, editorEl);

    const isCE = editorEl.isContentEditable || editorEl.getAttribute("contenteditable") === "true";
    const isInput = editorEl.tagName === "TEXTAREA" || editorEl.tagName === "INPUT";
    const normalizedAiText = aiResult.normalize("NFC");

    const lines = normalizedAiText.split("\n").map(l => l.trim()).filter(Boolean);
    let rawRightLungLines = [];
    let rawLeftLungLines = [];
    let rawConclusionLines = [];
    let currentSection = "";

    for (const line of lines) {
      if (/^(?:KỸ\s*THUẬT|MÔ\s*TẢ|Người\s*ký|Kỹ\s*thuật\s*viên)\b/i.test(line) ||
          /^(?:--|—|-)\s*(?:Trung\s+thất|Không\s+thấy\s+tràn\s+khí|Màng\s+phổi|Xương\s+và\s+phần\s+mềm|Động\s+mạch\s+vành|Động\s+mạch\s+chủ|Tuyến\s+thượng\s+thận)/i.test(line)) {
        if (currentSection !== "conclusion") {
          currentSection = "other";
        }
        continue;
      }
      if (/^(?:--|—|-)?\s*Phổi\s*phải\s*:/i.test(line)) {
        currentSection = "right";
        rawRightLungLines.push(line.replace(/\s*(?:--|—)\s*(?:Trung\s+thất|Không\s+thấy\s+tràn\s+khí|Xương\s+và\s+phần\s+mềm|Động\s+mạch)[\s\S]*$/i, ""));
      } else if (/^(?:--|—|-)?\s*Phổi\s*trái\s*:/i.test(line)) {
        currentSection = "left";
        rawLeftLungLines.push(line.replace(/\s*(?:--|—)\s*(?:Trung\s+thất|Không\s+thấy\s+tràn\s+khí|Xương\s+và\s+phần\s+mềm|Động\s+mạch)[\s\S]*$/i, ""));
      } else if (/^(?:--|—|-)?\s*Kết\s*luận\s*:/i.test(line)) {
        currentSection = "conclusion";
        const afterColon = line.replace(/^(?:--|—|-)?\s*Kết\s*luận\s*:\s*/i, "").trim();
        if (afterColon) rawConclusionLines.push(afterColon);
      } else if (currentSection === "right") {
        rawRightLungLines.push(line);
      } else if (currentSection === "left") {
        rawLeftLungLines.push(line);
      } else if (currentSection === "conclusion") {
        rawConclusionLines.push(line);
      }
    }

    const LUNG_INTERSTITIAL_SUFFIX = "Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.";

    function ensureInterstitialSuffix(lungLine) {
      if (!lungLine || !lungLine.trim()) return lungLine;
      let text = lungLine.trim();
      if (/dày\s+tổ\s+chức\s+kẽ|giãn\s+phế\s+quản/i.test(text)) {
        return text;
      }
      text = text.replace(/[.,\s]+$/, "");
      return `${text}. ${LUNG_INTERSTITIAL_SUFFIX}`;
    }

    const rawRightLung = ensureInterstitialSuffix(rawRightLungLines.join(" ").trim());
    const rawLeftLung = ensureInterstitialSuffix(rawLeftLungLines.join(" ").trim());
    const rawConclusion = (typeof sanitizeLungRADSConclusion === "function")
      ? sanitizeLungRADSConclusion(rawConclusionLines.join(" ").trim())
      : rawConclusionLines.join(" ").trim();
    const htmlConclusion = escapeHTML(rawConclusion);

    let modified = false;

    if (isCE) {
      let html = editorEl.innerHTML.normalize("NFC");
      const footerIdx = html.search(/(?:<h1\b|<table\b)/i);
      let bodyHTML = footerIdx !== -1 ? html.slice(0, footerIdx) : html;
      const footerHTML = footerIdx !== -1 ? html.slice(footerIdx) : "";

      // 1. Phổi phải
      if (rawRightLung) {
        const rightRegex = /(?:\s*<(?:b\b|strong\b|span\b)[^>]*>)?\s*(?:--|—|-)?\s*(?:<\/(?:b\b|strong\b|span\b)>\s*)?(?:<(?:b\b|strong\b|span\b)[^>]*>\s*)?Phổi\s*phải\s*(?:<\/(?:b\b|strong\b|span\b)>\s*)?:\s*(?:<\/(?:b\b|strong\b|span\b)>\s*)?[^<\n\r]*(?:<(?!br\b|\/p\b|\/div\b)[^>]*>[^<\n\r]*)*(?=(?:<br\s*\/?>|<\/p>|<\/div>|\n|$))/i;
        if (rightRegex.test(bodyHTML)) {
          bodyHTML = bodyHTML.replace(rightRegex, (m) => {
            const hasStrong = /<(?:strong|b)\b/i.test(m);
            const prefix = hasStrong ? "-- <strong>Phổi phải:</strong> " : "-- Phổi phải: ";
            const findingOnly = rawRightLung.replace(/^(?:--|—|-)?\s*Phổi\s*phải\s*:\s*/i, "").trim();
            return `${prefix}${escapeHTML(findingOnly)}`;
          });
          modified = true;
        }
      }

      // 2. Phổi trái
      if (rawLeftLung) {
        const leftRegex = /(?:\s*<(?:b\b|strong\b|span\b)[^>]*>)?\s*(?:--|—|-)?\s*(?:<\/(?:b\b|strong\b|span\b)>\s*)?(?:<(?:b\b|strong\b|span\b)[^>]*>\s*)?Phổi\s*trái\s*(?:<\/(?:b\b|strong\b|span\b)>\s*)?:\s*(?:<\/(?:b\b|strong\b|span\b)>\s*)?[^<\n\r]*(?:<(?!br\b|\/p\b|\/div\b)[^>]*>[^<\n\r]*)*(?=(?:<br\s*\/?>|<\/p>|<\/div>|\n|$))/i;
        if (leftRegex.test(bodyHTML)) {
          bodyHTML = bodyHTML.replace(leftRegex, (m) => {
            const hasStrong = /<(?:strong|b)\b/i.test(m);
            const prefix = hasStrong ? "-- <strong>Phổi trái:</strong> " : "-- Phổi trái: ";
            const findingOnly = rawLeftLung.replace(/^(?:--|—|-)?\s*Phổi\s*trái\s*:\s*/i, "").trim();
            return `${prefix}${escapeHTML(findingOnly)}`;
          });
          modified = true;
        }
      }

      // 3. Kết luận
      if (htmlConclusion) {
        const klRegex = /((?:<p\b[^>]*>)?\s*(?:<strong>|<b>)?\s*KẾT\s*LUẬN\s*(?:<\/strong>|<\/b>)?\s*:\s*(?:<\/strong>|<\/b>)?\s*(?:<\/p>)?\s*(?:<br\s*\/?>|\s*|\n)*)[\s\S]*/i;
        if (klRegex.test(bodyHTML)) {
          bodyHTML = bodyHTML.replace(klRegex, (_, p1) => {
            const cleanP1 = p1.replace(/(?:<br\s*\/?>|\s)+$/i, "");
            return `${cleanP1}<br>${htmlConclusion}<br><br>`;
          });
          modified = true;
        } else {
          bodyHTML += `<br><br><strong>KẾT LUẬN:</strong><br>${htmlConclusion}<br><br>`;
          modified = true;
        }
      }

      if (modified) {
        editorEl.innerHTML = bodyHTML + footerHTML;
      }
    } else if (isInput) {
      let text = (editorEl.value || "").normalize("NFC");
      if (rawRightLung) {
        const rExp = /(?:--|—|-)?\s*Phổi\s*phải\s*:[^\n]*/i;
        if (rExp.test(text)) {
          const findingOnly = rawRightLung.replace(/^(?:--|—|-)?\s*Phổi\s*phải\s*:\s*/i, "").trim();
          text = text.replace(rExp, () => `-- Phổi phải: ${findingOnly}`);
          modified = true;
        }
      }
      if (rawLeftLung) {
        const lExp = /(?:--|—|-)?\s*Phổi\s*trái\s*:[^\n]*/i;
        if (lExp.test(text)) {
          const findingOnly = rawLeftLung.replace(/^(?:--|—|-)?\s*Phổi\s*trái\s*:\s*/i, "").trim();
          text = text.replace(lExp, () => `-- Phổi trái: ${findingOnly}`);
          modified = true;
        }
      }
      if (rawConclusion) {
        const klExp = /((?:--|—|-)?\s*KẾT\s*LUẬN\s*:\s*\n?)[\s\S]*/i;
        if (klExp.test(text)) {
          text = text.replace(klExp, (_, p1) => `${p1}${rawConclusion}`);
          modified = true;
        } else {
          text += `\n\nKẾT LUẬN:\n${rawConclusion}`;
          modified = true;
        }
      }
      if (modified) {
        editorEl.value = text;
      }
    }

    if (modified) {
      triggerInputEvents(editorEl);
      highlightElement(editorEl);
      showToast("✅ Đã tự động cập nhật kết quả Lung-RADS từ PACS vào Editor RIS!");
      return true;
    }
    return false;
  }

  // Helper trích xuất tiêu đề chỉ định y khoa từ DOM RIS
  function extractRISServiceTitle() {
    try {
      const selectors = [
        "#lbl-dichvu", "#txt-service-name", ".patient-study-desc", "td.service-title",
        "[id*='dich_vu']", "[id*='dichvu']", "[class*='service-name']", "[class*='study-desc']",
        ".study-description", "#serviceName", "#tenDichVu", ".header-service-title"
      ];
      for (const sel of selectors) {
        const el = document.querySelector(sel);
        if (el) {
          const text = (el.innerText || el.value || "").trim();
          if (text) return text;
        }
      }
    } catch (e) {
      // Ignored
    }
    return "";
  }

  // Helper trích xuất định danh ca bệnh / bệnh nhân hiện tại trên RIS SPA (chống nhiễm chéo)
  function getRISStudyFingerprint() {
    try {
      const idSelectors = [
        "#lbl-mabenhnhan", "#txt-patient-id", ".patient-id", "[id*='ma_bn']", "[id*='mabn']",
        "[class*='patient-code']", "#lbl-tenbenhnhan", ".patient-name", "[id*='hoten']",
        "[id*='ho_ten']", "#patientName", ".accession-number", "[id*='accession']",
        "[id*='so_phieu']", "[id*='sophieu']", ".study-id", "#txtMaYTe", "#txtHoTen",
        ".patient-info", "#patientInfo"
      ];
      let pId = "";
      for (const sel of idSelectors) {
        const el = document.querySelector(sel);
        if (el) {
          const val = (el.innerText || el.value || "").trim();
          if (val) pId += `|${val}`;
        }
      }

      const serviceTitle = extractRISServiceTitle();
      const editor = findRISEditor();
      const sep = findSeparateFields();
      let editorBaselineHash = "";
      if (editor) {
        const txt = getElementText(editor);
        editorBaselineHash = `${txt.length}_${txt.slice(0, 30)}`;
      } else if (sep) {
        const mt = sep.motaEl ? getElementText(sep.motaEl) : "";
        const kl = sep.ketluanEl ? getElementText(sep.ketluanEl) : "";
        editorBaselineHash = `${mt.length}_${mt.slice(0, 20)}_${kl.length}`;
      }

      return {
        patientId: pId || "UNKNOWN_PATIENT",
        serviceTitle: serviceTitle || "",
        editorBaselineHash: editorBaselineHash,
        timestamp: Date.now()
      };
    } catch (e) {
      return { patientId: "UNKNOWN_PATIENT", serviceTitle: "", editorBaselineHash: "", timestamp: Date.now() };
    }
  }

  function isStudyMatching(fp1, fp2) {
    if (!fp1 || !fp2) return true;
    if (fp1.patientId !== "UNKNOWN_PATIENT" && fp2.patientId !== "UNKNOWN_PATIENT") {
      return fp1.patientId === fp2.patientId;
    }
    if (fp1.serviceTitle && fp2.serviceTitle && fp1.serviceTitle !== fp2.serviceTitle) {
      return false;
    }
    return true;
  }

  // Helper trích xuất PID, Accession Number & StudyUID từ trang RIS (đa tầng + iframe same-origin)
  function normalizeCandidatePid(raw) {
    if (!raw) return "";
    const txt = String(raw).trim();
    if (!txt) return "";
    // Ưu tiên chuỗi số thuần 6-14 chữ số (PID phổ biến trên RIS)
    const digitMatch = txt.match(/\b(\d{6,14})\b/);
    if (digitMatch) return digitMatch[1];
    // Hỗ trợ mã chữ+số ngắn không chứa khoảng trắng
    const alphaNumMatch = txt.match(/^([A-Z0-9][A-Z0-9_-]{5,15})$/i);
    if (alphaNumMatch && /\d{4,}/.test(alphaNumMatch[1])) return alphaNumMatch[1];
    return "";
  }

  function normalizeCandidateAccession(raw) {
    if (!raw) return "";
    const txt = String(raw).trim();
    if (!txt) return "";
    const m = txt.match(/\b([A-Z0-9_-]{5,20})\b/i);
    if (m && /\d{4,}/.test(m[1])) return m[1];
    return "";
  }

  function normalizeCandidateStudyUid(raw) {
    if (!raw) return "";
    const txt = String(raw).trim();
    const m = txt.match(/\b(1\.2\.[0-9]+(?:\.[0-9]+){3,})\b/);
    return m ? m[1] : "";
  }

  function extractIdsFromDocument(doc, win) {
    let pid = "";
    let accessionNumber = "";
    let studyUid = "";
    let pidSource = "";

    if (!doc) return { pid, accessionNumber, studyUid, pidSource };

    // 1. URL query params (nếu có)
    try {
      const href = win?.location?.href || "";
      if (href) {
        const uidFromUrl = href.match(/[?&](?:studyuid|study_uid|studyinstanceuid)=([^&#]+)/i);
        if (uidFromUrl) {
          studyUid = normalizeCandidateStudyUid(decodeURIComponent(uidFromUrl[1]));
        }
        const pidFromUrl = href.match(/[?&](?:patientid|patient_id|pid|mabn|ma_bn)=([^&#]+)/i);
        if (pidFromUrl && !pid) {
          const cand = normalizeCandidatePid(decodeURIComponent(pidFromUrl[1]));
          if (cand) { pid = cand; pidSource = "url"; }
        }
        const accFromUrl = href.match(/[?&](?:accessionnumber|accessionnum|accession_num|accession|sophieu|so_phieu)=([^&#]+)/i);
        if (accFromUrl && !accessionNumber) {
          accessionNumber = normalizeCandidateAccession(decodeURIComponent(accFromUrl[1]));
        }
      }
    } catch (e) {}

    // 2. Đoạn text bác sĩ đang bôi đen (ưu tiên cao nhất cho PID)
    try {
      const selected = win?.getSelection ? String(win.getSelection() || "").trim() : "";
      if (selected) {
        const selUid = normalizeCandidateStudyUid(selected);
        if (selUid && !studyUid) studyUid = selUid;
        const selPid = normalizeCandidatePid(selected);
        if (selPid) { pid = selPid; pidSource = "selection"; }
      }
    } catch (e) {}

    // 3. StudyUID trực tiếp trong link vrViewer / StudyUID hoặc data-* attribute
    if (!studyUid) {
      try {
        const uidEls = doc.querySelectorAll(
          "a[href*='vrViewer'], a[href*='vrviewer'], a[href*='StudyUID'], a[href*='studyUid'], a[href*='study_uid'], [data-study-uid], [data-studyuid], [data-study_uid]"
        );
        for (const el of uidEls) {
          const raw = el.getAttribute?.("data-study-uid") ||
                      el.getAttribute?.("data-studyuid") ||
                      el.getAttribute?.("data-study_uid") ||
                      el.getAttribute?.("href") || "";
          const found = normalizeCandidateStudyUid(raw);
          if (found) { studyUid = found; break; }
        }
      } catch (e) {}
    }

    // 4. Selector PID rõ ràng trên RIS
    if (!pid) {
      const pidSelectors = [
        "#lbl-mabenhnhan", "#txt-patient-id", "#patientId", "#patientID", "#pid",
        "#txtMaYTe", "#maYTe", "#maBenhNhan", ".patient-id", ".patient-code", ".pid",
        "[id*='ma_bn' i]", "[id*='mabn' i]", "[id*='patient_id' i]", "[id*='patientid' i]",
        "[name*='patientId' i]", "[name*='patient_id' i]", "[name*='pid' i]",
        "[data-patient-id]", "[data-pid]"
      ];
      for (const sel of pidSelectors) {
        try {
          const els = doc.querySelectorAll(sel);
          for (const el of els) {
            const raw = el.getAttribute?.("data-patient-id") ||
                        el.getAttribute?.("data-pid") ||
                        el.value ||
                        el.innerText ||
                        el.textContent || "";
            const cand = normalizeCandidatePid(raw);
            if (cand) { pid = cand; pidSource = "selector"; break; }
          }
          if (pid) break;
        } catch (e) {}
      }
    }

    // 5. Quét nhãn - giá trị kề cạnh (label-sibling DOM scan) cho PID & Accession
    const pidLabelRegex = /^(?:PID|Mã\s*BN|Mã\s*bệnh\s*nhân|Mã\s*y\s*tế|Patient\s*ID)\s*:?\s*(.*)$/i;
    const accLabelRegex = /^(?:Accession(?:\s*No\.?|\s*Number)?|Acc(?:\s*No\.?)?|Mã\s*chỉ\s*định|Số\s*phiếu)\s*:?\s*(.*)$/i;
    if (!pid || !accessionNumber) {
      try {
        const labelEls = doc.querySelectorAll("label, th, dt, span, div, td, b, strong");
        for (const el of labelEls) {
          const txt = (el.innerText || el.textContent || "").trim();
          if (!txt || txt.length > 80) continue;

          if (!pid) {
            const pm = txt.match(pidLabelRegex);
            if (pm) {
              let cand = normalizeCandidatePid(pm[1]);
              if (!cand && el.nextElementSibling) {
                cand = normalizeCandidatePid(el.nextElementSibling.value || el.nextElementSibling.innerText || el.nextElementSibling.textContent);
              }
              if (!cand && el.parentElement?.nextElementSibling) {
                cand = normalizeCandidatePid(el.parentElement.nextElementSibling.value || el.parentElement.nextElementSibling.innerText || el.parentElement.nextElementSibling.textContent);
              }
              if (cand) { pid = cand; pidSource = "label"; }
            }
          }

          if (!accessionNumber) {
            const am = txt.match(accLabelRegex);
            if (am) {
              let cand = normalizeCandidateAccession(am[1]);
              if (!cand && el.nextElementSibling) {
                cand = normalizeCandidateAccession(el.nextElementSibling.value || el.nextElementSibling.innerText || el.nextElementSibling.textContent);
              }
              if (!cand && el.parentElement?.nextElementSibling) {
                cand = normalizeCandidateAccession(el.parentElement.nextElementSibling.value || el.parentElement.nextElementSibling.innerText || el.parentElement.nextElementSibling.textContent);
              }
              if (cand) accessionNumber = cand;
            }
          }

          if (pid && accessionNumber) break;
        }
      } catch (e) {}
    }

    // 6. Selector Accession rõ ràng
    if (!accessionNumber) {
      const accSelectors = [
        "#accessionNumber", "#accessionNum", ".accession-number",
        "[id*='accession' i]", "[id*='so_phieu' i]", "[id*='sophieu' i]", "[name*='accession' i]"
      ];
      for (const sel of accSelectors) {
        try {
          const els = doc.querySelectorAll(sel);
          for (const el of els) {
            const cand = normalizeCandidateAccession(el.value || el.innerText || el.textContent || "");
            if (cand) { accessionNumber = cand; break; }
          }
          if (accessionNumber) break;
        } catch (e) {}
      }
    }

    // 7. Regex toàn văn body text (PID & Accession)
    let bodyText = "";
    try {
      bodyText = (doc.body?.innerText || doc.body?.textContent || "").normalize("NFC");
    } catch (e) {}

    if (!pid && bodyText) {
      const bodyPidMatch = bodyText.match(/(?:^|[\s,;|])(?:PID|Mã\s*BN|Mã\s*bệnh\s*nhân|Mã\s*y\s*tế|Patient\s*ID)\s*[:#]?\s*([A-Z0-9]{6,14})/iu);
      if (bodyPidMatch) {
        const cand = normalizeCandidatePid(bodyPidMatch[1]);
        if (cand) { pid = cand; pidSource = "regex"; }
      }
    }

    if (!accessionNumber && bodyText) {
      const bodyAccMatch = bodyText.match(/(?:^|[\s,;|])(?:Accession(?:\s*No\.?|\s*Number)?|Mã\s*chỉ\s*định|Số\s*phiếu)\s*[:#]?\s*([A-Z0-9_-]{5,20})/iu);
      if (bodyAccMatch) {
        accessionNumber = normalizeCandidateAccession(bodyAccMatch[1]);
      }
    }

    // 8. Dòng bảng đang được chọn (8-12 chữ số)
    if (!pid) {
      try {
        const selectedRows = doc.querySelectorAll("tr.selected, tr.active, tr[aria-selected='true'], .el-table__row.current-row, .ant-table-row-selected");
        for (const row of selectedRows) {
          const rowText = (row.innerText || row.textContent || "").trim();
          const m = rowText.match(/\b(\d{8,12})\b/);
          if (m) { pid = m[1]; pidSource = "selected_row"; break; }
        }
      } catch (e) {}
    }

    return { pid, accessionNumber, studyUid, pidSource };
  }

  function extractRISPatientIdentifiers() {
    const topIds = extractIdsFromDocument(document, window);
    let pid = topIds.pid;
    let accessionNumber = topIds.accessionNumber;
    let studyUid = topIds.studyUid;
    let source = topIds.pidSource || "";

    if (!pid || !accessionNumber || !studyUid) {
      try {
        const frames = document.querySelectorAll("iframe, frame");
        for (const frame of frames) {
          try {
            const fDoc = frame.contentDocument || frame.contentWindow?.document;
            const fWin = frame.contentWindow;
            if (!fDoc) continue;
            const fIds = extractIdsFromDocument(fDoc, fWin);
            if (!pid && fIds.pid) { pid = fIds.pid; source = fIds.pidSource ? `iframe_${fIds.pidSource}` : "iframe"; }
            if (!accessionNumber && fIds.accessionNumber) accessionNumber = fIds.accessionNumber;
            if (!studyUid && fIds.studyUid) studyUid = fIds.studyUid;
            if (pid && accessionNumber && studyUid) break;
          } catch (e) {}
        }
      } catch (e) {}
    }

    return { pid, accessionNumber, studyUid, source };
  }

  // =========================================================================
  // 5. HỆ THỐNG HOÀN TÁC (UNDO SYSTEM)
  // =========================================================================
  function saveUndoSnapshot(motaEl, ketluanEl, unifiedEl) {
    const curUnified = unifiedEl ? (unifiedEl.isContentEditable ? unifiedEl.innerHTML : unifiedEl.value) : null;
    const curMota = motaEl ? (motaEl.isContentEditable ? motaEl.innerHTML : motaEl.value) : null;
    const curKL = ketluanEl ? (ketluanEl.isContentEditable ? ketluanEl.innerHTML : ketluanEl.value) : null;

    // 1. Chống trùng lặp (Deduplication): Nếu nội dung không thay đổi so với snapshot trên đỉnh stack, không lưu
    if (undoStack.length > 0) {
      const top = undoStack[undoStack.length - 1];
      const sameUnified = top.unifiedEl === unifiedEl && top.unifiedVal === curUnified;
      const sameMota = top.motaEl === motaEl && top.motaVal === curMota;
      const sameKL = top.ketluanEl === ketluanEl && top.ketluanVal === curKL;
      if (sameUnified && sameMota && sameKL) {
        return;
      }
    }


    const snapshot = {
      motaEl,
      ketluanEl,
      unifiedEl,
      motaVal: curMota,
      ketluanVal: curKL,
      unifiedVal: curUnified,
      studyFingerprint: getRISStudyFingerprint()
    };
    undoStack.push(snapshot);
    if (undoStack.length > 15) undoStack.shift();
  }

  function handleUndo() {
    if (undoStack.length === 0) {
      showToast("ℹ️ Không có thao tác nào để hoàn tác!");
      return;
    }

    const lastState = undoStack.pop();

    // Kiểm tra xem bác sĩ có vừa gõ tay chỉnh sửa sau lần tự động điền không
    let hasManualEdits = false;
    if (lastState.unifiedEl) {
      const cur = lastState.unifiedEl.isContentEditable ? lastState.unifiedEl.innerHTML : lastState.unifiedEl.value;
      if (lastState.appliedVal && cur !== lastState.appliedVal && cur !== lastState.unifiedVal) {
        hasManualEdits = true;
      }
    } else {
      if (lastState.motaEl) {
        const curMota = lastState.motaEl.isContentEditable ? lastState.motaEl.innerHTML : lastState.motaEl.value;
        if (lastState.appliedMota && curMota !== lastState.appliedMota && curMota !== lastState.motaVal) {
          hasManualEdits = true;
        }
      }
      if (lastState.ketluanEl) {
        const curKL = lastState.ketluanEl.isContentEditable ? lastState.ketluanEl.innerHTML : lastState.ketluanEl.value;
        if (lastState.appliedKL && curKL !== lastState.appliedKL && curKL !== lastState.ketluanVal) {
          hasManualEdits = true;
        }
      }
    }

    if (hasManualEdits) {
      const confirmUndo = window.confirm("⚠️ CẢNH BÁO: Bác sĩ đã chỉnh sửa thủ công văn bản sau lần tự động điền.\nHoàn tác sẽ xóa các chỉnh sửa tay này. Bác sĩ có chắc chắn muốn hoàn tác?");
      if (!confirmUndo) {
        undoStack.push(lastState);
        return;
      }
    }

    // Kiểm tra định danh ca bệnh chống nhiễm chéo (Cross-Study Isolation)
    const curStudyFingerprint = getRISStudyFingerprint();
    if (lastState.studyFingerprint && !isStudyMatching(lastState.studyFingerprint, curStudyFingerprint)) {
      undoStack.push(lastState);
      showToast("⚠️ Ca bệnh trên màn hình hiện tại không khớp với ca bệnh lúc thao tác. Từ chối hoàn tác!", true);
      return;
    }

    if (lastState.unifiedEl) {
      if (!document.body.contains(lastState.unifiedEl)) {
        showToast("⚠️ Khung soạn thảo của ca bệnh trước đã đóng. Từ chối hoàn tác sang ca bệnh mới để chống nhiễm chéo!", true);
        return;
      }
      const activeEl = lastState.unifiedEl;
      if (activeEl.isContentEditable) {
        activeEl.innerHTML = lastState.unifiedVal;
      } else {
        activeEl.value = lastState.unifiedVal;
      }
      triggerInputEvents(activeEl);
      highlightElement(activeEl);
    } else {
      const motaInDom = lastState.motaEl && document.body.contains(lastState.motaEl);
      const klInDom = lastState.ketluanEl && document.body.contains(lastState.ketluanEl);

      if (!motaInDom && !klInDom) {
        showToast("⚠️ Các ô nhập liệu của ca bệnh trước đã đóng. Từ chối hoàn tác sang ca bệnh mới để chống nhiễm chéo!", true);
        return;
      }

      if (motaInDom) {
        if (lastState.motaEl.isContentEditable) lastState.motaEl.innerHTML = lastState.motaVal;
        else lastState.motaEl.value = lastState.motaVal;
        triggerInputEvents(lastState.motaEl);
      }
      if (klInDom) {
        if (lastState.ketluanEl.isContentEditable) lastState.ketluanEl.innerHTML = lastState.ketluanVal;
        else lastState.ketluanEl.value = lastState.ketluanVal;
        triggerInputEvents(lastState.ketluanEl);
      }
    }

    showToast("↩️ Đã hoàn tác nội dung trước đó trên RIS!");
  }

  function isTabSelectedForFilling() {
    const chk = document.getElementById("autoris-chk-target-tab");
    if (chk) {
      return chk.checked;
    }
    return true;
  }

  // =========================================================================
  // 5.5. THU THẬP VÀ GỬI PHẢN HỒI / CA SỬA CỦA BÁC SĨ LÊN SERVER
  // =========================================================================
  function extractCurrentDoctorReport() {
    const editor = findRISEditor();
    if (editor) {
      if (editor.isContentEditable || editor.getAttribute("contenteditable") === "true") {
        return (editor.innerText || editor.textContent || "").trim();
      }
      if (editor.value) {
        return editor.value.trim();
      }
    }
    const sep = findSeparateFields();
    if (sep) {
      const motaVal = sep.motaEl ? (sep.motaEl.value || sep.motaEl.innerText || "").trim() : "";
      const klVal = sep.ketluanEl ? (sep.ketluanEl.value || sep.ketluanEl.innerText || "").trim() : "";
      if (motaVal || klVal) {
        return `${motaVal}\n\nKẾT LUẬN:\n${klVal}`.trim();
      }
    }
    return "";
  }

  function getLatestAIOutput() {
    return (lastSynthesizedReport || "").trim();
  }

  function getLatestRawInput() {
    return (lastInputText || "").trim();
  }

  function promptFeedbackNoteAndSubmit() {
    if (!isExtensionValid()) {
      showToast("⚠️ Tiện ích vừa tải lại. Vui lòng bấm F5 lại trang RIS!", true);
      return;
    }

    const doctorFinal = extractCurrentDoctorReport();
    let aiOutput = getLatestAIOutput();
    let rawInput = getLatestRawInput();

    // Fallback: Nếu aiOutput hoặc rawInput trống trong bộ nhớ trang RIS, đọc từ storage đã đồng bộ
    if (!aiOutput || !rawInput) {
      try {
        chrome.storage.local.get([STORAGE_KEYS.LAST_REPORT, "lastRawInput"], (stored) => {
          if (!aiOutput && stored && stored[STORAGE_KEYS.LAST_REPORT]) {
            aiOutput = (stored[STORAGE_KEYS.LAST_REPORT] || "").trim();
          }
          if (!rawInput && stored && stored["lastRawInput"]) {
            rawInput = (stored["lastRawInput"] || "").trim();
          }
          showModal();
        });
        return;
      } catch (e) {}
    }

    showModal();

    function showModal() {
      if (!doctorFinal && !aiOutput && !rawInput) {
        showToast("ℹ️ Chưa có nội dung báo cáo hoặc bản đọc nào để lưu!", true);
        return;
      }

      // Kiểm tra xem đã có modal đang mở chưa
      const existingModal = document.getElementById("autoris-feedback-modal-overlay");
      if (existingModal) {
        const ta = existingModal.querySelector("textarea");
        if (ta) ta.focus();
        return;
      }

      const overlay = document.createElement("div");
      overlay.id = "autoris-feedback-modal-overlay";
      overlay.style.cssText = `
        position: fixed;
        top: 0; left: 0; right: 0; bottom: 0;
        background: rgba(15, 23, 42, 0.75);
        backdrop-filter: blur(4px);
        z-index: 9999999;
        display: flex;
        align-items: center;
        justify-content: center;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      `;

      const card = document.createElement("div");
      card.style.cssText = `
        background: #0b1120;
        border: 1px solid #38bdf8;
        border-radius: 12px;
        width: 480px;
        max-width: 90vw;
        padding: 20px;
        box-shadow: 0 20px 25px -5px rgba(0, 0, 0, 0.6), 0 8px 10px -6px rgba(0, 0, 0, 0.6);
        color: #f8fafc;
        box-sizing: border-box;
      `;

      card.innerHTML = `
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px; border-bottom:1px solid #1e293b; padding-bottom:10px;">
          <div style="display:flex; align-items:center; gap:8px;">
            <span style="font-size:20px;">🚨</span>
            <span style="font-size:15px; font-weight:700; color:#38bdf8;">Báo lỗi & Lưu ca sửa cho AI học lại</span>
          </div>
          <button id="autoris-fb-close" style="background:none; border:none; color:#94a3b8; font-size:18px; cursor:pointer; padding:0 4px; line-height:1;">✕</button>
        </div>

        <div style="font-size:12.5px; color:#cbd5e1; margin-bottom:8px; line-height:1.4;">
          Bác sĩ có thể nhập thêm <b>ghi chú hoặc góp ý</b> cho AI về ca bệnh này (để tối nay AI học và tinh chỉnh luật):
        </div>

        <textarea id="autoris-fb-note-input" rows="3" placeholder="Ví dụ: Cùng thùy trên, cùng 1 độ Lung-RADS thì cho vào 1 câu... (Tùy chọn, có thể để trống)" style="
          width: 100%;
          background: #1e293b;
          color: #f8fafc;
          border: 1px solid #334155;
          border-radius: 8px;
          padding: 10px;
          font-size: 13px;
          outline: none;
          resize: vertical;
          box-sizing: border-box;
          margin-bottom: 14px;
          font-family: inherit;
        "></textarea>

        <div style="display:flex; justify-content:flex-end; gap:10px;">
          <button id="autoris-fb-btn-cancel" style="
            padding: 8px 14px;
            background: #334155;
            color: #cbd5e1;
            border: none;
            border-radius: 6px;
            cursor: pointer;
            font-size: 12.5px;
            font-weight: 600;
          ">Hủy bỏ</button>
          <button id="autoris-fb-btn-submit" style="
            padding: 8px 18px;
            background: linear-gradient(135deg, #0284c7 0%, #0369a1 100%);
            color: #ffffff;
            border: none;
            border-radius: 6px;
            cursor: pointer;
            font-size: 12.5px;
            font-weight: 700;
            box-shadow: 0 2px 4px rgba(2, 132, 199, 0.4);
          ">🚀 Gửi lên Server (Ctrl+Enter)</button>
        </div>
      `;

      overlay.appendChild(card);
      document.body.appendChild(overlay);

      const textarea = card.querySelector("#autoris-fb-note-input");
      const btnSubmit = card.querySelector("#autoris-fb-btn-submit");
      const btnCancel = card.querySelector("#autoris-fb-btn-cancel");
      const btnClose = card.querySelector("#autoris-fb-close");

      setTimeout(() => textarea.focus(), 50);

      function cleanup() {
        if (overlay.parentNode) {
          overlay.parentNode.removeChild(overlay);
        }
      }

      function doSubmit() {
        const note = textarea.value.trim();
        cleanup();
        captureAndSubmitFeedback(note);
      }

      btnSubmit.addEventListener("click", doSubmit);
      btnCancel.addEventListener("click", cleanup);
      btnClose.addEventListener("click", cleanup);

      overlay.addEventListener("click", (e) => {
        if (e.target === overlay) cleanup();
      });

      textarea.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          doSubmit();
        } else if (e.key === "Escape") {
          cleanup();
        }
      });
    }
  }

  async function captureAndSubmitFeedback(doctorNote = "") {
    if (!isExtensionValid()) {
      showToast("⚠️ Tiện ích vừa tải lại. Vui lòng bấm F5 lại trang RIS!", true);
      return;
    }

    const doctorFinal = extractCurrentDoctorReport();
    let aiOutput = getLatestAIOutput();
    let rawInput = getLatestRawInput();

    // Fallback: Nếu aiOutput hoặc rawInput trống trong bộ nhớ trang RIS, đọc từ storage đã đồng bộ
    if (!aiOutput || !rawInput) {
      try {
        const stored = await chrome.storage.local.get([
          STORAGE_KEYS.LAST_REPORT,
          "lastRawInput"
        ]);
        if (!aiOutput && stored[STORAGE_KEYS.LAST_REPORT]) {
          aiOutput = (stored[STORAGE_KEYS.LAST_REPORT] || "").trim();
        }
        if (!rawInput && stored["lastRawInput"]) {
          rawInput = (stored["lastRawInput"] || "").trim();
        }
      } catch (e) {
        // bỏ qua lỗi đọc storage
      }
    }

    if (!doctorFinal && !aiOutput && !rawInput) {
      showToast("ℹ️ Chưa có nội dung báo cáo hoặc bản đọc nào để lưu!", true);
      return;
    }

    const feedbackBtn = document.getElementById("autoris-btn-feedback");
    const originalText = feedbackBtn ? feedbackBtn.innerHTML : "";
    if (feedbackBtn) {
      feedbackBtn.disabled = true;
      feedbackBtn.innerHTML = "⏳ Đang gửi lên server...";
    }

    const payload = {
      source: "pacs_lung_rads",
      raw_input: rawInput,
      ai_output: aiOutput,
      doctor_final: doctorFinal,
      doctor_note: doctorNote,
      page_url: window.location.href,
      timestamp: new Date().toISOString()
    };

    chrome.runtime.sendMessage({
      action: "SUBMIT_FEEDBACK",
      payload: payload
    }, (res) => {
      if (feedbackBtn) {
        feedbackBtn.disabled = false;
        feedbackBtn.innerHTML = originalText;
      }
      if (res && res.success) {
        playChimeSound();
        const cid = res.data?.id || "OK";
        showToast(`✅ Đã lưu ca sửa lên server (Mã: ${cid})! Tối nay AI sẽ học lại.`);
        if (feedbackBtn) {
          feedbackBtn.innerHTML = "✅ Đã lưu ca sửa!";
          setTimeout(() => {
            feedbackBtn.innerHTML = originalText;
          }, 3000);
        }
      } else {
        console.error("[AutoRIS] Lỗi lưu feedback:", res?.error);
        showToast(`❌ Không thể lưu lên server: ${res?.error || "Mất kết nối"}`, true);
      }
    });
  }

  // =========================================================================
  // 6. THANH ĐIỀU KHIỂN NỔI (CHỈ HIỆN TRÊN TRANG RIS)
  // =========================================================================
  async function createFloatingBar() {
    if (window.self !== window.top) return; // Chỉ hiện thanh nổi trên Top Frame, tránh nhân bản trong các iframes con
    if (isViewerPage()) {
      const existing = document.getElementById("autoris-floating-bar");
      if (existing) existing.remove();
      return;
    }
    if (!isRISPage() || document.getElementById("autoris-floating-bar")) return;
    if (!document.body) return;

    let shouldShow = true;
    try {
      if (isExtensionValid()) {
        const stored = await chrome.storage.local.get([STORAGE_KEYS.SHOW_FLOATING_BAR]);
        if (stored[STORAGE_KEYS.SHOW_FLOATING_BAR] === false) {
          shouldShow = false;
        }
      }
    } catch (e) {}

    const bar = document.createElement("div");
    bar.id = "autoris-floating-bar";
    bar.className = "autoris-bar-container";
    if (!shouldShow) {
      bar.style.display = "none";
    }
    bar.innerHTML = `
      <div class="autoris-bar-header" id="autoris-bar-drag">
        <div class="autoris-status-pill">
          <span class="autoris-dot" id="autoris-dot-status"></span>
          <span class="autoris-title">AutoRIS</span>
        </div>
        <div style="display:flex; align-items:center; gap:6px;">
          <label class="autoris-tab-select-toggle is-active" id="autoris-tab-toggle-wrap" title="Tick chọn để cho phép nhận và điền kết quả vào tab này. Chỉ tab được tick mới điền để tránh nhầm ca bệnh khi mở nhiều tab RIS cùng lúc!">
            <input type="checkbox" id="autoris-chk-target-tab" checked>
            <span id="autoris-tab-toggle-txt">🎯 Điền tab này</span>
          </label>
          <button id="autoris-btn-min" class="autoris-icon-btn" title="Thu nhỏ/Mở rộng">_</button>
        </div>
      </div>
      <div class="autoris-bar-body" id="autoris-bar-body">
        <div class="autoris-preview-box" id="autoris-preview-text">
          <span style="color:#64748b;">🟢 Sẵn sàng: F10 mở uAI tìm nốt • F9 dịch Lung-RADS v2026 sang RIS...</span>
        </div>
        <label class="autoris-compact-toggle" id="autoris-compact-toggle-wrap" title="Bật để ghi gọn 'kích thước 3×3 mm', ẩn '(đường kính trung bình ... mm)' (vẫn giữ chuẩn Lung-RADS v2026)">
          <input type="checkbox" id="autoris-chk-compact-size">
          <span>📏 Mô tả gọn (3×3 mm)</span>
        </label>
        <div class="autoris-controls">
          <button id="autoris-btn-uai" class="autoris-btn-uai" title="Mở thẳng cửa sổ tìm nốt phổi uAI theo PID ca đang mở trên RIS (Phím tắt: F10 hoặc Alt+U)">
            🔍 Mở uAI tìm nốt (F10)
          </button>
          <button id="autoris-btn-apply" class="autoris-btn-primary" title="Điền lại kết quả Lung-RADS vào RIS (F8)">
            ✍️ Điền lại
          </button>
          <button id="autoris-btn-undo" class="autoris-btn-secondary" title="Hoàn tác nội dung vừa điền (Ctrl+Z)">
            ↩️ Hoàn tác
          </button>
          <button id="autoris-btn-feedback" class="autoris-btn-feedback" title="Lưu log ca bệnh & bản sửa của bác sĩ lên server để tối về AI học và sửa lại (Phím tắt: Ctrl+Shift+S)">
            🚨 Báo lỗi / Lưu ca sửa
          </button>
        </div>
      </div>
    `;

    document.body.appendChild(bar);

    makeDraggable(bar, document.getElementById("autoris-bar-drag"));

    const minBtn = document.getElementById("autoris-btn-min");
    const bodyEl = document.getElementById("autoris-bar-body");
    minBtn.addEventListener("click", () => {
      bodyEl.style.display = bodyEl.style.display === "none" ? "block" : "none";
    });

    const chkTarget = document.getElementById("autoris-chk-target-tab");
    const toggleWrap = document.getElementById("autoris-tab-toggle-wrap");
    const toggleTxt = document.getElementById("autoris-tab-toggle-txt");
    const dotStatus = document.getElementById("autoris-dot-status");

    function updateTabActiveUI(isActive) {
      if (chkTarget) chkTarget.checked = isActive;
      if (toggleWrap) {
        if (isActive) toggleWrap.classList.add("is-active");
        else toggleWrap.classList.remove("is-active");
      }
      if (toggleTxt) {
        toggleTxt.textContent = isActive ? "🎯 Điền tab này" : "⚪ Tạm dừng tab";
      }
      if (dotStatus) {
        dotStatus.style.backgroundColor = isActive ? "#10b981" : "#64748b";
        dotStatus.style.boxShadow = isActive ? "0 0 8px #10b981" : "none";
      }
    }

    chkTarget.addEventListener("change", () => {
      if (chkTarget.checked) {
        userExplicitlyUnchecked = false;
        chrome.storage.local.set({ [STORAGE_KEYS.ACTIVE_TARGET_TAB]: TAB_INSTANCE_ID });
        updateTabActiveUI(true);
        showToast("🎯 Đã CHỌN tab này để tự động điền kết quả!");
      } else {
        userExplicitlyUnchecked = true;
        chrome.storage.local.get([STORAGE_KEYS.ACTIVE_TARGET_TAB], (res) => {
          if (res && res[STORAGE_KEYS.ACTIVE_TARGET_TAB] === TAB_INSTANCE_ID) {
            chrome.storage.local.set({ [STORAGE_KEYS.ACTIVE_TARGET_TAB]: "" });
          }
        });
        updateTabActiveUI(false);
        showToast("⏸️ Đã TẠM DỪNG điền ở tab này (tránh ghi đè ca bệnh).");
      }
    });

    // Khởi tạo trạng thái active của tab
    chrome.storage.local.get([STORAGE_KEYS.ACTIVE_TARGET_TAB], (res) => {
      const curActive = res && res[STORAGE_KEYS.ACTIVE_TARGET_TAB];
      if (!curActive) {
        chrome.storage.local.set({ [STORAGE_KEYS.ACTIVE_TARGET_TAB]: TAB_INSTANCE_ID });
        updateTabActiveUI(true);
      } else if (curActive === TAB_INSTANCE_ID) {
        updateTabActiveUI(true);
      } else {
        updateTabActiveUI(false);
      }
    });

    // Lắng nghe thay đổi tab active & tuỳ chọn mô tả ngắn gọn từ các tab khác / Popup
    const chkCompactSize = document.getElementById("autoris-chk-compact-size");
    const compactWrap = document.getElementById("autoris-compact-toggle-wrap");

    function updateCompactToggleUI(isCompact) {
      if (chkCompactSize) chkCompactSize.checked = !!isCompact;
      if (compactWrap) {
        if (isCompact) compactWrap.classList.add("is-active");
        else compactWrap.classList.remove("is-active");
      }
    }

    if (chkCompactSize) {
      chrome.storage.local.get([STORAGE_KEYS.COMPACT_NODULE_SIZE], (res) => {
        const isCompact = res && res[STORAGE_KEYS.COMPACT_NODULE_SIZE] !== undefined
          ? !!res[STORAGE_KEYS.COMPACT_NODULE_SIZE]
          : !!DEFAULT_CONFIG.compactNoduleSize;
        updateCompactToggleUI(isCompact);
      });

      chkCompactSize.addEventListener("change", () => {
        const isCompact = !!chkCompactSize.checked;
        chrome.storage.local.set({ [STORAGE_KEYS.COMPACT_NODULE_SIZE]: isCompact });
        updateCompactToggleUI(isCompact);
        const modeHint = isCompact
          ? '📏 Đã BẬT mô tả gọn ("kích thước 3×3 mm"). Bấm F8 để áp dụng lại cho ca đang mở.'
          : '📏 Đã TẮT mô tả gọn (ghi kèm đường kính trung bình). Bấm F8 để áp dụng lại cho ca đang mở.';
        showToast(modeHint);
      });
    }

    try {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area === "local" && changes[STORAGE_KEYS.ACTIVE_TARGET_TAB]) {
          const newActiveId = changes[STORAGE_KEYS.ACTIVE_TARGET_TAB].newValue;
          if (newActiveId === TAB_INSTANCE_ID) {
            userExplicitlyUnchecked = false;
            updateTabActiveUI(true);
          } else {
            updateTabActiveUI(false);
          }
        }
        if (area === "local" && changes[STORAGE_KEYS.COMPACT_NODULE_SIZE]) {
          updateCompactToggleUI(!!changes[STORAGE_KEYS.COMPACT_NODULE_SIZE].newValue);
        }
      });
    } catch (e) {}

    // Bác sĩ hoàn toàn chủ động chọn tab qua checkbox chkTarget hoặc nút Áp dụng (tránh cướp quyền khi chuyển tab xem bệnh án)

    async function handleRefillAction() {
      if (!chkTarget.checked) {
        userExplicitlyUnchecked = false;
        chrome.storage.local.set({ [STORAGE_KEYS.ACTIVE_TARGET_TAB]: TAB_INSTANCE_ID });
        updateTabActiveUI(true);
      }

      const editor = findRISEditor();

      // 1. Kiểm tra bản dịch PACS Lung-RADS gần nhất (F9) - Chống nhiễm chéo ca bệnh cũ
      const store = await chrome.storage.local.get([
        STORAGE_KEYS.LAST_REPORT,
        STORAGE_KEYS.LAST_REPORT_TIME,
        STORAGE_KEYS.COMPACT_NODULE_SIZE,
        "autoris_last_report_study_fingerprint"
      ]);
      const lastRepTime = store[STORAGE_KEYS.LAST_REPORT_TIME] || 0;
      const isStale = (Date.now() - lastRepTime) > 5 * 60 * 1000;
      const savedFp = store["autoris_last_report_study_fingerprint"];
      const curFp = getRISStudyFingerprint();
      const isCrossStudy = savedFp && !isStudyMatching(savedFp, curFp);

      if (isCrossStudy) {
        showToast("⚠️ Báo cáo đã lưu thuộc về ca bệnh khác. Không thể điền vào ca này!", true);
        return;
      }
      const compactMode = store[STORAGE_KEYS.COMPACT_NODULE_SIZE] !== undefined
        ? !!store[STORAGE_KEYS.COMPACT_NODULE_SIZE]
        : !!DEFAULT_CONFIG.compactNoduleSize;
      const canonical = !isStale ? (lastCanonicalReport || store[STORAGE_KEYS.LAST_REPORT] || lastSynthesizedReport) : null;
      const pacsReport = formatLungReportOutput(canonical, compactMode);

      if (pacsReport && editor) {
        if (canonical) lastCanonicalReport = canonical;
        lastSynthesizedReport = pacsReport;
        applySynthesizedReportToRISEditor(editor, pacsReport);
        playChimeSound();
        showToast(compactMode ? "✅ Đã điền lại (chế độ gọn 3×3 mm) vào RIS!" : "✅ Đã điền lại kết quả Lung-RADS vào RIS!");
        return;
      }


      if (!editor) {
        showToast("⚠️ Chưa tìm thấy khung soạn thảo RIS. Vui lòng click chuột vào ô Mô tả trên RIS rồi bấm lại!", true);
      } else {
        showToast("ℹ️ Chưa có bản dịch Lung-RADS nào để điền lại! Hãy bấm F9 bên trang PACS.");
      }
    }

    let uaiOpeningInProgress = false;
    async function handleOpenUaiAction() {
      if (uaiOpeningInProgress) return;
      if (!isExtensionValid()) {
        showToast("⚠️ Tiện ích vừa tải lại. Vui lòng bấm F5 lại trang RIS!", true);
        return;
      }

      // Tự động tick chọn tab RIS này để lát bấm F9 trên uAI sẽ điền đúng về đây
      if (!chkTarget.checked) {
        userExplicitlyUnchecked = false;
        chrome.storage.local.set({ [STORAGE_KEYS.ACTIVE_TARGET_TAB]: TAB_INSTANCE_ID });
        updateTabActiveUI(true);
      }

      let { pid, accessionNumber, studyUid, source } = extractRISPatientIdentifiers();

      // Fallback 1: Đọc clipboard nếu là PID thuần 6-14 chữ số
      if (!pid && !accessionNumber && !studyUid) {
        try {
          if (navigator.clipboard && typeof navigator.clipboard.readText === "function") {
            const clip = (await navigator.clipboard.readText()).trim();
            if (/^\d{6,14}$/.test(clip)) {
              pid = clip;
              source = "clipboard";
            }
          }
        } catch (e) {}
      }

      // Fallback 2: Hỏi bác sĩ nhập/dán PID thủ công nếu DOM RIS không nhận diện được
      if (!pid && !accessionNumber && !studyUid) {
        const manual = window.prompt(
          "Không tự nhận diện được PID trên trang RIS.\nVui lòng nhập hoặc dán PID bệnh nhân để mở thẳng cửa sổ tìm nốt uAI:",
          ""
        );
        if (!manual || !manual.trim()) return;
        const cleaned = manual.trim();
        const uidCand = normalizeCandidateStudyUid(cleaned);
        if (uidCand) {
          studyUid = uidCand;
        } else {
          pid = normalizeCandidatePid(cleaned) || cleaned;
        }
        source = "prompt";
      }

      const uaiBtn = document.getElementById("autoris-btn-uai");
      const originalText = uaiBtn ? uaiBtn.innerHTML : "";
      const displayId = pid || accessionNumber || (studyUid ? studyUid.slice(-10) : "");
      uaiOpeningInProgress = true;
      if (uaiBtn) {
        uaiBtn.disabled = true;
        uaiBtn.innerHTML = `⏳ Đang mở uAI (${escapeHTML(displayId)})...`;
      }
      updateFloatingPreview("", null, `Đang mở cửa sổ tìm nốt uAI cho ${displayId}...`);

      try {
        const res = await new Promise((resolve, reject) => {
          chrome.runtime.sendMessage({
            action: ACTIONS.OPEN_UAI_NODULE_VIEWER,
            payload: { pid, accessionNumber, studyUid, source }
          }, (response) => {
            if (chrome.runtime.lastError) {
              return reject(new Error(chrome.runtime.lastError.message));
            }
            if (response && response.success) {
              resolve(response.data);
            } else {
              reject(new Error(response?.error || "Không mở được cửa sổ uAI"));
            }
          });
        });

        playChimeSound();
        const labelPid = res?.patientId || displayId;
        const actionMsg = res?.reused
          ? `✅ Đã chuyển & tải ca mới trên tab uAI tìm nốt (PID: ${labelPid})`
          : `✅ Đã mở cửa sổ tìm nốt uAI (PID: ${labelPid})`;
        showToast(actionMsg);
        updateFloatingPreview("", null, `Đã mở uAI tìm nốt: ${labelPid}${res?.studyDescription ? " • " + res.studyDescription : ""}`);
      } catch (err) {
        console.error("[AutoRIS RIS] Lỗi mở uAI:", err);
        showToast(`❌ ${err.message}`, true);
        updateFloatingPreview("", null, `Lỗi mở uAI: ${err.message}`);
      } finally {
        uaiOpeningInProgress = false;
        if (uaiBtn) {
          uaiBtn.disabled = false;
          uaiBtn.innerHTML = originalText;
        }
      }
    }

    const uaiBtnEl = document.getElementById("autoris-btn-uai");
    if (uaiBtnEl) {
      uaiBtnEl.addEventListener("click", handleOpenUaiAction);
    }

    // Phím tắt F10 hoặc Alt+U trên trang RIS: Mở thẳng cửa sổ tìm nốt uAI theo PID
    window.addEventListener("keydown", (e) => {
      if (window.self !== window.top) return;
      if (e.key === "F10" || (e.altKey && (e.key === "U" || e.key === "u" || e.code === "KeyU"))) {
        if (isRISPage()) {
          e.preventDefault();
          e.stopPropagation();
          handleOpenUaiAction();
        }
      }
    });

    document.getElementById("autoris-btn-apply").addEventListener("click", handleRefillAction);

    // Phím tắt F8 hoặc Alt+D trên trang RIS: Điền lại ngay lập tức
    window.addEventListener("keydown", (e) => {
      if (window.self !== window.top) return;
      if (e.key === "F8" || (e.altKey && (e.key === "D" || e.key === "d" || e.code === "KeyD"))) {
        if (isRISPage()) {
          e.preventDefault();
          handleRefillAction();
        }
      }
    });

    document.getElementById("autoris-btn-undo").addEventListener("click", handleUndo);

    const feedbackBtn = document.getElementById("autoris-btn-feedback");
    if (feedbackBtn) {
      feedbackBtn.addEventListener("click", promptFeedbackNoteAndSubmit);
    }

    // Phím tắt Ctrl+Shift+S hoặc Alt+S: Báo lỗi / Lưu ca sửa lên server
    window.addEventListener("keydown", (e) => {
      if (window.self !== window.top) return;
      if ((e.ctrlKey && e.shiftKey && (e.key === "S" || e.key === "s" || e.code === "KeyS")) ||
          (e.altKey && (e.key === "S" || e.key === "s" || e.code === "KeyS"))) {
        e.preventDefault();
        promptFeedbackNoteAndSubmit();
      }
    });
  }

  const recentDictationsLog = [];
  const MAX_LOG_ENTRIES = 6;

  function updateFloatingPreview(rawText, synthResult = null, statusMsg = "") {
    const previewEl = document.getElementById("autoris-preview-text");
    if (!previewEl) return;

    if (statusMsg && !rawText && recentDictationsLog.length === 0) {
      previewEl.innerHTML = `<span style="color:#38bdf8;">⏳ ${escapeHTML(statusMsg)}</span>`;
      return;
    }

    const timeStr = new Date().toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

    if (rawText && rawText.trim()) {
      const trimmed = rawText.trim();
      const lastEntry = recentDictationsLog[recentDictationsLog.length - 1];
      if (!lastEntry || lastEntry.text !== trimmed) {
        recentDictationsLog.push({
          time: timeStr,
          text: trimmed,
          summary: synthResult && synthResult.summary ? synthResult.summary : "",
          ketluan: synthResult && synthResult.ketluan ? synthResult.ketluan : ""
        });
        if (recentDictationsLog.length > MAX_LOG_ENTRIES) {
          recentDictationsLog.shift();
        }
      } else if (synthResult) {
        if (synthResult.summary) lastEntry.summary = synthResult.summary;
        if (synthResult.ketluan) lastEntry.ketluan = synthResult.ketluan;
      }
    }

    let html = "";
    if (recentDictationsLog.length === 0) {
      if (statusMsg) {
        html = `<span style="color:#38bdf8;">⏳ ${escapeHTML(statusMsg)}</span>`;
      } else {
        html = `<span style="color:#64748b;">🟢 Sẵn sàng: F10 mở uAI tìm nốt • F9 dịch Lung-RADS v2026 sang RIS...</span>`;
      }
    } else {
      html += `<div style="display:flex;flex-direction:column;gap:5px;">`;
      recentDictationsLog.forEach((item, index) => {
        const isLatest = index === recentDictationsLog.length - 1;
        const borderColor = isLatest ? "#38bdf8" : "#334155";
        const bgColor = isLatest ? "rgba(56, 189, 248, 0.08)" : "transparent";
        html += `
          <div style="padding:4px 6px;border-left:3px solid ${borderColor};background:${bgColor};border-radius:3px;">
            <div style="font-size:11px;color:${isLatest ? '#f8fafc' : '#94a3b8'};">
              <span style="color:#64748b;font-size:10px;margin-right:4px;">[${item.time}]</span>
              <b>PACS:</b> "${escapeHTML(item.text)}"
            </div>
            ${item.summary ? `<div style="color:#10b981;font-size:10.5px;margin-top:2px;">⚡ ${escapeHTML(item.summary)}</div>` : ''}
          </div>
        `;
      });
      html += `</div>`;

      const latestKetluan = synthResult && synthResult.ketluan 
        ? synthResult.ketluan 
        : (recentDictationsLog[recentDictationsLog.length - 1]?.ketluan || "");

      if (latestKetluan) {
        html += `<div style="color:#38bdf8;font-size:11.5px;font-weight:600;border-top:1px solid #1e293b;margin-top:6px;padding-top:4px;"><b>KẾT LUẬN:</b> ${escapeHTML(latestKetluan)}</div>`;
      }

      if (statusMsg) {
        html += `<div style="color:#f59e0b;font-size:10.5px;margin-top:4px;">⚠️ ${escapeHTML(statusMsg)}</div>`;
      }
    }

    previewEl.innerHTML = html;
    previewEl.scrollTop = previewEl.scrollHeight;
  }

  // =========================================================================
  // 7. CỤM ĐIỀU KHIỂN & PHÍM TẮT F9 TRÊN TRANG PACS (192.168.50.110:30979)
  // =========================================================================
  async function handlePACSAction(btn) {
    if (!isExtensionValid()) {
      showToast("⚠️ Tiện ích vừa được tải lại. Vui lòng bấm F5 lại trang PACS!", true);
      return;
    }

    const reportEl = findPACSElement();
    if (!reportEl) {
      showToast("❌ Không tìm thấy khung báo cáo trên PACS!", true);
      return;
    }

    const currentText = (reportEl.innerText || reportEl.textContent || "").trim();
    if (!currentText) {
      showToast("⚠️ Chưa có nội dung báo cáo để tổng hợp!", true);
      return;
    }

    if (currentText === lastInputText && (lastCanonicalReport || lastSynthesizedReport)) {
      const compactMode = await getCompactNoduleSizeSetting();
      const canonical = lastCanonicalReport || lastSynthesizedReport;
      const displayText = formatLungReportOutput(canonical, compactMode);
      lastCanonicalReport = canonical;
      lastSynthesizedReport = displayText;
      await copyToClipboard(displayText);
      const now = Date.now();
      chrome.storage.local.set({
        [STORAGE_KEYS.LAST_REPORT]: canonical,
        [STORAGE_KEYS.LAST_REPORT_TIME]: now
      });
      // Phát sóng lại bản chuẩn sang các tab RIS để RIS tự format theo tuỳ chọn
      chrome.runtime.sendMessage({
        action: "BROADCAST_PACS",
        payload: {
          report: canonical,
          rawText: currentText,
          timestamp: now
        }
      });
      btn.innerHTML = `✅ Đã điền vào RIS & Copy!`;
      btn.style.backgroundColor = "#38a169";
      showToast(compactMode
        ? "📋 Đã gửi lại kết quả (gọn 3×3 mm) sang RIS & copy vào clipboard!"
        : "📋 Đã gửi lại kết quả sang RIS & copy vào clipboard (Ctrl+V)!");
      return;
    }

    btn.disabled = true;
    let secondsElapsed = 0;
    btn.innerHTML = `⏳ Đang dịch Lung-RADS (${secondsElapsed}s)...`;
    btn.style.backgroundColor = "#d69e2e";
    btn.style.cursor = "wait";

    const countInterval = setInterval(() => {
      secondsElapsed++;
      btn.innerHTML = `⏳ Đang dịch Lung-RADS (${secondsElapsed}s)...`;
    }, 1000);

    try {
      const config = await chrome.storage.local.get([
        STORAGE_KEYS.CONNECTION_MODE,
        STORAGE_KEYS.AI_API_ENDPOINT,
        STORAGE_KEYS.AI_API_KEY,
        STORAGE_KEYS.AI_MODEL,
        STORAGE_KEYS.GOOGLE_KEYS_POOL,
        STORAGE_KEYS.SYSTEM_PROMPT
      ]);

      const synthesized = await new Promise((resolve, reject) => {
        const clientTimeout = (typeof TIMING !== "undefined" && TIMING.CLIENT_TIMEOUT_MS) ? TIMING.CLIENT_TIMEOUT_MS : 50000;
        const timer = setTimeout(() => reject(new Error(`Hết thời gian chờ phản hồi AI (${clientTimeout / 1000}s)`)), clientTimeout);
        chrome.runtime.sendMessage({
          action: ACTIONS.SYNTHESIZE,
          payload: {
            connectionMode: config[STORAGE_KEYS.CONNECTION_MODE] || DEFAULT_CONFIG.connectionMode,
            apiEndpoint: config[STORAGE_KEYS.AI_API_ENDPOINT] || DEFAULT_CONFIG.aiEndpoint,
            apiKey: config[STORAGE_KEYS.AI_API_KEY] || DEFAULT_CONFIG.aiKey,
            googleKeysPool: config[STORAGE_KEYS.GOOGLE_KEYS_POOL] || DEFAULT_CONFIG.googleKeysPool,
            preferredModel: config[STORAGE_KEYS.AI_MODEL] || DEFAULT_CONFIG.aiModel,
            systemPrompt: (config[STORAGE_KEYS.SYSTEM_PROMPT] && config[STORAGE_KEYS.SYSTEM_PROMPT].includes("Lung-RADS v2026"))
              ? config[STORAGE_KEYS.SYSTEM_PROMPT]
              : LUNG_RADS_SYSTEM_PROMPT,
            rawText: currentText
          }
        }, (res) => {
          clearTimeout(timer);
          if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
          if (res && res.success) resolve(res.data);
          else reject(new Error(res?.error || "Không thể dịch báo cáo"));
        });
      });

      clearInterval(countInterval);
      const canonicalSynthesized = await SynthesizerBridge.sanitizeLungRADSReport(synthesized, currentText);
      const compactMode = await getCompactNoduleSizeSetting();
      const displaySynthesized = formatLungReportOutput(canonicalSynthesized, compactMode);
      await copyToClipboard(displaySynthesized);
      lastInputText = currentText;
      lastCanonicalReport = canonicalSynthesized;
      lastSynthesizedReport = displaySynthesized;

      btn.disabled = false;
      btn.innerHTML = `✅ Đã điền vào RIS & Copy!`;
      btn.style.backgroundColor = "#38a169";
      btn.style.cursor = "pointer";
      showToast(`✅ Đã tổng hợp Lung-RADS (${secondsElapsed}s) & Tự động điền sang RIS!`);
    } catch (err) {
      clearInterval(countInterval);
      console.error("[AutoRIS PACS] Lỗi:", err);
      btn.disabled = false;
      btn.innerHTML = `❌ Lỗi! (Thử lại)`;
      btn.style.backgroundColor = "#e53e3e";
      btn.style.cursor = "pointer";
      showToast(`❌ Lỗi: ${err.message}`, true);
    }
  }

  function attachPACSControls() {
    if (document.getElementById(BUTTON_CONTAINER_ID)) return true;
    const reportEl = findPACSElement();
    if (!reportEl) return false;

    const container = document.createElement("div");
    container.id = BUTTON_CONTAINER_ID;
    container.style.cssText = "display:flex; align-items:center; gap:8px; margin:8px 0; z-index:1000;";

    const btn = document.createElement("button");
    btn.id = BUTTON_ID;
    btn.type = "button";
    btn.className = "pacs-btn-main";
    btn.innerHTML = `📋 Dịch Lung-RADS & Điền RIS (F9)`;
    btn.title = "Dịch báo cáo theo chuẩn Lung-RADS v2026 và tự động điền sang RIS (Phím tắt: F9)";
    btn.style.cssText = "padding:8px 16px; font-size:13px; font-weight:600; color:#fff; background-color:#3182ce; border:none; border-radius:6px; cursor:pointer; box-shadow:0 2px 5px rgba(0,0,0,0.2);";

    btn.addEventListener("click", (e) => {
      e.preventDefault();
      handlePACSAction(btn);
    });

    const settingsBtn = document.createElement("button");
    settingsBtn.id = SETTINGS_BTN_ID;
    settingsBtn.type = "button";
    settingsBtn.innerHTML = `⚙️ Cài đặt`;
    settingsBtn.style.cssText = "padding:8px 12px; font-size:13px; font-weight:600; color:#4a5568; background:#edf2f7; border:1px solid #cbd5e0; border-radius:6px; cursor:pointer;";
    settingsBtn.addEventListener("click", () => chrome.runtime.sendMessage({ action: ACTIONS.OPEN_OPTIONS }));

    const compactPill = document.createElement("label");
    compactPill.id = "pacs-compact-size-wrap";
    compactPill.title = "Bật để ghi gọn 'kích thước 3×3 mm', bỏ '(đường kính trung bình ... mm)' (vẫn giữ chuẩn Lung-RADS v2026)";
    compactPill.style.cssText = "display:inline-flex; align-items:center; gap:5px; padding:7px 10px; font-size:12px; font-weight:600; color:#334155; background:#f8fafc; border:1px solid #cbd5e0; border-radius:6px; cursor:pointer; user-select:none;";
    const compactChk = document.createElement("input");
    compactChk.id = "pacs-compact-size-chk";
    compactChk.type = "checkbox";
    compactChk.style.cssText = "cursor:pointer; accent-color:#0284c7; margin:0; width:14px; height:14px;";
    const compactTxt = document.createElement("span");
    compactTxt.textContent = "📏 Gọn (3×3 mm)";
    compactPill.appendChild(compactChk);
    compactPill.appendChild(compactTxt);

    function syncPacsCompactStyle(isCompact) {
      compactChk.checked = !!isCompact;
      compactPill.style.background = isCompact ? "#e0f2fe" : "#f8fafc";
      compactPill.style.borderColor = isCompact ? "#0284c7" : "#cbd5e0";
      compactPill.style.color = isCompact ? "#0369a1" : "#334155";
    }

    try {
      if (isExtensionValid()) {
        chrome.storage.local.get([STORAGE_KEYS.COMPACT_NODULE_SIZE], (res) => {
          const isCompact = res && res[STORAGE_KEYS.COMPACT_NODULE_SIZE] !== undefined
            ? !!res[STORAGE_KEYS.COMPACT_NODULE_SIZE]
            : !!DEFAULT_CONFIG.compactNoduleSize;
          syncPacsCompactStyle(isCompact);
        });
        if (chrome.storage && chrome.storage.onChanged) {
          chrome.storage.onChanged.addListener((changes, area) => {
            if (area === "local" && changes[STORAGE_KEYS.COMPACT_NODULE_SIZE]) {
              syncPacsCompactStyle(!!changes[STORAGE_KEYS.COMPACT_NODULE_SIZE].newValue);
            }
          });
        }
      }
    } catch (e) {}

    compactChk.addEventListener("change", () => {
      const isCompact = !!compactChk.checked;
      syncPacsCompactStyle(isCompact);
      try {
        if (isExtensionValid()) {
          chrome.storage.local.set({ [STORAGE_KEYS.COMPACT_NODULE_SIZE]: isCompact });
        }
      } catch (e) {}
      showToast(isCompact
        ? '📏 Đã BẬT mô tả gọn ("kích thước 3×3 mm")!'
        : '📏 Đã TẮT mô tả gọn (ghi kèm đường kính trung bình)!');
    });

    container.appendChild(btn);
    container.appendChild(compactPill);
    container.appendChild(settingsBtn);

    if (reportEl.parentNode) {
      reportEl.parentNode.insertBefore(container, reportEl);
      return true;
    }
    return false;
  }

  // Lắng nghe phím tắt F9 trên PACS (chỉ kích hoạt khi khung báo cáo PACS đang sẵn sàng)
  window.addEventListener("keydown", (e) => {
    if (window.self !== window.top) return;
    if (e.key === "F9" && isPACSPage()) {
      const btn = document.getElementById(BUTTON_ID);
      const reportEl = findPACSElement();
      if (btn && !btn.disabled && reportEl) {
        e.preventDefault();
        handlePACSAction(btn);
      }
    }
  });

  // =========================================================================
  // 8. TIỆN ÍCH UI, KÉO THẢ, ÂM THANH & TOAST
  // =========================================================================
  function makeDraggable(el, handle) {
    let pos1 = 0, pos2 = 0, pos3 = 0, pos4 = 0;
    handle.onmousedown = dragMouseDown;

    function dragMouseDown(e) {
      e.preventDefault();
      pos3 = e.clientX;
      pos4 = e.clientY;
      document.onmouseup = closeDragElement;
      document.onmousemove = elementDrag;
    }

    function elementDrag(e) {
      e.preventDefault();
      pos1 = pos3 - e.clientX;
      pos2 = pos4 - e.clientY;
      pos3 = e.clientX;
      pos4 = e.clientY;
      el.style.top = (el.offsetTop - pos2) + "px";
      el.style.left = (el.offsetLeft - pos1) + "px";
      el.style.bottom = "auto";
      el.style.right = "auto";
    }

    function closeDragElement() {
      document.onmouseup = null;
      document.onmousemove = null;
    }
  }

  function playChimeSound() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();

      const osc1 = ctx.createOscillator();
      const gain1 = ctx.createGain();
      osc1.type = "sine";
      osc1.frequency.setValueAtTime(587.33, ctx.currentTime);
      gain1.gain.setValueAtTime(0.12, ctx.currentTime);
      gain1.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.1);
      osc1.connect(gain1);
      gain1.connect(ctx.destination);
      osc1.start();
      osc1.stop(ctx.currentTime + 0.1);

      const osc2 = ctx.createOscillator();
      const gain2 = ctx.createGain();
      osc2.type = "sine";
      osc2.frequency.setValueAtTime(880, ctx.currentTime + 0.08);
      gain2.gain.setValueAtTime(0.15, ctx.currentTime + 0.08);
      gain2.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
      osc2.connect(gain2);
      gain2.connect(ctx.destination);
      osc2.start(ctx.currentTime + 0.08);
      osc2.stop(ctx.currentTime + 0.25);
      setTimeout(() => ctx.close(), 300);
    } catch (e) {}
  }

  function showToast(message, isError = false) {
    let toast = document.getElementById(TOAST_ID);
    if (!toast) {
      toast = document.createElement("div");
      toast.id = TOAST_ID;
      Object.assign(toast.style, {
        position: "fixed",
        top: "24px",
        left: "50%",
        maxWidth: "460px",
        padding: "10px 20px",
        borderRadius: "8px",
        fontSize: "13px",
        fontWeight: "600",
        color: "#ffffff",
        zIndex: "2147483647",
        boxShadow: "0 6px 18px rgba(0,0,0,0.35)",
        transition: "opacity 0.25s ease, transform 0.25s ease",
        cursor: "pointer",
        display: "none",
        opacity: "0",
        transform: "translateX(-50%) translateY(-10px)",
        textAlign: "center"
      });
      toast.title = "Bấm để tắt";
      toast.addEventListener("click", () => {
        toast.style.opacity = "0";
        setTimeout(() => toast.style.display = "none", 250);
      });
      (document.body || document.documentElement).appendChild(toast);
    }

    if (toastTimeout) clearTimeout(toastTimeout);
    toast.style.backgroundColor = isError ? "#e53e3e" : "#2b6cb0";
    toast.textContent = message;
    toast.style.display = "block";
    void toast.offsetWidth;
    toast.style.opacity = "1";
    toast.style.transform = "translateX(-50%) translateY(0)";

    toastTimeout = setTimeout(() => {
      toast.style.opacity = "0";
      toast.style.transform = "translateX(-50%) translateY(-10px)";
      setTimeout(() => { if (toast.style.opacity === "0") toast.style.display = "none"; }, 250);
    }, 3500);
  }

  async function copyToClipboard(text) {
    if (!text) return false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (e) {}

    const textArea = document.createElement("textarea");
    textArea.value = text;
    textArea.style.position = "fixed";
    textArea.style.left = "-999999px";
    document.body.appendChild(textArea);
    textArea.focus();
    textArea.select();
    const successful = document.execCommand("copy");
    document.body.removeChild(textArea);
    return successful;
  }

  // =========================================================================
  // 9. LẮNG NGHE SỰ KIỆN TỪ BACKGROUND SERVICE WORKER (RIS SIDE)
  // =========================================================================
  if (isRISPage()) {
    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
      // B. Nhận kết quả dịch PACS Lung-RADS (từ tab PACS qua phím F9)
      if (msg.action === ACTIONS.AUTO_APPLY_PACS || msg.action === ACTIONS.AUTO_APPLY) {
        if (!isTabSelectedForFilling()) {
          console.log("[AutoRIS RIS] Bỏ qua kết quả PACS vì tab này chưa được tick '🎯 Điền tab này'.");
          sendResponse({ received: false, skipped: true });
          return;
        }

        (async () => {
          try {
            const canonicalReport = await SynthesizerBridge.sanitizeLungRADSReport(msg.report, msg.rawText || "");
            const reportTime = msg.timestamp || Date.now();
            if (!canonicalReport || reportTime < lastAppliedReportTime) {
              sendResponse({ received: false, reason: "stale_report" });
              return;
            }

            // Kiểm tra cài đặt Auto Apply, Play Chime & Compact Nodule Size từ Storage
            let isAutoApplyEnabled = true;
            let playChime = true;
            let compactMode = !!DEFAULT_CONFIG.compactNoduleSize;
            try {
              const cfg = await chrome.storage.local.get([
                STORAGE_KEYS.AUTO_APPLY,
                STORAGE_KEYS.PLAY_CHIME,
                STORAGE_KEYS.COMPACT_NODULE_SIZE
              ]);
              if (cfg[STORAGE_KEYS.AUTO_APPLY] === false) isAutoApplyEnabled = false;
              if (cfg[STORAGE_KEYS.PLAY_CHIME] === false) playChime = false;
              if (cfg[STORAGE_KEYS.COMPACT_NODULE_SIZE] !== undefined) {
                compactMode = !!cfg[STORAGE_KEYS.COMPACT_NODULE_SIZE];
              }
            } catch (e) {}

            const report = formatLungReportOutput(canonicalReport, compactMode);

            lastAppliedReportTime = reportTime;
            lastCanonicalReport = canonicalReport;
            lastSynthesizedReport = report;
            if (msg.rawText) {
              lastInputText = msg.rawText;
            }

            // Lưu dấu vân tay ca bệnh của bản dịch PACS (chống nhiễm chéo)
            const curStudyFp = getRISStudyFingerprint();
            chrome.storage.local.set({
              "autoris_last_report_study_fingerprint": curStudyFp
            });

            // Kiểm định an toàn lâm sàng (Clinical Safety Guard) cho kết quả PACS
            if (typeof ClinicalSafetyGuard !== "undefined") {
              const safetyCheck = ClinicalSafetyGuard.verifyClinicalSafety(msg.rawText || "", report, "", "", "", "CT");
              if (!safetyCheck.safe && (safetyCheck.riskLevel === "CRITICAL" || safetyCheck.riskLevel === "HIGH")) {
                const reason = safetyCheck.anomalies?.[0]?.message || "Bất thường lâm sàng";
                console.warn("[AutoRIS PACS Safety] Từ chối tự động điền PACS:", reason);
                showToast(`⛔ Chặn tự điền PACS: ${reason}`, true);
                updateFloatingPreview(msg.rawText || "", null, `⚠️ ${reason}`);
                sendResponse({ received: true, blocked: true, reason: reason });
                return;
              }
            }

            if (!isAutoApplyEnabled) {
              showToast("ℹ️ Auto Apply đang tắt. Bấm F8 để điền kết quả PACS vào RIS!");
              updateFloatingPreview(msg.rawText || "", null, "Đã nhận kết quả PACS. Bấm F8 để điền!");
              sendResponse({ received: true, autoApplyDisabled: true });
              return;
            }

            const editor = findRISEditor();
            if (editor) {
              applySynthesizedReportToRISEditor(editor, report);
              const klMatch = report.match(/Kết\s*luận\s*:?\s*([\s\S]*)$/i);
              const klPreview = klMatch ? klMatch[1].trim() : "";
              updateFloatingPreview(
                msg.rawText ? msg.rawText.slice(0, 120) : "Báo cáo PACS Lung-RADS",
                { summary: "Đã điền Lung-RADS v2026 vào RIS", ketluan: klPreview }
              );
              if (playChime) playChimeSound();
              showToast("✅ Đã tự động điền kết quả dịch Lung-RADS từ PACS!");
            } else {
              console.warn("[AutoRIS RIS] Chưa tìm thấy ô soạn thảo RIS để tự điền tự động. Bác sĩ có thể bấm '✍️ Điền lại' (F8) hoặc Ctrl+V!");
            }
            sendResponse({ received: true });
          } catch (err) {
            console.error("[AutoRIS RIS] Lỗi xử lý kết quả PACS:", err);
            sendResponse({ received: false, error: err.message });
          }
        })();
        return true; // Giữ kết nối bất đồng bộ cho sendResponse
      }
    });



    // Khởi tạo Sandbox Bridge & Floating Bar
    SynthesizerBridge.init();

    // Lắng nghe thay đổi bật/tắt Floating Bar theo thời gian thực từ Popup Cài đặt
    if (chrome.storage && chrome.storage.onChanged) {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area === "local" && changes[STORAGE_KEYS.SHOW_FLOATING_BAR]) {
          const shouldShow = changes[STORAGE_KEYS.SHOW_FLOATING_BAR].newValue !== false;
          const bar = document.getElementById("autoris-floating-bar");
          if (bar) {
            bar.style.display = shouldShow ? "block" : "none";
          } else if (shouldShow) {
            createFloatingBar();
          }
        }
      });
    }

    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", createFloatingBar);
    } else {
      createFloatingBar();
    }
  }

  // =========================================================================
  // 10. KHỞI TẠO MUTATION OBSERVER TRÊN TRANG PACS
  // =========================================================================
  if (isPACSPage()) {
    SynthesizerBridge.init();
    function startPACSObserver() {
      if (!document.body) {
        window.addEventListener("DOMContentLoaded", startPACSObserver, { once: true });
        return;
      }

      if (attachPACSControls()) return;

      const observer = new MutationObserver(() => {
        if (!isExtensionValid()) {
          observer.disconnect();
          return;
        }
        if (observerTimer) clearTimeout(observerTimer);
        observerTimer = setTimeout(() => {
          if (attachPACSControls()) {
            observer.disconnect();
          }
        }, 400);
      });

      observer.observe(document.body, { childList: true, subtree: true });
    }

    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", startPACSObserver, { once: true });
    } else {
      startPACSObserver();
    }
  }
})();