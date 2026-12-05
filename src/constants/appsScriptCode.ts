export const APPS_SCRIPT_CODE = `/**
 * =========================================================================
 * Google Apps Script (v2.0 - Daily Batch Edition)
 * ระบบรายงานสถานการณ์สถานีขนถ่ายอ้อย โรงงานน้ำตาลราชสีมา ปีการผลิต 2569/70
 * =========================================================================
 *
 * ใช้ Google Sheets + Google Drive เพียงอย่างเดียว (ไม่ใช้ Firebase)
 * Google Sheet ID เริ่มต้น: 1sWtO4fwScHbvDmu0PrGhFn3__k4QIBjlvDe70Rdokjw
 *
 * ความสามารถหลัก:
 * 1. Batch Read (doGet): ดึงข้อมูลรายวัน (?date=YYYY-MM-DD), รายเดือน (?month=YYYY-MM)
 *    หรือทั้งหมด (?date=all) พร้อมรายงานอ้อยตกหล่นและการตั้งค่าสถานีในคำขอเดียว
 * 2. Batch Write (doPost -> action: "batchSaveRecords"): บันทึก/อัปเดตหลายช่วงเวลา
 *    (ครบ 24 ช่วงเวลา) หรือหลายสถานีพร้อมกันในคำขอเดียว ลดปัญหา Quota limit exceeded
 * 3. Delete By Date (doPost -> action: "deleteByDate"): ลบข้อมูลทั้งหมดของวันที่เลือก
 *    แบบ Batch Rewrite เพื่อรีเซ็ตวันนั้นและเริ่มบันทึกวันใหม่ได้ทันที
 * 4. รองรับคำสั่งรายรายการเดิมทั้งหมด:
 *    - addRecord, updateRecord, deleteRecord
 *    - addFallenCaneRecord, deleteFallenCaneRecord
 *    - saveStationConfig
 * 5. แยกโฟลเดอร์รูปภาพรายวันใน Google Drive อัตโนมัติ (ที่เดียวกับ Google Sheet)
 *
 * วิธี Deploy เป็น Web App:
 * 1. เปิด Google Sheet เป้าหมาย > เมนู "ส่วนขยาย (Extensions)" > "Apps Script"
 *    หรือไปที่ https://script.google.com แล้วเปิดโปรเจกต์เดิม
 * 2. วางโค้ดนี้แทนที่โค้ดเดิมทั้งหมดใน Code.gs แล้วกด บันทึก (Ctrl+S)
 * 3. กด "การทำให้ใช้งานได้ (Deploy)" > "จัดการการทำให้ใช้งานได้ (Manage deployments)"
 *    กดรูปดินสอแก้ไข > เลือกเวอร์ชัน "เวอร์ชันใหม่ (New version)"
 *    (หรือเลือก "New deployment" > ประเภท "Web app")
 * 4. ดำเนินการในนาม: "ฉัน (Me)" | ผู้มีสิทธิ์เข้าถึง: "ทุกคน (Anyone)"
 * 5. กด "Deploy" แล้วคัดลอก Web App URL (.../exec) ไปวางในหน้าตั้งค่าของเว็บแอพ
 */

const DEFAULT_SPREADSHEET_ID = "1sWtO4fwScHbvDmu0PrGhFn3__k4QIBjlvDe70Rdokjw";
const TAB_NAME = "ข้อมูลสถานการณ์ขนถ่าย";
const FALLEN_CANE_TAB_NAME = "รายงานอ้อยตกหล่น";
const FALLEN_CANE_FOLDER_NAME = "อ้อยตกหล่น2569/70";
const STATION_CONFIG_TAB_NAME = "ตั้งค่าสถานีขนถ่าย";

const STATION_HEADERS_DEFAULT = [
  "รหัสบันทึก (ID)",
  "วันที่ (พ.ศ.)",
  "ช่วงเวลา",
  "ชื่อสถานีขนถ่าย",
  "สถานการณ์ / สถานะ",
  "หมายเหตุ",
  "ลิงก์รูปตาชั่ง (Google Drive)",
  "ลิงก์รูปเครน (Google Drive)",
  "ผู้บันทึก",
  "เวลาที่บันทึกลงระบบ",
  "วันที่ ISO (YYYY-MM-DD)"
];

const FALLEN_HEADERS_DEFAULT = [
  "รหัสบันทึก (ID)",
  "วันที่ (พ.ศ.)",
  "ชื่อสถานีขนถ่าย",
  "หมายเหตุ",
  "ลิงก์รูปอ้อยตกหล่น (Google Drive)",
  "ผู้บันทึก",
  "เวลาที่บันทึกลงระบบ",
  "วันที่ ISO (YYYY-MM-DD)"
];

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function getSpreadsheet(customSpreadsheetId) {
  const targetId = (customSpreadsheetId && String(customSpreadsheetId).trim())
    ? String(customSpreadsheetId).trim()
    : DEFAULT_SPREADSHEET_ID;
  try {
    return SpreadsheetApp.openById(targetId);
  } catch (e) {
    Logger.log("openById error: " + e.toString());
    return SpreadsheetApp.getActiveSpreadsheet() || SpreadsheetApp.openById(DEFAULT_SPREADSHEET_ID);
  }
}

function getSheetParentFolder(spreadsheetId) {
  const targetId = (spreadsheetId && String(spreadsheetId).trim())
    ? String(spreadsheetId).trim()
    : DEFAULT_SPREADSHEET_ID;
  try {
    const cache = CacheService.getScriptCache();
    const cacheKey = "parent_folder_" + targetId;
    const cachedId = cache.get(cacheKey);
    if (cachedId) {
      return DriveApp.getFolderById(cachedId);
    }
    const file = DriveApp.getFileById(targetId);
    const parents = file.getParents();
    if (parents.hasNext()) {
      const folder = parents.next();
      cache.put(cacheKey, folder.getId(), 21600);
      return folder;
    }
  } catch (e) {
    Logger.log("getParentFolder error: " + e.toString());
  }
  return DriveApp.getRootFolder();
}

function getOrCreateSheet(spreadsheet) {
  let sheet = spreadsheet.getSheetByName(TAB_NAME);
  if (!sheet) {
    sheet = spreadsheet.insertSheet(TAB_NAME, 0);
    sheet.getRange(1, 1, 1, STATION_HEADERS_DEFAULT.length).setValues([STATION_HEADERS_DEFAULT]);
    const headerRange = sheet.getRange(1, 1, 1, STATION_HEADERS_DEFAULT.length);
    headerRange.setBackground("#059669");
    headerRange.setFontColor("#ffffff");
    headerRange.setFontWeight("bold");
    sheet.setFrozenRows(1);
    return sheet;
  }
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, STATION_HEADERS_DEFAULT.length).setValues([STATION_HEADERS_DEFAULT]);
    sheet.getRange(1, 1, 1, STATION_HEADERS_DEFAULT.length)
      .setBackground("#059669").setFontColor("#ffffff").setFontWeight("bold");
    sheet.setFrozenRows(1);
  } else {
    // เพิ่มคอลัมน์วันที่ ISO ต่อท้ายอัตโนมัติ (รองรับชีตเดิมที่มี 10 คอลัมน์โดยไม่กระทบข้อมูลเก่า)
    const lastCol = sheet.getLastColumn();
    const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(String);
    if (headers.indexOf("วันที่ ISO (YYYY-MM-DD)") === -1) {
      const nextCol = lastCol + 1;
      const cell = sheet.getRange(1, nextCol);
      cell.setValue("วันที่ ISO (YYYY-MM-DD)");
      cell.setBackground("#059669").setFontColor("#ffffff").setFontWeight("bold");
    }
  }
  return sheet;
}

function getOrCreateFallenCaneSheet(spreadsheet) {
  let sheet = spreadsheet.getSheetByName(FALLEN_CANE_TAB_NAME);
  if (!sheet) {
    sheet = spreadsheet.insertSheet(FALLEN_CANE_TAB_NAME);
    sheet.getRange(1, 1, 1, FALLEN_HEADERS_DEFAULT.length).setValues([FALLEN_HEADERS_DEFAULT]);
    sheet.getRange(1, 1, 1, FALLEN_HEADERS_DEFAULT.length)
      .setBackground("#b45309").setFontColor("#ffffff").setFontWeight("bold");
    sheet.setFrozenRows(1);
    return sheet;
  }
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, FALLEN_HEADERS_DEFAULT.length).setValues([FALLEN_HEADERS_DEFAULT]);
    sheet.getRange(1, 1, 1, FALLEN_HEADERS_DEFAULT.length)
      .setBackground("#b45309").setFontColor("#ffffff").setFontWeight("bold");
    sheet.setFrozenRows(1);
  } else {
    const lastCol = sheet.getLastColumn();
    const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(String);
    if (headers.indexOf("วันที่ ISO (YYYY-MM-DD)") === -1) {
      const nextCol = lastCol + 1;
      const cell = sheet.getRange(1, nextCol);
      cell.setValue("วันที่ ISO (YYYY-MM-DD)");
      cell.setBackground("#b45309").setFontColor("#ffffff").setFontWeight("bold");
    }
  }
  return sheet;
}

function getOrCreateStationConfigSheet(spreadsheet) {
  let sheet = spreadsheet.getSheetByName(STATION_CONFIG_TAB_NAME);
  if (!sheet) {
    sheet = spreadsheet.insertSheet(STATION_CONFIG_TAB_NAME);
    const headers = ["คีย์ตั้งค่า", "ข้อมูล JSON", "อัปเดตล่าสุด"];
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.getRange(1, 1, 1, headers.length)
      .setBackground("#0f766e").setFontColor("#ffffff").setFontWeight("bold");
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function getOrCreateFallenCaneFolder(parentFolder) {
  const cache = CacheService.getScriptCache();
  const cacheKey = "fallen_root_" + parentFolder.getId();
  const cachedId = cache.get(cacheKey);
  if (cachedId) {
    try { return DriveApp.getFolderById(cachedId); } catch (e) {}
  }
  const folders = parentFolder.getFoldersByName(FALLEN_CANE_FOLDER_NAME);
  if (folders.hasNext()) {
    const f = folders.next();
    cache.put(cacheKey, f.getId(), 21600);
    return f;
  }
  const newFolder = parentFolder.createFolder(FALLEN_CANE_FOLDER_NAME);
  try {
    newFolder.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  } catch (e) {}
  cache.put(cacheKey, newFolder.getId(), 21600);
  return newFolder;
}

function getOrCreateDailyFolder(parentFolder, dateStr, thaiDateFormatted) {
  let dailyFolderName = "";
  if (thaiDateFormatted && String(thaiDateFormatted).trim() !== "") {
    dailyFolderName = "วันที่ " + String(thaiDateFormatted).trim();
  } else if (dateStr && String(dateStr).trim() !== "") {
    dailyFolderName = "วันที่ " + String(dateStr).trim();
  } else {
    dailyFolderName = "วันที่ " + Utilities.formatDate(new Date(), "GMT+7", "yyyy-MM-dd");
  }

  const cache = CacheService.getScriptCache();
  const cacheKey = "daily_" + parentFolder.getId() + "_" + dailyFolderName;
  const cachedId = cache.get(cacheKey);
  if (cachedId) {
    try { return DriveApp.getFolderById(cachedId); } catch (e) {}
  }
  const subFolders = parentFolder.getFoldersByName(dailyFolderName);
  if (subFolders.hasNext()) {
    const existing = subFolders.next();
    cache.put(cacheKey, existing.getId(), 21600);
    return existing;
  }
  const newDailyFolder = parentFolder.createFolder(dailyFolderName);
  try {
    newDailyFolder.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  } catch (e) {}
  cache.put(cacheKey, newDailyFolder.getId(), 21600);
  return newDailyFolder;
}

function saveImageToDrive(folder, base64Data, filename) {
  if (!base64Data || typeof base64Data !== "string") return "";
  if (!base64Data.startsWith("data:image")) {
    return base64Data.startsWith("http") ? base64Data : "";
  }
  try {
    const parts = base64Data.split(",");
    if (parts.length < 2) return "";
    const contentType = parts[0].split(";")[0].replace("data:", "") || "image/jpeg";
    const decodedBytes = Utilities.base64Decode(parts[1]);
    const blob = Utilities.newBlob(decodedBytes, contentType, filename);
    const file = folder.createFile(blob);
    try {
      file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    } catch (shareErr) {}
    return file.getUrl();
  } catch (err) {
    Logger.log("Save image error: " + err.toString());
    return "";
  }
}

function extractDriveFileIdFromUrl(url) {
  if (!url || typeof url !== "string") return null;
  const str = url.trim();
  if (!str || str === "-") return null;
  const dMatch = str.match(/\\/d\\/([a-zA-Z0-9_-]+)/);
  if (dMatch && dMatch[1]) return dMatch[1];
  const idMatch = str.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (idMatch && idMatch[1]) return idMatch[1];
  if (/^[a-zA-Z0-9_-]{25,}$/.test(str)) return str;
  return null;
}

function trashDriveFileByUrl(url) {
  const fileId = extractDriveFileIdFromUrl(url);
  if (!fileId) return false;
  try {
    const file = DriveApp.getFileById(fileId);
    if (!file.isTrashed()) file.setTrashed(true);
    return true;
  } catch (err) {
    Logger.log("trashDriveFileByUrl error: " + err.toString());
    return false;
  }
}

function normalizeSlot(slot) {
  return String(slot || "").replace(/\\s+/g, " ").trim();
}

// แปลงวันที่ในชีต (พ.ศ. / Date object / YYYY-MM-DD / DD/MM/YYYY) เป็น yyyy-MM-dd (ค.ศ.)
function normalizeSheetDateToIso(val) {
  if (!val) return "";
  if (Object.prototype.toString.call(val) === "[object Date]" && !isNaN(val.getTime())) {
    const formatted = Utilities.formatDate(val, "GMT+7", "yyyy-MM-dd");
    const parts = formatted.split("-");
    const y = parseInt(parts[0], 10);
    if (y > 2400) return (y - 543) + "-" + parts[1] + "-" + parts[2];
    return formatted;
  }
  const str = String(val).trim();
  const isoMatch = str.match(/^(\\d{4})-(\\d{1,2})-(\\d{1,2})/);
  if (isoMatch) {
    let y = parseInt(isoMatch[1], 10);
    if (y > 2400) y -= 543;
    return y + "-" + ("0" + isoMatch[2]).slice(-2) + "-" + ("0" + isoMatch[3]).slice(-2);
  }
  const slashMatch = str.match(/^(\\d{1,2})\\/(\\d{1,2})\\/(\\d{4})/);
  if (slashMatch) {
    let y = parseInt(slashMatch[3], 10);
    if (y > 2400) y -= 543;
    return y + "-" + ("0" + slashMatch[2]).slice(-2) + "-" + ("0" + slashMatch[1]).slice(-2);
  }
  const shortMonths = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
  const fullMonths = ["มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน", "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"];
  const thaiParts = str.replace(/^วันที่\\s*/, "").replace(/พ\\.ศ\\.\\s*/g, "").trim().split(/\\s+/);
  if (thaiParts.length >= 3) {
    const d = parseInt(thaiParts[0], 10);
    let mIdx = shortMonths.indexOf(thaiParts[1]);
    if (mIdx < 0) mIdx = fullMonths.indexOf(thaiParts[1]);
    let y = parseInt(thaiParts[2], 10);
    if (!isNaN(d) && mIdx >= 0 && !isNaN(y)) {
      if (y > 2400) y -= 543;
      return y + "-" + ("0" + (mIdx + 1)).slice(-2) + "-" + ("0" + d).slice(-2);
    }
  }
  return "";
}

function getRowIsoDate(row, isoColIdx, thaiDateColIdx) {
  if (isoColIdx >= 0 && row[isoColIdx]) {
    const iso = normalizeSheetDateToIso(row[isoColIdx]);
    if (iso) return iso;
  }
  if (thaiDateColIdx >= 0 && row[thaiDateColIdx]) {
    return normalizeSheetDateToIso(row[thaiDateColIdx]);
  }
  return "";
}

function buildStationRowArray(headers, rec, scaleUrl, craneUrl, timestampText) {
  const row = new Array(headers.length).fill("");
  const map = {
    "รหัสบันทึก (ID)": rec.id || ("REC-" + Date.now()),
    "วันที่ (พ.ศ.)": rec.thaiDateFormatted || "",
    "ช่วงเวลา": rec.timeSlot || "",
    "ชื่อสถานีขนถ่าย": rec.stationName || "",
    "สถานการณ์ / สถานะ": Array.isArray(rec.statuses) ? rec.statuses.join(", ") : (rec.statuses || "ปกติ"),
    "หมายเหตุ": (rec.note && String(rec.note).trim() !== "") ? String(rec.note).trim() : "-",
    "ลิงก์รูปตาชั่ง (Google Drive)": scaleUrl || "-",
    "ลิงก์รูปเครน (Google Drive)": craneUrl || "-",
    "ผู้บันทึก": rec.recordedBy || "ผู้บันทึก",
    "เวลาที่บันทึกลงระบบ": timestampText || new Date().toLocaleString("th-TH"),
    "วันที่ ISO (YYYY-MM-DD)": rec.dateStr || normalizeSheetDateToIso(rec.thaiDateFormatted) || ""
  };
  for (let i = 0; i < headers.length; i++) {
    const h = String(headers[i]).trim();
    if (map.hasOwnProperty(h)) row[i] = map[h];
  }
  return row;
}

// =========================================================================
// doGet: Batch Read (อ่านข้อมูลรายวัน / รายเดือน / ทั้งหมด ในคำขอเดียว)
// =========================================================================
function doGet(e) {
  try {
    const params = (e && e.parameter) ? e.parameter : {};
    const customSheetId = params.spreadsheetId ? String(params.spreadsheetId).trim() : "";
    const filterDate = params.date ? String(params.date).trim() : "";
    const filterMonth = params.month ? String(params.month).trim() : ""; // YYYY-MM
    const filterThaiDate = params.thaiDate ? String(params.thaiDate).trim() : "";
    const fallenDateParam = params.fallenDate ? String(params.fallenDate).trim() : filterDate;
    const includeConfig = params.includeConfig !== "0";
    const includeFallen = params.includeFallen !== "0";

    const hasDateFilter = filterDate !== "" && filterDate !== "all";
    const hasMonthFilter = !hasDateFilter && /^\\d{4}-\\d{2}$/.test(filterMonth);

    const spreadsheet = getSpreadsheet(customSheetId);
    const sheet = getOrCreateSheet(spreadsheet);

    // 1. Station records (Batch Read ครั้งเดียว)
    const data = sheet.getDataRange().getValues();
    const headers = (data[0] || []).map(String);
    const dateColIdx = headers.indexOf("วันที่ (พ.ศ.)");
    const isoColIdx = headers.indexOf("วันที่ ISO (YYYY-MM-DD)");
    const rows = [];
    for (let i = 1; i < data.length; i++) {
      const r = data[i];
      if (!r[0] && !r[3]) continue; // skip blank row
      const rowIso = getRowIsoDate(r, isoColIdx, dateColIdx);
      const rawThai = dateColIdx >= 0 && r[dateColIdx] ? String(r[dateColIdx]).trim() : "";

      if (hasDateFilter) {
        if (rowIso !== filterDate && (!filterThaiDate || rawThai !== filterThaiDate)) continue;
      } else if (hasMonthFilter) {
        if (!rowIso || rowIso.indexOf(filterMonth) !== 0) continue;
      }

      const obj = {};
      for (let j = 0; j < headers.length; j++) {
        obj[headers[j]] = r[j];
      }
      if (!obj["วันที่ ISO (YYYY-MM-DD)"] && rowIso) {
        obj["วันที่ ISO (YYYY-MM-DD)"] = rowIso;
      }
      rows.push(obj);
    }

    // 2. Fallen cane records (ไม่อ่าน DriveApp ทีละไฟล์ เพื่อให้โหลดเร็ว < 1 วินาที)
    const fallenRows = [];
    if (includeFallen) {
      const fallenSheet = getOrCreateFallenCaneSheet(spreadsheet);
      const fallenData = fallenSheet.getDataRange().getValues();
      const fallenHeaders = (fallenData[0] || []).map(String);
      const fDateIdx = fallenHeaders.indexOf("วันที่ (พ.ศ.)");
      const fIsoIdx = fallenHeaders.indexOf("วันที่ ISO (YYYY-MM-DD)");
      const fImgIdx = fallenHeaders.indexOf("ลิงก์รูปอ้อยตกหล่น (Google Drive)");
      const hasFallenDateFilter = fallenDateParam !== "" && fallenDateParam !== "all";

      for (let i = 1; i < fallenData.length; i++) {
        const r = fallenData[i];
        if (!r[0] && !r[2]) continue;
        const imgVal = fImgIdx >= 0 ? String(r[fImgIdx] || "").trim() : "";
        if (!imgVal || imgVal === "-") continue;

        const rowIso = getRowIsoDate(r, fIsoIdx, fDateIdx);
        const rawThai = fDateIdx >= 0 && r[fDateIdx] ? String(r[fDateIdx]).trim() : "";
        if (hasFallenDateFilter) {
          if (rowIso !== fallenDateParam && (!filterThaiDate || rawThai !== filterThaiDate)) continue;
        }

        const obj = {};
        for (let j = 0; j < fallenHeaders.length; j++) {
          obj[fallenHeaders[j]] = r[j];
        }
        if (!obj["วันที่ ISO (YYYY-MM-DD)"] && rowIso) {
          obj["วันที่ ISO (YYYY-MM-DD)"] = rowIso;
        }
        fallenRows.push(obj);
      }
    }

    // 3. Station Config
    let stationConfig = null;
    if (includeConfig) {
      const cfgSheet = spreadsheet.getSheetByName(STATION_CONFIG_TAB_NAME);
      if (cfgSheet && cfgSheet.getLastRow() > 1) {
        const cfgData = cfgSheet.getDataRange().getValues();
        for (let i = 1; i < cfgData.length; i++) {
          if (String(cfgData[i][0]).trim() === "station_config_v1" && cfgData[i][1]) {
            try { stationConfig = JSON.parse(cfgData[i][1]); } catch (parseErr) {}
            break;
          }
        }
      }
    }

    return jsonResponse({
      status: "success",
      version: "2.0",
      message: "เชื่อมต่อ Google Sheets สำเร็จ",
      spreadsheetId: spreadsheet.getId(),
      sheetUrl: spreadsheet.getUrl(),
      filterDate: filterDate || "all",
      totalRecords: rows.length,
      data: rows,
      totalFallenCaneRecords: fallenRows.length,
      fallenCaneData: fallenRows,
      stationConfig: stationConfig
    });
  } catch (error) {
    return jsonResponse({ status: "error", message: error.toString() });
  }
}

// =========================================================================
// doPost: Single & Batch Write / Delete By Date
// =========================================================================
function doPost(e) {
  const lock = LockService.getScriptLock();
  let hasLock = false;

  try {
    const postData = JSON.parse(e.postData.contents);
    const action = postData.action || "addRecord";
    const customSheetId = postData.spreadsheetId ? String(postData.spreadsheetId).trim() : "";
    const spreadsheet = getSpreadsheet(customSheetId);
    const sheetIdUsed = spreadsheet.getId();

    // ---------------------------------------------------------------------
    // A. BATCH SAVE RECORDS (บันทึก/อัปเดตหลายช่วงเวลาหรือหลายสถานีในครั้งเดียว)
    // ---------------------------------------------------------------------
    if (action === "batchSaveRecords") {
      const incomingList = Array.isArray(postData.records) ? postData.records : [];
      if (incomingList.length === 0) {
        return jsonResponse({ status: "success", savedCount: 0, updatedCount: 0, insertedCount: 0, savedResults: [] });
      }

      // อัปโหลดรูปภาพใหม่ (base64) นอก Lock เพื่อความเร็วสูงสุด
      const hasAnyNewImage = incomingList.some(function (rec) {
        return (rec.scaleImageUrl && String(rec.scaleImageUrl).startsWith("data:image")) ||
               (rec.craneImageUrl && String(rec.craneImageUrl).startsWith("data:image"));
      });
      const parentFolder = hasAnyNewImage ? getSheetParentFolder(sheetIdUsed) : null;
      const folderByDate = {};
      const prepared = [];

      for (let i = 0; i < incomingList.length; i++) {
        const rec = incomingList[i];
        const recId = rec.id || ("REC-" + Date.now() + "-" + i);
        const recDateIso = rec.dateStr || postData.dateStr || normalizeSheetDateToIso(rec.thaiDateFormatted);
        const recThaiDate = rec.thaiDateFormatted || postData.thaiDateFormatted || recDateIso;
        const timeClean = (rec.timeSlot || "").replace(/[\\s\\:]/g, "_");
        const stationClean = (rec.stationName || "สถานี").replace(/[\\s\\/]/g, "_");

        let scaleUrl = rec.scaleImageUrl || "";
        let craneUrl = rec.craneImageUrl || "";

        if (parentFolder && ((scaleUrl && scaleUrl.startsWith("data:image")) || (craneUrl && craneUrl.startsWith("data:image")))) {
          const fKey = recDateIso || recThaiDate;
          if (!folderByDate[fKey]) {
            folderByDate[fKey] = getOrCreateDailyFolder(parentFolder, recDateIso, recThaiDate);
          }
          const dailyFolder = folderByDate[fKey];
          if (scaleUrl && scaleUrl.startsWith("data:image")) {
            const scaleName = rec.scaleImageName || ("ตาชั่ง_" + stationClean + "_" + timeClean + "_" + recId + ".jpg");
            scaleUrl = saveImageToDrive(dailyFolder, scaleUrl, scaleName);
          }
          if (craneUrl && craneUrl.startsWith("data:image")) {
            const craneName = rec.craneImageName || ("เครน_" + stationClean + "_" + timeClean + "_" + recId + ".jpg");
            craneUrl = saveImageToDrive(dailyFolder, craneUrl, craneName);
          }
        }

        prepared.push({
          rec: {
            id: recId,
            dateStr: recDateIso,
            thaiDateFormatted: recThaiDate,
            timeSlot: rec.timeSlot || "",
            stationName: rec.stationName || "",
            statuses: rec.statuses || ["ปกติ"],
            note: rec.note || "",
            recordedBy: rec.recordedBy || "ผู้บันทึก"
          },
          scaleUrl: scaleUrl && scaleUrl.startsWith("http") ? scaleUrl : "",
          craneUrl: craneUrl && craneUrl.startsWith("http") ? craneUrl : ""
        });
      }

      hasLock = lock.tryLock(25000);
      const sheet = getOrCreateSheet(spreadsheet);
      const allData = sheet.getDataRange().getValues();
      const headers = (allData[0] || STATION_HEADERS_DEFAULT).map(String);
      const idIdx = headers.indexOf("รหัสบันทึก (ID)");
      const dateColIdx = headers.indexOf("วันที่ (พ.ศ.)");
      const isoColIdx = headers.indexOf("วันที่ ISO (YYYY-MM-DD)");
      const slotIdx = headers.indexOf("ช่วงเวลา");
      const stationIdx = headers.indexOf("ชื่อสถานีขนถ่าย");
      const scaleIdx = headers.indexOf("ลิงก์รูปตาชั่ง (Google Drive)");
      const craneIdx = headers.indexOf("ลิงก์รูปเครน (Google Drive)");

      const rowIndexById = {};
      const rowIndexByComposite = {};
      for (let r = 1; r < allData.length; r++) {
        const rid = idIdx >= 0 ? String(allData[r][idIdx] || "").trim() : "";
        if (rid) rowIndexById[rid] = r;
        const rIso = getRowIsoDate(allData[r], isoColIdx, dateColIdx);
        const rStation = stationIdx >= 0 ? String(allData[r][stationIdx] || "").trim() : "";
        const rSlot = slotIdx >= 0 ? normalizeSlot(allData[r][slotIdx]) : "";
        if (rIso && rStation && rSlot) {
          rowIndexByComposite[rIso + "|" + rStation + "|" + rSlot] = r;
        }
      }

      const nowStr = new Date().toLocaleString("th-TH");
      let updatedCount = 0;
      const rowsToAppend = [];
      const savedResults = [];
      let dirtyExisting = false;

      for (let i = 0; i < prepared.length; i++) {
        const item = prepared[i];
        const rec = item.rec;
        const compKey = (rec.dateStr || "") + "|" + String(rec.stationName || "").trim() + "|" + normalizeSlot(rec.timeSlot);
        let matchIdx = rowIndexById.hasOwnProperty(rec.id) ? rowIndexById[rec.id] : -1;
        if (matchIdx === -1 && rowIndexByComposite.hasOwnProperty(compKey)) {
          matchIdx = rowIndexByComposite[compKey];
        }

        if (matchIdx > 0) {
          const existingRow = allData[matchIdx];
          const existingScale = scaleIdx >= 0 ? String(existingRow[scaleIdx] || "") : "";
          const existingCrane = craneIdx >= 0 ? String(existingRow[craneIdx] || "") : "";
          const finalScale = item.scaleUrl || (existingScale && existingScale !== "-" ? existingScale : "-");
          const finalCrane = item.craneUrl || (existingCrane && existingCrane !== "-" ? existingCrane : "-");
          const keepId = (idIdx >= 0 && existingRow[idIdx]) ? String(existingRow[idIdx]).trim() : rec.id;
          rec.id = keepId;

          allData[matchIdx] = buildStationRowArray(headers, rec, finalScale, finalCrane, nowStr + " (อัปเดต)");
          dirtyExisting = true;
          updatedCount++;
          savedResults.push({
            id: keepId,
            stationName: rec.stationName,
            timeSlot: rec.timeSlot,
            scaleUrl: finalScale !== "-" ? finalScale : "",
            craneUrl: finalCrane !== "-" ? finalCrane : ""
          });
        } else {
          const newRow = buildStationRowArray(headers, rec, item.scaleUrl || "-", item.craneUrl || "-", nowStr);
          rowsToAppend.push(newRow);
          savedResults.push({
            id: rec.id,
            stationName: rec.stationName,
            timeSlot: rec.timeSlot,
            scaleUrl: item.scaleUrl,
            craneUrl: item.craneUrl
          });
        }
      }

      // เขียนกลับแบบ Batch Write (ลดจำนวนคำสั่ง API ให้เหลือน้อยที่สุด)
      if (dirtyExisting && allData.length > 1) {
        sheet.getRange(2, 1, allData.length - 1, headers.length).setValues(allData.slice(1));
      }
      if (rowsToAppend.length > 0) {
        const startRow = sheet.getLastRow() + 1;
        sheet.getRange(startRow, 1, rowsToAppend.length, headers.length).setValues(rowsToAppend);
      }

      return jsonResponse({
        status: "success",
        message: "บันทึกแบบรวมชุดสำเร็จ " + prepared.length + " รายการ",
        savedCount: prepared.length,
        updatedCount: updatedCount,
        insertedCount: rowsToAppend.length,
        savedResults: savedResults
      });
    }

    // ---------------------------------------------------------------------
    // B. DELETE BY DATE (ลบข้อมูลทั้งหมดของวันที่เลือกเพื่อรีเซ็ตเริ่มใหม่)
    // ---------------------------------------------------------------------
    if (action === "deleteByDate") {
      const targetDate = postData.dateStr ? String(postData.dateStr).trim() : "";
      const targetThaiDate = postData.thaiDateFormatted ? String(postData.thaiDateFormatted).trim() : "";
      const includeFallenCane = Boolean(postData.includeFallenCane);
      const trashDrivePhotos = postData.trashDrivePhotos !== false;

      if (!targetDate && !targetThaiDate) {
        return jsonResponse({ status: "error", message: "กรุณาระบุวันที่ที่ต้องการลบ" });
      }

      hasLock = lock.tryLock(25000);
      const sheet = getOrCreateSheet(spreadsheet);
      const allData = sheet.getDataRange().getValues();
      const headers = (allData[0] || STATION_HEADERS_DEFAULT).map(String);
      const dateColIdx = headers.indexOf("วันที่ (พ.ศ.)");
      const isoColIdx = headers.indexOf("วันที่ ISO (YYYY-MM-DD)");
      const scaleIdx = headers.indexOf("ลิงก์รูปตาชั่ง (Google Drive)");
      const craneIdx = headers.indexOf("ลิงก์รูปเครน (Google Drive)");

      const keptRows = [allData[0]];
      const driveUrlsToTrash = [];
      let deletedRecords = 0;

      for (let i = 1; i < allData.length; i++) {
        const row = allData[i];
        const rowIso = getRowIsoDate(row, isoColIdx, dateColIdx);
        const rawThai = dateColIdx >= 0 && row[dateColIdx] ? String(row[dateColIdx]).trim() : "";
        const isMatch = (targetDate && rowIso === targetDate) || (targetThaiDate && rawThai === targetThaiDate);

        if (isMatch) {
          deletedRecords++;
          if (trashDrivePhotos) {
            if (scaleIdx >= 0 && row[scaleIdx]) driveUrlsToTrash.push(String(row[scaleIdx]));
            if (craneIdx >= 0 && row[craneIdx]) driveUrlsToTrash.push(String(row[craneIdx]));
          }
        } else {
          keptRows.push(row);
        }
      }

      if (deletedRecords > 0) {
        const prevLastRow = sheet.getLastRow();
        sheet.getRange(1, 1, keptRows.length, headers.length).setValues(keptRows);
        if (prevLastRow > keptRows.length) {
          sheet.getRange(keptRows.length + 1, 1, prevLastRow - keptRows.length, headers.length).clearContent();
        }
      }

      let deletedFallen = 0;
      if (includeFallenCane) {
        const fallenSheet = getOrCreateFallenCaneSheet(spreadsheet);
        const fData = fallenSheet.getDataRange().getValues();
        const fHeaders = (fData[0] || FALLEN_HEADERS_DEFAULT).map(String);
        const fDateIdx = fHeaders.indexOf("วันที่ (พ.ศ.)");
        const fIsoIdx = fHeaders.indexOf("วันที่ ISO (YYYY-MM-DD)");
        const fImgIdx = fHeaders.indexOf("ลิงก์รูปอ้อยตกหล่น (Google Drive)");

        const fKept = [fData[0]];
        for (let i = 1; i < fData.length; i++) {
          const row = fData[i];
          const rowIso = getRowIsoDate(row, fIsoIdx, fDateIdx);
          const rawThai = fDateIdx >= 0 && row[fDateIdx] ? String(row[fDateIdx]).trim() : "";
          const isMatch = (targetDate && rowIso === targetDate) || (targetThaiDate && rawThai === targetThaiDate);
          if (isMatch) {
            deletedFallen++;
            if (trashDrivePhotos && fImgIdx >= 0 && row[fImgIdx]) {
              driveUrlsToTrash.push(String(row[fImgIdx]));
            }
          } else {
            fKept.push(row);
          }
        }
        if (deletedFallen > 0) {
          const prevFLast = fallenSheet.getLastRow();
          fallenSheet.getRange(1, 1, fKept.length, fHeaders.length).setValues(fKept);
          if (prevFLast > fKept.length) {
            fallenSheet.getRange(fKept.length + 1, 1, prevFLast - fKept.length, fHeaders.length).clearContent();
          }
        }
      }

      // ปล่อย Lock ก่อนค่อยย้ายรูปใน Drive ลงถังขยะ (จำกัดไม่เกิน 60 ไฟล์ต่อครั้งเพื่อไม่ให้เกินเวลา)
      if (hasLock) {
        try { lock.releaseLock(); hasLock = false; } catch (e) {}
      }
      const maxTrash = Math.min(driveUrlsToTrash.length, 60);
      for (let t = 0; t < maxTrash; t++) {
        trashDriveFileByUrl(driveUrlsToTrash[t]);
      }

      return jsonResponse({
        status: "success",
        message: "ลบข้อมูลวันที่ " + (targetThaiDate || targetDate) + " เรียบร้อยแล้ว",
        deletedRecords: deletedRecords,
        deletedFallen: deletedFallen
      });
    }

    // ---------------------------------------------------------------------
    // 1. ADD SINGLE RECORD
    // ---------------------------------------------------------------------
    if (action === "addRecord") {
      const rec = postData.record;
      const parentFolder = getSheetParentFolder(sheetIdUsed);
      const dailyFolder = getOrCreateDailyFolder(parentFolder, rec.dateStr, rec.thaiDateFormatted);

      let scaleUrl = "";
      let craneUrl = "";
      const timeClean = (rec.timeSlot || "").replace(/[\\s\\:]/g, "_");
      const stationClean = (rec.stationName || "สถานี").replace(/[\\s\\/]/g, "_");
      const recordId = rec.id || ("REC-" + Date.now());

      if (rec.scaleImageUrl) {
        const scaleName = rec.scaleImageName || ("ตาชั่ง_" + stationClean + "_" + timeClean + "_" + recordId + ".jpg");
        scaleUrl = saveImageToDrive(dailyFolder, rec.scaleImageUrl, scaleName);
      }
      if (rec.craneImageUrl) {
        const craneName = rec.craneImageName || ("เครน_" + stationClean + "_" + timeClean + "_" + recordId + ".jpg");
        craneUrl = saveImageToDrive(dailyFolder, rec.craneImageUrl, craneName);
      }

      hasLock = lock.tryLock(15000);
      const sheet = getOrCreateSheet(spreadsheet);
      const lastCol = sheet.getLastColumn();
      const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(String);

      const lastRow = sheet.getLastRow();
      if (lastRow > 1) {
        const idValues = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
        for (let i = idValues.length - 1; i >= 0; i--) {
          if (String(idValues[i][0]).trim() == String(recordId).trim()) {
            return jsonResponse({
              status: "success",
              message: "บันทึกข้อมูลนี้ไว้แล้ว",
              id: recordId,
              scaleUrl: scaleUrl,
              craneUrl: craneUrl
            });
          }
        }
      }

      const newRow = buildStationRowArray(
        headers,
        rec,
        scaleUrl || "-",
        craneUrl || "-",
        new Date().toLocaleString("th-TH")
      );
      sheet.getRange(lastRow + 1, 1, 1, headers.length).setValues([newRow]);

      return jsonResponse({
        status: "success",
        message: "บันทึกข้อมูลและรูปภาพลง Google Sheets สำเร็จ",
        id: recordId,
        dailyFolderName: dailyFolder.getName(),
        dailyFolderUrl: dailyFolder.getUrl(),
        scaleUrl: scaleUrl,
        craneUrl: craneUrl,
        scaleDriveUrl: scaleUrl,
        craneDriveUrl: craneUrl
      });
    }

    // ---------------------------------------------------------------------
    // 2. UPDATE SINGLE RECORD
    // ---------------------------------------------------------------------
    if (action === "updateRecord") {
      const rec = postData.record;
      let newScaleUrl = "";
      let newCraneUrl = "";
      const timeClean = (rec.timeSlot || "").replace(/[\\s\\:]/g, "_");
      const stationClean = (rec.stationName || "สถานี").replace(/[\\s\\/]/g, "_");

      if ((rec.scaleImageUrl && rec.scaleImageUrl.startsWith("data:image")) ||
          (rec.craneImageUrl && rec.craneImageUrl.startsWith("data:image"))) {
        const parentFolder = getSheetParentFolder(sheetIdUsed);
        const dailyFolder = getOrCreateDailyFolder(parentFolder, rec.dateStr, rec.thaiDateFormatted);
        if (rec.scaleImageUrl && rec.scaleImageUrl.startsWith("data:image")) {
          const scaleName = rec.scaleImageName || ("ตาชั่ง_" + stationClean + "_" + timeClean + "_" + rec.id + ".jpg");
          newScaleUrl = saveImageToDrive(dailyFolder, rec.scaleImageUrl, scaleName);
        }
        if (rec.craneImageUrl && rec.craneImageUrl.startsWith("data:image")) {
          const craneName = rec.craneImageName || ("เครน_" + stationClean + "_" + timeClean + "_" + rec.id + ".jpg");
          newCraneUrl = saveImageToDrive(dailyFolder, rec.craneImageUrl, craneName);
        }
      }

      hasLock = lock.tryLock(15000);
      const sheet = getOrCreateSheet(spreadsheet);
      const data = sheet.getDataRange().getValues();
      const headers = (data[0] || STATION_HEADERS_DEFAULT).map(String);
      const scaleIdx = headers.indexOf("ลิงก์รูปตาชั่ง (Google Drive)");
      const craneIdx = headers.indexOf("ลิงก์รูปเครน (Google Drive)");

      let foundRow = -1;
      for (let i = 1; i < data.length; i++) {
        if (String(data[i][0]).trim() == String(rec.id).trim()) {
          foundRow = i + 1;
          break;
        }
      }

      if (foundRow > 0) {
        const oldRow = data[foundRow - 1];
        const finalScale = newScaleUrl || (rec.scaleImageUrl ? (scaleIdx >= 0 ? oldRow[scaleIdx] : rec.scaleImageUrl) : "-");
        const finalCrane = newCraneUrl || (rec.craneImageUrl ? (craneIdx >= 0 ? oldRow[craneIdx] : rec.craneImageUrl) : "-");
        const updatedRow = buildStationRowArray(
          headers,
          rec,
          finalScale || "-",
          finalCrane || "-",
          new Date().toLocaleString("th-TH") + " (แก้ไข)"
        );
        sheet.getRange(foundRow, 1, 1, headers.length).setValues([updatedRow]);

        return jsonResponse({
          status: "success",
          message: "แก้ไขข้อมูลเรียบร้อยแล้ว",
          scaleUrl: finalScale !== "-" ? finalScale : "",
          craneUrl: finalCrane !== "-" ? finalCrane : "",
          scaleDriveUrl: finalScale !== "-" ? finalScale : "",
          craneDriveUrl: finalCrane !== "-" ? finalCrane : ""
        });
      }

      // ถ้ายังไม่พบในชีต ให้เพิ่มแถวใหม่แทน
      const appendRow = buildStationRowArray(
        headers,
        rec,
        newScaleUrl || (rec.scaleImageUrl && rec.scaleImageUrl.startsWith("http") ? rec.scaleImageUrl : "-"),
        newCraneUrl || (rec.craneImageUrl && rec.craneImageUrl.startsWith("http") ? rec.craneImageUrl : "-"),
        new Date().toLocaleString("th-TH")
      );
      sheet.getRange(sheet.getLastRow() + 1, 1, 1, headers.length).setValues([appendRow]);
      return jsonResponse({ status: "success", message: "บันทึกข้อมูลใหม่เรียบร้อยแล้ว", scaleUrl: newScaleUrl, craneUrl: newCraneUrl, scaleDriveUrl: newScaleUrl, craneDriveUrl: newCraneUrl });
    }

    // ---------------------------------------------------------------------
    // 3. DELETE SINGLE RECORD
    // ---------------------------------------------------------------------
    if (action === "deleteRecord") {
      const recObj = postData.record || {};
      const recordId = postData.id || postData.recordId || recObj.id || recObj.recordId;
      if (!recordId) return jsonResponse({ status: "error", message: "ไม่พบรหัสที่ต้องการลบ" });

      hasLock = lock.tryLock(15000);
      const sheet = getOrCreateSheet(spreadsheet);
      const data = sheet.getDataRange().getValues();
      const headers = (data[0] || []).map(String);
      const scaleIdx = headers.indexOf("ลิงก์รูปตาชั่ง (Google Drive)");
      const craneIdx = headers.indexOf("ลิงก์รูปเครน (Google Drive)");

      for (let i = 1; i < data.length; i++) {
        if (String(data[i][0]).trim() == String(recordId).trim()) {
          const sUrl = scaleIdx >= 0 ? data[i][scaleIdx] : recObj.scaleImageUrl;
          const cUrl = craneIdx >= 0 ? data[i][craneIdx] : recObj.craneImageUrl;
          sheet.deleteRow(i + 1);
          if (hasLock) { try { lock.releaseLock(); hasLock = false; } catch (e) {} }
          if (sUrl) trashDriveFileByUrl(String(sUrl));
          if (cUrl) trashDriveFileByUrl(String(cUrl));
          return jsonResponse({ status: "success", message: "ลบข้อมูลและรูปภาพเรียบร้อยแล้ว" });
        }
      }
      return jsonResponse({ status: "success", message: "ข้อมูลถูกลบไปแล้วหรือไม่มีในระบบ" });
    }

    // ---------------------------------------------------------------------
    // 4. ADD FALLEN CANE RECORD
    // ---------------------------------------------------------------------
    if (action === "addFallenCaneRecord") {
      const parentFolder = getSheetParentFolder(sheetIdUsed);
      const fallenRootFolder = getOrCreateFallenCaneFolder(parentFolder);
      const rec = postData.record;
      const dailyFolder = getOrCreateDailyFolder(fallenRootFolder, rec.dateStr, rec.thaiDateFormatted);

      const recordId = rec.id || ("FALLEN-" + Date.now());
      let imageUrl = "";
      const stationClean = (rec.stationName || "สถานี").replace(/[\\s\\/]/g, "_");

      if (rec.imageUrl && rec.imageUrl.startsWith("data:image")) {
        const imgName = rec.imageName || ("อ้อยตกหล่น_" + stationClean + "_" + recordId + ".jpg");
        imageUrl = saveImageToDrive(dailyFolder, rec.imageUrl, imgName);
      } else if (rec.imageUrl && rec.imageUrl.startsWith("http")) {
        imageUrl = rec.imageUrl;
      }

      hasLock = lock.tryLock(15000);
      const fallenSheet = getOrCreateFallenCaneSheet(spreadsheet);
      const fHeaders = fallenSheet.getRange(1, 1, 1, fallenSheet.getLastColumn()).getValues()[0].map(String);
      const existingData = fallenSheet.getDataRange().getValues();
      for (let i = 1; i < existingData.length; i++) {
        if (String(existingData[i][0]).trim() == String(recordId).trim()) {
          return jsonResponse({
            status: "success",
            message: "รายการนี้ถูกบันทึกไว้แล้ว",
            imageUrl: existingData[i][4] || "",
            recordId: recordId
          });
        }
      }

      const rowArr = new Array(fHeaders.length).fill("");
      const fMap = {
        "รหัสบันทึก (ID)": recordId,
        "วันที่ (พ.ศ.)": rec.thaiDateFormatted || "",
        "ชื่อสถานีขนถ่าย": rec.stationName || "",
        "หมายเหตุ": rec.note || "-",
        "ลิงก์รูปอ้อยตกหล่น (Google Drive)": imageUrl || "-",
        "ผู้บันทึก": rec.recordedBy || "ผู้บันทึก",
        "เวลาที่บันทึกลงระบบ": new Date().toLocaleString("th-TH"),
        "วันที่ ISO (YYYY-MM-DD)": rec.dateStr || normalizeSheetDateToIso(rec.thaiDateFormatted) || ""
      };
      for (let j = 0; j < fHeaders.length; j++) {
        if (fMap.hasOwnProperty(fHeaders[j])) rowArr[j] = fMap[fHeaders[j]];
      }
      fallenSheet.getRange(fallenSheet.getLastRow() + 1, 1, 1, fHeaders.length).setValues([rowArr]);

      return jsonResponse({
        status: "success",
        message: "บันทึกรายงานอ้อยตกหล่นสำเร็จ",
        imageUrl: imageUrl,
        driveUrl: imageUrl,
        recordId: recordId
      });
    }

    // ---------------------------------------------------------------------
    // 5. DELETE FALLEN CANE RECORD
    // ---------------------------------------------------------------------
    if (action === "deleteFallenCaneRecord") {
      const recObj = postData.record || {};
      const recordId = postData.id || postData.recordId || recObj.id || recObj.recordId;
      if (!recordId) return jsonResponse({ status: "error", message: "ไม่พบรหัสที่ต้องการลบ" });

      hasLock = lock.tryLock(15000);
      const fallenSheet = getOrCreateFallenCaneSheet(spreadsheet);
      const data = fallenSheet.getDataRange().getValues();
      for (let i = 1; i < data.length; i++) {
        if (String(data[i][0]).trim() == String(recordId).trim()) {
          const imgUrl = data[i][4] || recObj.imageUrl || recObj.driveUrl;
          fallenSheet.deleteRow(i + 1);
          if (hasLock) { try { lock.releaseLock(); hasLock = false; } catch (e) {} }
          if (imgUrl) trashDriveFileByUrl(String(imgUrl));
          return jsonResponse({ status: "success", message: "ลบรายงานอ้อยตกหล่นเรียบร้อยแล้ว" });
        }
      }
      return jsonResponse({ status: "success", message: "รายงานถูกลบไปแล้วหรือไม่มีในระบบ" });
    }

    // ---------------------------------------------------------------------
    // 6. SAVE STATION CONFIG
    // ---------------------------------------------------------------------
    if (action === "saveStationConfig") {
      hasLock = lock.tryLock(15000);
      const cfgSheet = getOrCreateStationConfigSheet(spreadsheet);
      const cfgPayload = postData.record || postData.config || {};
      const jsonStr = JSON.stringify({
        stations: cfgPayload.stations || [],
        groups: cfgPayload.groups || [],
        updatedAt: cfgPayload.updatedAt || Date.now()
      });
      const data = cfgSheet.getDataRange().getValues();
      let foundRow = -1;
      for (let i = 1; i < data.length; i++) {
        if (String(data[i][0]).trim() === "station_config_v1") {
          foundRow = i + 1;
          break;
        }
      }
      const nowStr = new Date().toLocaleString("th-TH");
      if (foundRow > 0) {
        cfgSheet.getRange(foundRow, 2, 1, 2).setValues([[jsonStr, nowStr]]);
      } else {
        cfgSheet.appendRow(["station_config_v1", jsonStr, nowStr]);
      }
      return jsonResponse({ status: "success", message: "บันทึกการตั้งค่าสถานีขนถ่ายเรียบร้อย" });
    }

    return jsonResponse({ status: "error", message: "ไม่พบคำสั่งที่ต้องการ: " + action });
  } catch (error) {
    return jsonResponse({ status: "error", message: error.toString() });
  } finally {
    if (hasLock) {
      try { lock.releaseLock(); } catch (releaseErr) {}
    }
  }
}
`;
