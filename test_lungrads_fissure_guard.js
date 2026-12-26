/**
 * test_lungrads_fissure_guard.js - Unit tests for Interlobar Fissure & Calcified Nodule Consistency Guard
 */
const assert = require("assert");
const fs = require("fs");
const path = require("path");

// Load clinical_synthesizer and defaults
const defaultsCode = fs.readFileSync(path.join(__dirname, "chrome_extension", "defaults.js"), "utf-8");
eval(defaultsCode);

const synthesizerCode = fs.readFileSync(path.join(__dirname, "clinical_synthesizer.js"), "utf-8");
eval(synthesizerCode);

console.log("=== KIỂM THỬ BỘ ĐỒNG BỘ NỐT RÃNH LIÊN THUỲ & VÔI HOÁ LUNGRAD-S (10 TESTS) ===");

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

// Case 1: fb_20261107_024319_399370 (Missing 4x4mm calcified nodule in oblique fissure of right lung)
runTest("Ca lâm sàng fb_20261107_024319: Bổ sung nốt vôi hoá 4x4mm rãnh liên thuỳ chếch phổi phải", () => {
  const rawInput = `Multiple nodules are found in the lungs. 
Solid nodule measuring 3×2mm, right upper lobe/apical segment  (SE304, IM73). 
Solid nodule measuring 3×2mm, left upper lobe/anterior segment  (SE304, IM134). 
Solid nodule measuring 3×2mm, left upper lobe/apicoposterior segment  (SE304, IM163). 
Solid nodule measuring 3×2mm, left upper lobe/inferior lingular segment  (SE304, IM250). 
Calcified nodule measuring 4×4mm, oblique fissure of right lung  (SE304, IM269). 
Pure ground glass nodule measuring 16×8mm, right lower lobe/anterior basal segment  (SE304, IM334), demonstrating sign(s) of Pleural indentation.`;

  const aiReport = `-- Phổi phải: Thuỳ trên có 1 nốt đặc kích thước 3×2 mm (đường kính trung bình 3 mm). Thuỳ dưới có 1 nốt kính mờ kích thước 16×8 mm (đường kính trung bình 12 mm), co kéo màng phổi. Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
-- Phổi trái: Thuỳ trên có 3 nốt đặc, nốt lớn kích thước 3×2 mm (đường kính trung bình 3 mm). Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
Kết luận:
Hình ảnh nốt kính mờ thuỳ dưới phổi phải (Lung-RADS 3). Vài nốt đặc hai phổi (Lung-RADS 2). Nốt vôi hoá phổi phải (Lung-RADS 1).`;

  const fixed = sanitizeLungRADSReport(aiReport, rawInput);
  assert(fixed.includes("Rãnh liên thuỳ chếch có 1 nốt vôi hoá kích thước 4×4 mm."), "Phải có mô tả nốt vôi hoá ở rãnh liên thuỳ chếch");
  assert(fixed.includes("-- Phổi phải: Thuỳ trên có 1 nốt đặc"), "Giữ nguyên mô tả thuỳ trên phổi phải");
  assert(!fixed.includes("-- Phổi trái: Thuỳ trên có 3 nốt đặc, nốt lớn kích thước 3×2 mm (đường kính trung bình 3 mm). Có 1 nốt vôi hoá."), "Không được nhầm sang phổi trái");
  assert(fixed.includes("Nốt vôi hoá phổi phải (Lung-RADS 1)."), "Giữ nguyên kết luận nốt vôi hoá phổi phải");
});

// Case 2: Oblique fissure nodule in left lung
runTest("Nốt ở rãnh liên thuỳ chếch phổi trái được đưa vào dòng phổi trái", () => {
  const rawInput = `Solid nodule measuring 4×3mm, oblique fissure of left lung  (SE3, IM299).`;
  const aiReport = `-- Phổi phải: trường phổi sáng đều, không thấy tổn thương dạng nốt hoặc dạng khối. Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
-- Phổi trái: Thuỳ trên có 1 nốt đặc kích thước 3×2 mm (đường kính trung bình 2.5 mm). Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
Kết luận:
Hình ảnh nốt đặc hai phổi (Lung-RADS 2).`;

  const fixed = sanitizeLungRADSReport(aiReport, rawInput);
  assert(fixed.includes("Rãnh liên thuỳ chếch có 1 nốt đặc kích thước 4×3 mm (đường kính trung bình 4 mm)."), "Phải bổ sung nốt rãnh liên thuỳ chếch phổi trái");
  assert(!fixed.split("\n")[0].includes("Rãnh liên thuỳ chếch"), "Phổi phải không được bị thêm");
});

// Case 3: Horizontal fissure nodule in right lung
runTest("Nốt ở rãnh liên thuỳ ngang phổi phải được nhận diện chuẩn xác", () => {
  const rawInput = `Calcified nodule measuring 5×3mm, horizontal fissure of right lung  (SE3, IM120).`;
  const aiReport = `-- Phổi phải: Thuỳ dưới có 1 nốt đặc kích thước 4×4 mm (đường kính trung bình 4 mm). Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
-- Phổi trái: trường phổi sáng đều. Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
Kết luận:
Hình ảnh nốt đặc thuỳ dưới phổi phải (Lung-RADS 2). Nốt vôi hoá phổi phải (Lung-RADS 1).`;

  const fixed = sanitizeLungRADSReport(aiReport, rawInput);
  assert(fixed.includes("Rãnh liên thuỳ ngang có 1 nốt vôi hoá kích thước 5×3 mm."), "Phải có nốt vôi hoá rãnh liên thuỳ ngang");
});

// Case 4: No rawText passed, but Conclusion has calcified nodule missing from description
runTest("Khi không có rawText: Tự động cứu vãn nốt vôi hoá từ Kết luận vào Mô tả", () => {
  const aiReport = `-- Phổi phải: Thuỳ trên có 1 nốt đặc kích thước 3×2 mm (đường kính trung bình 2.5 mm). Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
-- Phổi trái: trường phổi sáng đều. Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
Kết luận:
Hình ảnh nốt đặc thuỳ trên phổi phải (Lung-RADS 2). Nốt vôi hoá phổi phải (Lung-RADS 1).`;

  const fixed = sanitizeLungRADSReport(aiReport, "");
  assert(fixed.includes("Có 1 nốt vôi hoá."), "Phải tự động chèn mô tả nốt vôi hoá vào phổi phải");
  assert(!fixed.split("\n")[1].includes("vôi hoá"), "Phổi trái không bị chèn nốt vôi hoá");
});

// Case 5: When AI already included fissure nodule, do NOT duplicate
runTest("Không nhân đôi nốt rãnh liên thuỳ nếu AI đã mô tả", () => {
  const rawInput = `Calcified nodule measuring 4×4mm, oblique fissure of right lung  (SE304, IM269).`;
  const aiReport = `-- Phổi phải: Thuỳ trên có 1 nốt đặc kích thước 3×2 mm (đường kính trung bình 2.5 mm). Rãnh liên thuỳ chếch có 1 nốt vôi hoá kích thước 4×4 mm. Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
-- Phổi trái: trường phổi sáng đều. Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
Kết luận:
Hình ảnh nốt đặc thuỳ trên phổi phải (Lung-RADS 2). Nốt vôi hoá phổi phải (Lung-RADS 1).`;

  const fixed = sanitizeLungRADSReport(aiReport, rawInput);
  const countMatches = (fixed.match(/4×4\s*mm/g) || []).length;
  assert.strictEqual(countMatches, 1, "Không được nhân đôi kích thước 4x4 mm");
});

// Case 6: Multiple lobes and fissure nodules in both lungs
runTest("Hỗ trợ nốt vôi hoá ở cả hai phổi từ kết luận", () => {
  const aiReport = `-- Phổi phải: Thuỳ trên có 1 nốt đặc kích thước 3×2 mm (đường kính trung bình 2.5 mm). Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
-- Phổi trái: Thuỳ dưới có 1 nốt đặc kích thước 3×2 mm (đường kính trung bình 2.5 mm). Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
Kết luận:
Hình ảnh vài nốt đặc hai phổi (Lung-RADS 2). Vài nốt vôi hoá hai phổi (Lung-RADS 1).`;

  const fixed = sanitizeLungRADSReport(aiReport, "");
  const pPhai = fixed.split("\n")[0];
  const pTrai = fixed.split("\n")[1];
  assert(pPhai.includes("vôi hoá"), "Phổi phải phải có vôi hoá");
  assert(pTrai.includes("vôi hoá"), "Phổi trái phải có vôi hoá");
});

// Case 7: Pure ground glass nodule in oblique fissure
runTest("Nốt kính mờ ở rãnh liên thuỳ chếch tính chuẩn đường kính trung bình", () => {
  const rawInput = `Pure ground glass nodule measuring 6×4mm, oblique fissure of right lung  (SE3, IM250).`;
  const aiReport = `-- Phổi phải: trường phổi sáng đều. Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
-- Phổi trái: trường phổi sáng đều. Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
Kết luận:
Hình ảnh nốt kính mờ thuỳ dưới phổi phải (Lung-RADS 2).`;

  const fixed = sanitizeLungRADSReport(aiReport, rawInput);
  assert(fixed.includes("Rãnh liên thuỳ chếch có 1 nốt kính mờ kích thước 6×4 mm (đường kính trung bình 5 mm)."), "Phải mô tả nốt kính mờ rãnh liên thuỳ");
});

// Case 8: ClinicalSynthesizer object method matches standalone function
runTest("ClinicalSynthesizer.sanitizeLungRADSReport hoạt động đồng bộ với defaults.js", () => {
  const rawInput = `Calcified nodule measuring 4×4mm, oblique fissure of right lung  (SE304, IM269).`;
  const aiReport = `-- Phổi phải: Thuỳ trên có 1 nốt đặc kích thước 3×2 mm (đường kính trung bình 2.5 mm). Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
-- Phổi trái: trường phổi sáng đều. Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
Kết luận:
Hình ảnh nốt đặc thuỳ trên phổi phải (Lung-RADS 2). Nốt vôi hoá phổi phải (Lung-RADS 1).`;

  const res1 = sanitizeLungRADSReport(aiReport, rawInput);
  const res2 = ClinicalSynthesizer.sanitizeLungRADSReport(aiReport, rawInput);
  assert.strictEqual(res1, res2, "Hai phương thức phải trả về kết quả giống nhau 100%");
});

// Case 9: Closing sentence remains intact at the very end of description line
runTest("Câu kết chuẩn 'Không thấy dày tổ chức kẽ...' luôn ở cuối dòng", () => {
  const rawInput = `Calcified nodule measuring 4×4mm, oblique fissure of right lung  (SE304, IM269).`;
  const aiReport = `-- Phổi phải: Thuỳ trên có 1 nốt đặc kích thước 3×2 mm (đường kính trung bình 2.5 mm). Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
-- Phổi trái: trường phổi sáng đều. Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
Kết luận:
Hình ảnh nốt đặc thuỳ trên phổi phải (Lung-RADS 2). Nốt vôi hoá phổi phải (Lung-RADS 1).`;

  const fixed = sanitizeLungRADSReport(aiReport, rawInput);
  const pPhai = fixed.split("\n")[0];
  assert(pPhai.endsWith("Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang."), "Câu kết phải nằm ở cuối cùng của dòng");
});

// Case 10: System prompt contains explicit fissure and calcified nodule rules
runTest("LUNG_RADS_SYSTEM_PROMPT chứa đầy đủ quy tắc rãnh liên thuỳ và nốt vôi hoá", () => {
  assert(defaultsCode.includes("QUY TẮC BẮT BUỘC VỀ NỐT Ở RÃNH LIÊN THUỲ"), "Phải có tiêu đề quy tắc rãnh liên thuỳ");
  assert(/oblique fissure/i.test(defaultsCode), "Phải có từ khóa oblique fissure");
  assert(/horizontal fissure/i.test(defaultsCode), "Phải có từ khóa horizontal fissure");
  assert(/rãnh liên thuỳ chếch/i.test(defaultsCode), "Phải có thuật ngữ tiếng Việt rãnh liên thuỳ chếch");
});

// Case 11: Audit #1 - Dimension Collision (4x4mm solid in upper lobe + 4x4mm calcified in oblique fissure)
runTest("Audit #1: Không bỏ sót nốt rãnh liên thuỳ khi trùng kích thước (4x4mm) với nốt ở thuỳ khác", () => {
  const rawInput = `Solid nodule measuring 4×4mm, right upper lobe/apical segment (SE3, IM50).
Calcified nodule measuring 4×4mm, oblique fissure of right lung (SE3, IM269).`;
  const aiReport = `-- Phổi phải: Thuỳ trên có 1 nốt đặc kích thước 4×4 mm (đường kính trung bình 4 mm). Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
-- Phổi trái: trường phổi sáng đều, không thấy tổn thương dạng nốt hoặc dạng khối. Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
Kết luận:
Hình ảnh nốt đặc thuỳ trên phổi phải (Lung-RADS 2). Nốt vôi hoá phổi phải (Lung-RADS 1).`;

  const fixed = sanitizeLungRADSReport(aiReport, rawInput);
  assert(fixed.includes("Rãnh liên thuỳ chếch có 1 nốt vôi hoá kích thước 4×4 mm."), "Phải bổ sung nốt vôi hoá 4x4mm dù thuỳ trên đã có nốt đặc 4x4mm");
});

// Case 12: Audit #2 - Same-Fissure Nodule Merging
runTest("Audit #2: Gộp nhiều nốt cùng loại cùng độ Lung-RADS trong cùng rãnh liên thuỳ chếch thành 1 câu", () => {
  const aiReport = `-- Phổi phải: Rãnh liên thuỳ chếch có 1 nốt đặc kích thước 3×2 mm (đường kính trung bình 3 mm). Rãnh liên thuỳ chếch có 1 nốt đặc kích thước 4×3 mm (đường kính trung bình 4 mm). Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
-- Phổi trái: trường phổi sáng đều. Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
Kết luận:
Hình ảnh vài nốt đặc phổi phải (Lung-RADS 2).`;

  const fixed = sanitizeLungRADSReport(aiReport, "");
  assert(fixed.includes("Rãnh liên thuỳ chếch có 2 nốt đặc, nốt lớn kích thước 4×3 mm (đường kính trung bình 4 mm)."), "Phải gộp 2 nốt đặc ở rãnh liên thuỳ chếch thành 1 câu");
});

// Case 13: Audit #3 - Contradictory Normal Text Cleanup
runTest("Audit #3: Tự động xoá câu 'trường phổi sáng đều, không thấy tổn thương...' khi chèn nốt bị sót", () => {
  const rawInput = `Calcified nodule measuring 4×4mm, oblique fissure of right lung (SE3, IM269).`;
  const aiReport = `-- Phổi phải: trường phổi sáng đều, không thấy tổn thương dạng nốt hoặc dạng khối. Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
-- Phổi trái: trường phổi sáng đều, không thấy tổn thương dạng nốt hoặc dạng khối. Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
Kết luận:
Nốt vôi hoá phổi phải (Lung-RADS 1).`;

  const fixed = sanitizeLungRADSReport(aiReport, rawInput);
  const pPhai = fixed.split("\n")[0];
  assert(!pPhai.includes("không thấy tổn thương dạng nốt"), "Phải xoá câu bình thường mâu thuẫn ở phổi phải");
  assert(pPhai.includes("-- Phổi phải: Rãnh liên thuỳ chếch có 1 nốt vôi hoá kích thước 4×4 mm."), "Câu mô tả phổi phải phải bắt đầu mạch lạc");
});

// Case 14: Audit #4a - Reverse Conclusion Guard (Description has calcified nodule, Conclusion forgot Lung-RADS 1)
runTest("Audit #4a: Tự động bổ sung 'Nốt vôi hoá ... (Lung-RADS 1).' vào Kết luận nếu Mô tả có nốt vôi hoá", () => {
  const aiReport = `-- Phổi phải: Thuỳ trên có 1 nốt đặc kích thước 4×3 mm (đường kính trung bình 3.5 mm). Rãnh liên thuỳ chếch có 1 nốt vôi hoá kích thước 4×4 mm. Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
-- Phổi trái: trường phổi sáng đều. Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
Kết luận:
Hình ảnh nốt đặc thuỳ trên phổi phải (Lung-RADS 2).`;

  const fixed = sanitizeLungRADSReport(aiReport, "");
  assert(fixed.includes("Nốt vôi hoá phổi phải (Lung-RADS 1)."), "Kết luận phải tự động được thêm Nốt vôi hoá phổi phải (Lung-RADS 1)");
});

// Case 15: Audit #4b - Strip erroneous mean diameter from calcified nodule
runTest("Audit #4b: Tự động xoá '(đường kính trung bình ... mm)' nếu AI ghi thừa cho nốt vôi hoá", () => {
  const aiReport = `-- Phổi phải: Thuỳ dưới có 1 nốt vôi hoá kích thước 4×4 mm (đường kính trung bình 4 mm). Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
-- Phổi trái: trường phổi sáng đều. Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
Kết luận:
Nốt vôi hoá thuỳ dưới phổi phải (Lung-RADS 1).`;

  const fixed = sanitizeLungRADSReport(aiReport, "");
  assert(fixed.includes("Thuỳ dưới có 1 nốt vôi hoá kích thước 4×4 mm."), "Phải giữ kích thước nốt vôi hoá");
  assert(!fixed.includes("đường kính trung bình"), "Phải xoá đường kính trung bình khỏi nốt vôi hoá");
});

// Case 16: Audit #5a - Laterality Hallucination Guard (fb_20261026_045433_473648)
runTest("Audit #5a (fb_20261026_045433): Sửa 'hai phổi' thành 'phổi phải' khi phổi trái hoàn toàn bình thường", () => {
  const aiReport = `-- Phổi phải: Thuỳ trên có 1 nốt kính mờ kích thước 3×2 mm (đường kính trung bình 2.5 mm). Thuỳ giữa có 2 nốt đặc, nốt lớn kích thước 5×4 mm (đường kính trung bình 4.5 mm). Thuỳ dưới có 1 nốt đặc kích thước 3×3 mm (đường kính trung bình 3 mm). Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
-- Phổi trái: trường phổi sáng đều, không thấy tổn thương dạng nốt hoặc dạng khối. Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
Kết luận:
Hình ảnh vài nốt đặc và kính mờ hai phổi (Lung-RADS 2).`;

  const fixed = sanitizeLungRADSReport(aiReport, "");
  assert(fixed.includes("Hình ảnh vài nốt đặc và kính mờ phổi phải (Lung-RADS 2)."), "Phải sửa 'hai phổi' thành 'phổi phải'");
  assert(!fixed.includes("hai phổi"), "Không được còn chữ 'hai phổi'");
});

// Case 17: Audit #5b - Wording Guard (fb_20261105_040355_435995 & fb_20261026_072537_537189)
runTest("Audit #5b (fb_20261105_040355 & fb_20261026_072537): Chuẩn hoá 'vài nốt đặc và kính mờ' & sửa 'thuỳ trái/phải'", () => {
  const aiReport = `-- Phổi phải: Thuỳ trên có 1 nốt đặc kích thước 4×2 mm (đường kính trung bình 3 mm). Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
-- Phổi trái: Thuỳ trên có 1 nốt kính mờ kích thước 7×6 mm (đường kính trung bình 7 mm). Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
Kết luận:
Hình ảnh nốt đặc và kính mờ hai phổi (Lung-RADS 2). Nốt vôi hoá thuỳ trái (Lung-RADS 1).`;

  const fixed = sanitizeLungRADSReport(aiReport, "");
  assert(fixed.includes("Hình ảnh vài nốt đặc và kính mờ hai phổi (Lung-RADS 2)."), "Phải chuẩn hoá thành 'Hình ảnh vài nốt đặc và kính mờ hai phổi'");
  assert(fixed.includes("Nốt vôi hoá phổi trái (Lung-RADS 1)."), "Phải sửa 'thuỳ trái' thành 'phổi trái'");
});

// Case 18: Audit #5c - Bilingual Chinese/English PACS separator & 3mmx2mm format
runTest("Audit #5c: Hỗ trợ báo cáo PACS song ngữ Trung-Anh (dấu 。 và định dạng 3mm×2mm)", () => {
  const rawInput = `双肺多发结节。Calcified nodule measuring 3mm×2mm, oblique fissure of right lung (SE2, IM125)。`;
  const aiReport = `-- Phổi phải: trường phổi sáng đều, không thấy tổn thương dạng nốt hoặc dạng khối. Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
-- Phổi trái: trường phổi sáng đều, không thấy tổn thương dạng nốt hoặc dạng khối. Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
Kết luận:
Nốt vôi hoá phổi phải (Lung-RADS 1).`;

  const fixed = sanitizeLungRADSReport(aiReport, rawInput);
  assert(fixed.includes("Rãnh liên thuỳ chếch có 1 nốt vôi hoá kích thước 3×2 mm."), "Phải tách được câu bằng dấu chấm câu tiếng Trung (。) và chuẩn hoá 3mm×2mm -> 3×2 mm");
});

// Case 19: Ca fb_20261110_022249 & fb_20261110_021637 - Chống bịa nốt vôi hoá từ "No significant calcification in the coronary arteries" & Chống lặp đoạn Trung thất/Động mạch vành
runTest("Ca fb_20261110_022249 & fb_20261110_021637: Chống bịa nốt vôi hoá từ mạch vành & xoá dòng mẫu RIS lặp lại", () => {
  const rawInput = `Bilateral thoracic cavity is symmetrical. The texture of both lungs was partially clear. Bilateral lung exhibits lucent areas with air content.双肺多发结节，分别为：left lower lobe/posterior basal segment（SE3，IM206）见Solid结节，大小约4mm×3mm，可见Undefined征象。right upper lobe/apical segment（SE3，IM448）见Solid结节，大小约3mm×3mm，可见Undefined征象。right upper lobe/posterior segment（SE3，IM373）见Pure ground glass结节，大小约4mm×3mm，可见Undefined征象。right lower lobe/superior segment（SE3，IM268）见Solid结节，大小约4mm×3mm，可见Undefined征象。right lower lobe/superior segment（SE3，IM319）见Solid结节，大小约3mm×3mm，可见Undefined征象。Trachea and bronchi are unobstructed. No obvious abnormalities in the esophagus. No enlarged lymph nodes in the hilum and mediastinum. No significant calcification in the coronary arteries. Normal cardiomegaly size. No significant pleural effusion in the chest cavity. No obvious abnormalities in the soft tissues of the chest wall. Localized pleural thickening on the right side.`;
  const aiReport = `KỸ THUẬT: Chụp CLVT (từ 1- 32 dãy) lồng ngực, độ dày lớp cắt 1.25mm không tiêm thuốc cản quang.  
MÔ TẢ:
-- Phổi phải: Thuỳ trên có 1 nốt đặc kích thước 3×3 mm (đường kính trung bình 3 mm); 1 nốt kính mờ kích thước 4×3 mm (đường kính trung bình 3.5 mm). Thuỳ dưới có 2 nốt đặc, nốt lớn kích thước 4×4 mm (đường kính trung bình 4 mm). Có 1 nốt vôi hoá. Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
-- Phổi trái: Thuỳ dưới có 1 nốt đặc kích thước 4×3 mm (đường kính trung bình 3.5 mm). Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
-- Trung thất cân đối. Không thấy khối choán chỗ hay hạch to trong trung thất.
-- Không thấy tràn khí, tràn dịch khoang màng phổi hai bên. Dày màng phổi khu trú bên phải. 
-- Xương và phần mềm thành ngực không thấy bất thường. 
-- Động mạch vành: Không thấy hình cản quang vôi hoá 
-- Động mạch chủ ngực: không thấy hình ảnh phình, vôi hóa.
Kết luận:
Hình ảnh vài nốt đặc và kính mờ hai phổi (Lung-RADS 2). Nốt vôi hoá phổi phải (Lung-RADS 1).`;

  const fixed = sanitizeLungRADSReport(aiReport, rawInput);
  assert(!fixed.includes("vôi hoá") && !fixed.includes("vôi hóa"), "Bản gốc không có nốt vôi hoá thì kết quả không được có vôi hoá");
  assert(!fixed.includes("Trung thất cân đối"), "Không được chứa dòng Trung thất gây lặp trên RIS");
  assert(!fixed.includes("KỸ THUẬT:"), "Không được chứa dòng KỸ THUẬT");
  assert(fixed.includes("Hình ảnh vài nốt đặc và kính mờ hai phổi (Lung-RADS 2)."), "Giữ nguyên kết luận Lung-RADS 2 chuẩn");
});

// Case 20: Ca fb_20261107_045634 - "phổi trái có vôi hoá đâu?"
runTest("Ca fb_20261107_045634: Phổi trái không có vôi hoá trong bản gốc -> Xoá vôi hoá phổi trái và sửa Kết luận về phổi phải", () => {
  const rawInput = `Multiple nodules are found in the lungs. 
Solid nodule measuring 3×2mm, left upper lobe/apicoposterior segment  (SE304, IM80). 
Calcified nodule measuring 3×3mm, right upper lobe/anterior segment  (SE304, IM136). 
Calcified nodule measuring 4×4mm, right middle lobe/medial segment  (SE304, IM286).`;
  const aiReport = `-- Phổi phải: Thuỳ trên có 1 nốt vôi hoá kích thước 3×3 mm. Thuỳ giữa có 1 nốt vôi hoá kích thước 4×4 mm. Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
-- Phổi trái: Thuỳ trên có 1 nốt đặc kích thước 3×2 mm (đường kính trung bình 2.5 mm). Có 1 nốt vôi hoá. Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
Kết luận:
Hình ảnh nốt đặc thuỳ trên phổi trái (Lung-RADS 2). Vài nốt vôi hoá hai phổi (Lung-RADS 1).`;

  const fixed = sanitizeLungRADSReport(aiReport, rawInput);
  const pTrai = fixed.split("\n")[1];
  assert(!pTrai.includes("vôi hoá"), "Phổi trái tuyệt đối không được có nốt vôi hoá");
  assert(fixed.includes("Vài nốt vôi hoá phổi phải (Lung-RADS 1)."), "Kết luận phải sửa 'hai phổi' thành 'phổi phải'");
});

// Case 21: Ca fb_20261110_010651 - "đường kính trung bình dưới 6mm là Lungrads 2 chứ"
runTest("Ca fb_20261110_010651: Nốt đặc 6x4mm (đường kính trung bình 5mm < 6mm) tự động hạ từ Lung-RADS 3 về Lung-RADS 2 và gộp câu", () => {
  const aiReport = `-- Phổi phải: Thuỳ trên có 1 nốt đặc kích thước 6×4 mm (đường kính trung bình 5 mm), co kéo màng phổi; 2 nốt đặc, nốt lớn kích thước 3×3 mm (đường kính trung bình 3 mm); 1 nốt vôi hoá kích thước 3×2 mm. Thuỳ dưới có 1 nốt đặc kích thước 27×19 mm (đường kính trung bình 23 mm), bờ tua gai, thùy múi, co kéo màng phổi, giãn phế quản trong nốt. Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
-- Phổi trái: Thuỳ trên có 1 nốt vôi hoá kích thước 3×3 mm. Thuỳ dưới có 1 nốt kính mờ kích thước 7×6 mm (đường kính trung bình 7 mm); 1 nốt vôi hoá kích thước 3×3 mm. Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
Kết luận:
Hình ảnh nốt đặc thuỳ dưới phổi phải (Lung-RADS 4X). Nốt đặc thuỳ trên phổi phải (Lung-RADS 3). Nốt kính mờ thuỳ dưới phổi trái (Lung-RADS 2). Vài nốt vôi hoá hai phổi (Lung-RADS 1).`;

  const fixed = sanitizeLungRADSReport(aiReport, "");
  assert(!fixed.includes("Lung-RADS 3"), "Không được còn Lung-RADS 3 vì đường kính trung bình 5mm < 6mm");
  assert(fixed.includes("Nốt đặc thuỳ trên phổi phải và nốt kính mờ thuỳ dưới phổi trái (Lung-RADS 2)."), "Phải hạ về Lung-RADS 2 và gộp chung câu với nốt kính mờ thuỳ dưới phổi trái");
});

// Case 22: Ca fb_20261105_014457 - "kích thước này là Lungrads 4B chứ" (14x12mm = 13mm kèm co kéo màng phổi)
runTest("Ca fb_20261105_014457: Nốt đặc 14x12mm (đường kính trung bình 13mm) kèm co kéo màng phổi tự động nâng từ 4A lên 4B", () => {
  const aiReport = `-- Phổi phải: Thuỳ trên có 1 nốt kính mờ kích thước 7×6 mm (đường kính trung bình 7 mm). Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
-- Phổi trái: Thuỳ trên có 1 nốt đặc kích thước 14×12 mm (đường kính trung bình 13 mm), co kéo màng phổi. Ngoài ra thuỳ trên có 3 nốt đặc, nốt lớn kích thước 4×4 mm (đường kính trung bình 4 mm). Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
Kết luận:
Hình ảnh nốt đặc thuỳ trên phổi trái (Lung-RADS 4A). Vài nốt đặc và kính mờ hai phổi (Lung-RADS 2).`;

  const fixed = sanitizeLungRADSReport(aiReport, "");
  assert(fixed.includes("Hình ảnh nốt đặc thuỳ trên phổi trái (Lung-RADS 4B)."), "Phải nâng từ Lung-RADS 4A lên Lung-RADS 4B");
});

// Case 23: Ca fb_20261107_031118 & fb_20261107_024759 - Xoá "Ngoài ra" khi chuyển thuỳ khác & rút gọn câu kết luận
runTest("Ca fb_20261107_031118 & fb_20261107_024759: Xoá 'Ngoài ra' khi chuyển sang thuỳ dưới & rút gọn 'hai phổi và hình ảnh'", () => {
  const aiReport = `-- Phổi phải: Thuỳ dưới có 4 nốt đặc, nốt lớn kích thước 4×3 mm (đường kính trung bình 3.5 mm). Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
-- Phổi trái: Thuỳ trên có 2 nốt đặc, nốt lớn kích thước 4×2 mm (đường kính trung bình 3 mm). Ngoài ra thuỳ dưới có 3 nốt đặc, nốt lớn kích thước 5×4 mm (đường kính trung bình 4.5 mm). Dày màng phổi khu trú bên trái. Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
Kết luận:
Hình ảnh vài nốt kính mờ hai phổi và hình ảnh vài nốt đặc hai phổi (Lung-RADS 2).`;

  const fixed = sanitizeLungRADSReport(aiReport, "");
  assert(!fixed.includes("Ngoài ra thuỳ dưới"), "Phải xoá 'Ngoài ra' khi chuyển từ thuỳ trên sang thuỳ dưới");
  assert(fixed.includes("Thuỳ dưới có 3 nốt đặc"), "Phải bắt đầu câu thuỳ dưới bằng 'Thuỳ dưới có'");
  assert(!fixed.includes("Dày màng phổi khu trú"), "Phải xoá câu dày màng phổi khu trú khỏi dòng nhu mô phổi");
  assert(fixed.includes("Hình ảnh vài nốt kính mờ và nốt đặc hai phổi (Lung-RADS 2)."), "Phải rút gọn câu kết luận");
});

// Case 24: Lung-RADS v2026 - Whole-mm rounding (half-up)
runTest("Lung-RADS v2026 #24: Làm tròn trục & đường kính trung bình đến số nguyên mm gần nhất (half-up)", () => {
  const aiReport = `-- Phổi phải: Thuỳ trên có 1 nốt đặc kích thước 3×2 mm (đường kính trung bình 2.5 mm). Thuỳ giữa có 1 nốt đặc kích thước 4.4×3.2 mm (đường kính trung bình 3.8 mm). Thuỳ dưới có 1 nốt đặc kích thước 6×5 mm (đường kính trung bình 5.5 mm). Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
-- Phổi trái: Thuỳ trên có 1 nốt đặc kích thước 8×7 mm (đường kính trung bình 7.5 mm). Thuỳ dưới có 1 nốt đặc kích thước 15×14 mm (đường kính trung bình 14.5 mm). Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
Kết luận:
Hình ảnh nốt đặc thuỳ dưới phổi trái (Lung-RADS 4B).`;

  const fixed = sanitizeLungRADSReport(aiReport, "");
  assert(fixed.includes("3×2 mm (đường kính trung bình 3 mm)"), "3×2 mm -> 3 mm");
  assert(fixed.includes("4×3 mm (đường kính trung bình 4 mm)"), "4.4×3.2 mm -> 4×3 mm (4 mm)");
  assert(fixed.includes("6×5 mm (đường kính trung bình 6 mm)"), "6×5 mm -> 6 mm");
  assert(fixed.includes("8×7 mm (đường kính trung bình 8 mm)"), "8×7 mm -> 8 mm");
  assert(fixed.includes("15×14 mm (đường kính trung bình 15 mm)"), "15×14 mm -> 15 mm");
  assert(!/\.\d+\s*mm/.test(fixed), "Không được còn số thập phân ở kích thước hoặc đường kính trung bình");
});

// Case 25: Lung-RADS v2026 - Solid 6x5 mm rounds to 6 mm -> stays Lung-RADS 3
runTest("Lung-RADS v2026 #25: Nốt đặc 6×5 mm làm tròn thành 6 mm (>= 6 mm) giữ nguyên Lung-RADS 3", () => {
  const aiReport = `-- Phổi phải: Thuỳ trên có 1 nốt đặc kích thước 6×5 mm (đường kính trung bình 6 mm). Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
-- Phổi trái: trường phổi sáng đều, không thấy tổn thương dạng nốt hoặc dạng khối. Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
Kết luận:
Hình ảnh nốt đặc thuỳ trên phổi phải (Lung-RADS 3).`;

  const fixed = sanitizeLungRADSReport(aiReport, "");
  assert(fixed.includes("Hình ảnh nốt đặc thuỳ trên phổi phải (Lung-RADS 3)."), "Nốt đặc 6×5 mm = 6 mm phải giữ nguyên Lung-RADS 3");
});

// Case 26: Lung-RADS v2026 - Pure GGN < 6 mm downgrades from Lung-RADS 2 to Lung-RADS 1 without fake calcified nodule
runTest("Lung-RADS v2026 #26: Nốt kính mờ thuần tuý < 6 mm (4×3 mm = 4 mm, 6×4 mm = 5 mm) tự động hạ về Lung-RADS 1 và không bịa nốt vôi hoá", () => {
  const aiReport = `-- Phổi phải: Thuỳ trên có 1 nốt kính mờ kích thước 4×3 mm (đường kính trung bình 3.5 mm). Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
-- Phổi trái: Thuỳ dưới có 1 nốt kính mờ kích thước 6×4 mm (đường kính trung bình 5 mm). Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
Kết luận:
Hình ảnh vài nốt kính mờ hai phổi (Lung-RADS 2).`;

  const fixed = sanitizeLungRADSReport(aiReport, "");
  assert(fixed.includes("Hình ảnh vài nốt kính mờ hai phổi (Lung-RADS 1)."), "Nốt kính mờ < 6 mm phải tự động hạ từ Lung-RADS 2 về Lung-RADS 1");
  assert(!fixed.includes("Lung-RADS 2"), "Không được còn Lung-RADS 2");
  assert(!fixed.includes("vôi hoá"), "Không được tự chèn nốt vôi hoá giả khi Lung-RADS 1 là do nốt kính mờ < 6 mm");
});

// Case 27: Lung-RADS v2026 - Pure GGN 6x5 mm (6 mm, Lung-RADS 2) stays Lung-RADS 2 and is NOT merged with GGN 4x3 mm (4 mm, Lung-RADS 1)
runTest("Lung-RADS v2026 #27: Nốt kính mờ 6×5 mm (6 mm, Lung-RADS 2) không bị gộp với nốt kính mờ 4×3 mm (4 mm, Lung-RADS 1) trong cùng thuỳ", () => {
  const aiReport = `-- Phổi phải: Thuỳ trên có 1 nốt kính mờ kích thước 6×5 mm (đường kính trung bình 6 mm). Ngoài ra thuỳ trên có 1 nốt kính mờ kích thước 4×3 mm (đường kính trung bình 4 mm). Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
-- Phổi trái: trường phổi sáng đều. Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
Kết luận:
Hình ảnh nốt kính mờ thuỳ trên phổi phải (Lung-RADS 2).`;

  const fixed = sanitizeLungRADSReport(aiReport, "");
  assert(fixed.includes("Thuỳ trên có 1 nốt kính mờ kích thước 6×5 mm (đường kính trung bình 6 mm)."), "Giữ riêng câu nốt kính mờ 6 mm");
  assert(fixed.includes("Ngoài ra thuỳ trên có 1 nốt kính mờ kích thước 4×3 mm (đường kính trung bình 4 mm)."), "Không được gộp nốt kính mờ Lung-RADS 1 với Lung-RADS 2");
  assert(fixed.includes("(Lung-RADS 2)."), "Vẫn giữ Lung-RADS 2 vì có nốt kính mờ 6 mm");
});

// Case 28: Lung-RADS v2026 - Mixed Lung-RADS 1 (GGN < 6 mm + calcified nodule)
runTest("Lung-RADS v2026 #28: Kết hợp nốt kính mờ < 6 mm (Lung-RADS 1) và nốt vôi hoá ở phổi còn lại vẫn đồng bộ & gộp đúng 1 câu Lung-RADS 1", () => {
  const aiReport = `-- Phổi phải: Thuỳ trên có 1 nốt kính mờ kích thước 4×3 mm (đường kính trung bình 4 mm). Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
-- Phổi trái: Thuỳ dưới có 1 nốt vôi hoá kích thước 4×4 mm. Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
Kết luận:
Hình ảnh nốt kính mờ thuỳ trên phổi phải (Lung-RADS 2).`;

  const fixed = sanitizeLungRADSReport(aiReport, "");
  assert(fixed.includes("Hình ảnh nốt kính mờ thuỳ trên phổi phải và nốt vôi hoá thuỳ dưới phổi trái (Lung-RADS 1)."), "Phải hạ kính mờ < 6 mm về Lung-RADS 1, tự bổ sung nốt vôi hoá thuỳ dưới phổi trái và gộp chung 1 câu (Lung-RADS 1)");
});

// Case 29: Lung-RADS v2026 - Solid 15x14 mm (rounds to 15 mm) upgrades from 4A to 4B
runTest("Lung-RADS v2026 #29: Nốt đặc 15×14 mm làm tròn thành 15 mm tự động nâng từ Lung-RADS 4A lên 4B", () => {
  const aiReport = `-- Phổi phải: Thuỳ dưới có 1 nốt đặc kích thước 15×14 mm (đường kính trung bình 14.5 mm). Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
-- Phổi trái: trường phổi sáng đều. Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
Kết luận:
Hình ảnh nốt đặc thuỳ dưới phổi phải (Lung-RADS 4A).`;

  const fixed = sanitizeLungRADSReport(aiReport, "");
  assert(fixed.includes("Hình ảnh nốt đặc thuỳ dưới phổi phải (Lung-RADS 4B)."), "15×14 mm = 15 mm phải tự động nâng lên Lung-RADS 4B");
});

// Case 30: Lung-RADS v2026 prompt & ClinicalSynthesizer parity check
runTest("Lung-RADS v2026 #30: Prompt chứa đầy đủ quy tắc ACR Lung-RADS v2026 và ClinicalSynthesizer đồng bộ với defaults.js", () => {
  assert(defaultsCode.includes("Lung-RADS v2026"), "Phải có nhãn Lung-RADS v2026");
  assert(defaultsCode.includes(">= 2 mm"), "Phải có ngưỡng tăng trưởng >= 2 mm");
  assert(/juxtapleural/i.test(defaultsCode) && defaultsCode.includes("< 10 mm"), "Phải có quy tắc nốt tiếp giáp màng phổi < 10 mm");
  assert(/nang phổi/i.test(defaultsCode) && /nốt đường thở/i.test(defaultsCode), "Phải có quy tắc nang phổi và nốt đường thở");

  const sample = `-- Phổi phải: Thuỳ trên có 1 nốt kính mờ kích thước 4×3 mm (đường kính trung bình 3.5 mm). Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
-- Phổi trái: Thuỳ dưới có 1 nốt đặc kích thước 6×5 mm (đường kính trung bình 5.5 mm). Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
Kết luận:
Hình ảnh nốt đặc thuỳ dưới phổi trái (Lung-RADS 3). Nốt kính mờ thuỳ trên phổi phải (Lung-RADS 2).`;
  assert.strictEqual(sanitizeLungRADSReport(sample, ""), ClinicalSynthesizer.sanitizeLungRADSReport(sample, ""), "defaults.js và ClinicalSynthesizer phải khớp nhau 100%");
});

// Case 31: Compact nodule size OFF (default) keeps mean diameter
runTest("Compact Size #31: Mặc định (compactNoduleSize: false) giữ nguyên '(đường kính trung bình 3 mm)'", () => {
  const aiReport = `-- Phổi phải: Thuỳ trên có 1 nốt đặc kích thước 3×3 mm (đường kính trung bình 3 mm). Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
-- Phổi trái: trường phổi sáng đều. Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
Kết luận:
Hình ảnh nốt đặc thuỳ trên phổi phải (Lung-RADS 2).`;
  const resDefault = sanitizeLungRADSReport(aiReport, "");
  const resFalse = sanitizeLungRADSReport(aiReport, "", { compactNoduleSize: false });
  assert(resDefault.includes("kích thước 3×3 mm (đường kính trung bình 3 mm)."), "Mặc định phải giữ đường kính trung bình");
  assert(resFalse.includes("kích thước 3×3 mm (đường kính trung bình 3 mm)."), "compactNoduleSize: false phải giữ đường kính trung bình");
  assert(defaultsCode.includes('COMPACT_NODULE_SIZE: "autoris_compact_nodule_size"'), "Thiếu STORAGE_KEYS.COMPACT_NODULE_SIZE");
  assert(defaultsCode.includes("compactNoduleSize: false"), "Thiếu DEFAULT_CONFIG.compactNoduleSize: false");
});

// Case 32: Compact nodule size ON removes mean diameter cleanly without losing punctuation or newlines
runTest("Compact Size #32: Bật compactNoduleSize rút gọn 'kích thước 3×3 mm' giữ nguyên dấu phẩy, xuống dòng và nốt vôi hoá", () => {
  const aiReport = `-- Phổi phải: Thuỳ trên có 1 nốt đặc kích thước 3×3 mm (đường kính trung bình 3 mm). Thuỳ dưới có 1 nốt đặc kích thước 7×5 mm (đường kính trung bình 6 mm), co kéo màng phổi. Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
-- Phổi trái: Thuỳ giữa có 1 nốt vôi hoá kích thước 4×4 mm. Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
Kết luận:
Hình ảnh nốt đặc thuỳ dưới phổi phải (Lung-RADS 3). Nốt đặc thuỳ trên phổi phải (Lung-RADS 2). Nốt vôi hoá phổi trái (Lung-RADS 1).`;
  const compact = sanitizeLungRADSReport(aiReport, "", { compactNoduleSize: true });
  assert(compact.includes("kích thước 3×3 mm."), "Phải rút gọn 3×3 mm.");
  assert(compact.includes("kích thước 7×5 mm, co kéo màng phổi."), "Phải giữ đúng dấu phẩy ngay sau mm");
  assert(compact.includes("1 nốt vôi hoá kích thước 4×4 mm."), "Nốt vôi hoá không bị ảnh hưởng");
  assert(!/đường\s+kính\s+trung\s+bình/i.test(compact), "Không được còn cụm đường kính trung bình");
  assert(compact.includes("\n-- Phổi trái:"), "Phải giữ nguyên xuống dòng trước Phổi trái");
  assert(compact.includes("\nKết luận:\n"), "Phải giữ nguyên xuống dòng trước Kết luận");
});

// Case 33: Compact nodule size ON still enforces Lung-RADS v2026 rules accurately
runTest("Compact Size #33: Bật compactNoduleSize vẫn kiểm định chính xác biên ACR Lung-RADS v2026 (6×5 -> 3, pGGN 4×3 -> 1, 15×14 -> 4B)", () => {
  const aiReport = `-- Phổi phải: Thuỳ trên có 1 nốt kính mờ kích thước 4×3 mm (đường kính trung bình 3.5 mm). Thuỳ giữa có 1 nốt đặc kích thước 6×5 mm (đường kính trung bình 5.5 mm). Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
-- Phổi trái: Thuỳ dưới có 1 nốt đặc kích thước 15×14 mm (đường kính trung bình 14.5 mm). Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
Kết luận:
Hình ảnh nốt đặc thuỳ dưới phổi trái (Lung-RADS 4A). Nốt đặc thuỳ giữa phổi phải (Lung-RADS 2). Nốt kính mờ thuỳ trên phổi phải (Lung-RADS 2).`;
  const compact = sanitizeLungRADSReport(aiReport, "", { compactNoduleSize: true });
  assert(compact.includes("kích thước 4×3 mm."), "pGGN 4×3 mm gọn");
  assert(compact.includes("kích thước 6×5 mm."), "Solid 6×5 mm gọn");
  assert(compact.includes("kích thước 15×14 mm."), "Solid 15×14 mm gọn");
  assert(compact.includes("(Lung-RADS 4B)"), "15×14 mm vẫn phải nâng lên Lung-RADS 4B");
  assert(compact.includes("kính mờ thuỳ trên phổi phải (Lung-RADS 1)"), "pGGN 4×3 mm vẫn phải hạ về Lung-RADS 1");
  assert(!/đường\s+kính\s+trung\s+bình/i.test(compact), "Không được còn đường kính trung bình");
});

// Case 34: Parity check between defaults.js and ClinicalSynthesizer in compact mode
runTest("Compact Size #34: defaults.js và ClinicalSynthesizer đồng bộ 100% khi bật compactNoduleSize", () => {
  const sample = `-- Phổi phải: Thuỳ trên có 1 nốt kính mờ kích thước 4×3 mm (đường kính trung bình 3.5 mm). Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
-- Phổi trái: Thuỳ dưới có 1 nốt đặc kích thước 3×3 mm (đường kính trung bình 3 mm). Không thấy dày tổ chức kẽ, không thấy giãn phế quản, phế nang.
Kết luận:
Hình ảnh nốt đặc thuỳ dưới phổi trái (Lung-RADS 2). Nốt kính mờ thuỳ trên phổi phải (Lung-RADS 2).`;
  assert.strictEqual(
    sanitizeLungRADSReport(sample, "", { compactNoduleSize: true }),
    ClinicalSynthesizer.sanitizeLungRADSReport(sample, "", { compactNoduleSize: true }),
    "defaults.js và ClinicalSynthesizer phải khớp nhau 100% ở chế độ gọn"
  );
  assert.strictEqual(
    stripMeanDiameterFromReport("kích thước 3×3 mm (đường kính trung bình 3 mm)."),
    ClinicalSynthesizer.stripMeanDiameterFromReport("kích thước 3×3 mm (đường kính trung bình 3 mm)."),
    "stripMeanDiameterFromReport phải khớp nhau"
  );
});

console.log("======================================================");
console.log(`KẾT QUẢ KIỂM THỬ: ${passed}/${total} test cases passed.`);
if (passed === total) {
  console.log(`🎉 TOÀN BỘ ${total}/${total} BÀI TEST AUDIT RÃNH LIÊN THUỲ & LUNGRADS ĐÃ VƯỢT QUA 100%!`);
} else {
  process.exit(1);
}
