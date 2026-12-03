export const APPS_SCRIPT_CODE = `/**
 * =========================================================================
 * Google Apps Script: ระบบรายงานสถานการณ์สถานีขนถ่ายอ้อย โรงงานน้ำตาลราชสีมา
 * ปีการผลิต 2569/70
 * =========================================================================
 * 
 * Google Sheet ID เป้าหมาย: 1sWtO4fwScHbvDmu0PrGhFn3__k4QIBjlvDe70Rdokjw
 * 
 * ความสามารถของสคริปต์นี้:
 * 1. ผูกกับ Google Sheet: "1sWtO4fwScHbvDmu0PrGhFn3__k4QIBjlvDe70Rdokjw" โดยตรง
 * 2. แยกแท็บอย่างชัดเจน:
 *    - "ข้อมูลสถานการณ์ขนถ่าย" : บันทึกสถานการณ์ประจำชั่วโมงของ 43 สถานี
 *    - "รายงานอ้อยตกหล่น" : บันทึกรายงานอ้อยตกหล่นรายวัน
 * 3. จัดเก็บรูปภาพใน Google Drive ที่เดียวกับ Google Sheet:
 *    - สร้างโฟลเดอร์ "อ้อยตกหล่น2569/70" ในโฟลเดอร์เดียวกับ Google Sheet
 *    - สร้างโฟลเดอร์ย่อยรายวัน "วันที่ ..." ข้างในอัตโนมัติ
 * 4. รองรับคำสั่ง:
 *    - addRecord, updateRecord, deleteRecord (สถานการณ์สถานี)
 *    - addFallenCaneRecord, deleteFallenCaneRecord (รายงานอ้อยตกหล่น)
 * 5. ส่งข้อมูลกลับแบบ JSON รองรับทั้งสถานการณ์และรายงานอ้อยตกหล่น
 * 
 * วิธีการติดตั้ง / อัปเดตสคริปต์:
 * 1. ไปที่ https://script.google.com
 * 2. เปิดโครงการเดิมที่เชื่อมต่อกับชีต 1sWtO4fwScHbvDmu0PrGhFn3__k4QIBjlvDe70Rdokjw
 * 3. วางโค้ดนี้ทั้งหมดลงในไฟล์ Code.gs (แทนที่โค้ดเดิมทั้งหมด)
 * 4. กดไอคอน "บันทึก" (Save)
 * 5. กดปุ่ม "การทำให้ใช้งานได้" (Deploy) > "จัดการการทำให้ใช้งานได้" (Manage deployments)
 * 6. กดไอคอนดินสอ (แก้ไข) > เลือกเวอร์ชัน: "เวอร์ชันใหม่" (New version)
 *    หรือกด "การทำให้ใช้งานได้รายการใหม่" (New deployment)
 * 7. ประเภท: "เว็บแอปพลิเคชัน" (Web app)
 * 8. ผู้ที่มีสิทธิ์เข้าถึง: "ทุกคน" (Anyone)
 * 9. กด "ทำให้ใช้งานได้" (Deploy)
 */

const SPREADSHEET_ID = "1sWtO4fwScHbvDmu0PrGhFn3__k4QIBjlvDe70Rdokjw";
const TAB_NAME = "ข้อมูลสถานการณ์ขนถ่าย";
const FALLEN_CANE_TAB_NAME = "รายงานอ้อยตกหล่น";
const FALLEN_CANE_FOLDER_NAME = "อ้อยตกหล่น2569/70";
const STATION_CONFIG_TAB_NAME = "ตั้งค่าสถานีขนถ่าย";

// ฟังก์ชันดึง Google Sheet
function getSpreadsheet() {
  try {
    return SpreadsheetApp.openById(SPREADSHEET_ID);
  } catch (e) {
    Logger.log("openById error: " + e.toString());
    return SpreadsheetApp.getActiveSpreadsheet() || SpreadsheetApp.create("รายงานสถานการณ์สถานีขนถ่ายอ้อย_2569-70");
  }
}

// ฟังก์ชันหาโฟลเดอร์ Google Drive ที่ Google Sheet วางอยู่ (พร้อม Cache เพื่อความเร็ว)
function getSheetParentFolder() {
  try {
    const cache = CacheService.getScriptCache();
    const cachedId = cache.get("parent_folder_id");
    if (cachedId) {
      return DriveApp.getFolderById(cachedId);
    }
    const file = DriveApp.getFileById(SPREADSHEET_ID);
    const parents = file.getParents();
    if (parents.hasNext()) {
      const folder = parents.next();
      cache.put("parent_folder_id", folder.getId(), 21600);
      return folder;
    }
  } catch (e) {
    Logger.log("getParentFolder error: " + e.toString());
  }
  return DriveApp.getRootFolder();
}

// ฟังก์ชันสร้างหรือดึงแท็บ "ข้อมูลสถานการณ์ขนถ่าย"
function getOrCreateSheet(spreadsheet) {
  let sheet = spreadsheet.getSheetByName(TAB_NAME);
  if (!sheet) {
    sheet = spreadsheet.insertSheet(TAB_NAME, 0);
    const headers = [
      "รหัสบันทึก (ID)",
      "วันที่ (พ.ศ.)",
      "ช่วงเวลา",
      "ชื่อสถานีขนถ่าย",
      "สถานการณ์ / สถานะ",
      "หมายเหตุ",
      "ลิงก์รูปตาชั่ง (Google Drive)",
      "ลิงก์รูปเครน (Google Drive)",
      "ผู้บันทึก",
      "เวลาที่บันทึกลงระบบ"
    ];
    sheet.appendRow(headers);
    const headerRange = sheet.getRange(1, 1, 1, headers.length);
    headerRange.setBackground("#059669"); // Emerald Dark
    headerRange.setFontColor("#ffffff");
    headerRange.setFontWeight("bold");
    sheet.setFrozenRows(1);
  }
  return { sheet };
}

// ฟังก์ชันสร้างหรือดึงแท็บ "รายงานอ้อยตกหล่น"
function getOrCreateFallenCaneSheet(spreadsheet) {
  let sheet = spreadsheet.getSheetByName(FALLEN_CANE_TAB_NAME);
  if (!sheet) {
    sheet = spreadsheet.insertSheet(FALLEN_CANE_TAB_NAME);
    const headers = [
      "รหัสบันทึก (ID)",
      "วันที่ (พ.ศ.)",
      "ชื่อสถานีขนถ่าย",
      "หมายเหตุ",
      "ลิงก์รูปอ้อยตกหล่น (Google Drive)",
      "ผู้บันทึก",
      "เวลาที่บันทึกลงระบบ"
    ];
    sheet.appendRow(headers);
    const headerRange = sheet.getRange(1, 1, 1, headers.length);
    headerRange.setBackground("#b45309"); // Amber Dark
    headerRange.setFontColor("#ffffff");
    headerRange.setFontWeight("bold");
    sheet.setFrozenRows(1);
  }
  return sheet;
}

// ฟังก์ชันสร้างหรือดึงแท็บ "ตั้งค่าสถานีขนถ่าย"
function getOrCreateStationConfigSheet(spreadsheet) {
  let sheet = spreadsheet.getSheetByName(STATION_CONFIG_TAB_NAME);
  if (!sheet) {
    sheet = spreadsheet.insertSheet(STATION_CONFIG_TAB_NAME);
    const headers = ["คีย์ตั้งค่า", "ข้อมูล JSON", "อัปเดตล่าสุด"];
    sheet.appendRow(headers);
    const headerRange = sheet.getRange(1, 1, 1, headers.length);
    headerRange.setBackground("#0f766e");
    headerRange.setFontColor("#ffffff");
    headerRange.setFontWeight("bold");
    sheet.setFrozenRows(1);
  }
  return sheet;
}

// ฟังก์ชันสร้างหรือดึงโฟลเดอร์ "อ้อยตกหล่น2569/70" ในโฟลเดอร์เดียวกับ Google Sheet (พร้อม Cache)
function getOrCreateFallenCaneFolder(parentFolder) {
  const cache = CacheService.getScriptCache();
  const cachedId = cache.get("fallen_root_folder_id");
  if (cachedId) {
    try {
      return DriveApp.getFolderById(cachedId);
    } catch (e) {}
  }
  const folders = parentFolder.getFoldersByName(FALLEN_CANE_FOLDER_NAME);
  if (folders.hasNext()) {
    const f = folders.next();
    cache.put("fallen_root_folder_id", f.getId(), 21600);
    return f;
  }
  const newFolder = parentFolder.createFolder(FALLEN_CANE_FOLDER_NAME);
  try {
    newFolder.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  } catch (e) {}
  cache.put("fallen_root_folder_id", newFolder.getId(), 21600);
  return newFolder;
}

// ฟังก์ชันสร้างหรือดึง "โฟลเดอร์รายวัน (Daily Folder)" พร้อม Cache ลดเวลาค้นหา Drive
function getOrCreateDailyFolder(parentFolder, dateStr, thaiDateFormatted) {
  let dailyFolderName = "";
  if (thaiDateFormatted && thaiDateFormatted.toString().trim() !== "") {
    dailyFolderName = "วันที่ " + thaiDateFormatted.toString().trim();
  } else if (dateStr && dateStr.toString().trim() !== "") {
    dailyFolderName = "วันที่ " + dateStr.toString().trim();
  } else {
    dailyFolderName = "วันที่ " + Utilities.formatDate(new Date(), "GMT+7", "yyyy-MM-dd");
  }

  const cache = CacheService.getScriptCache();
  const cacheKey = "daily_" + parentFolder.getId() + "_" + dailyFolderName;
  const cachedId = cache.get(cacheKey);
  if (cachedId) {
    try {
      return DriveApp.getFolderById(cachedId);
    } catch (e) {}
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

// ฟังก์ชันบันทึกรูป Base64 ลงในโฟลเดอร์ Google Drive
function saveImageToDrive(folder, base64Data, filename) {
  if (!base64Data || typeof base64Data !== "string") {
    return "";
  }
  if (!base64Data.startsWith("data:image")) {
    // Already a URL or empty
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

// ดึง Google Drive File ID จากลิงก์
function extractDriveFileIdFromUrl(url) {
  if (!url || typeof url !== "string") return null;
  const str = url.trim();
  if (!str || str === "-") return null;
  const dMatch = str.match(/\/d\/([a-zA-Z0-9_-]+)/);
  if (dMatch && dMatch[1]) return dMatch[1];
  const idMatch = str.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (idMatch && idMatch[1]) return idMatch[1];
  if (/^[a-zA-Z0-9_-]{25,}$/.test(str)) return str;
  return null;
}

// ย้ายไฟล์รูปใน Google Drive ไปถังขยะ (ลบออกจาก Drive)
function trashDriveFileByUrl(url) {
  const fileId = extractDriveFileIdFromUrl(url);
  if (!fileId) return false;
  try {
    const file = DriveApp.getFileById(fileId);
    if (!file.isTrashed()) {
      file.setTrashed(true);
    }
    return true;
  } catch (err) {
    Logger.log("trashDriveFileByUrl error: " + err.toString());
    return false;
  }
}

// ตรวจสอบว่าไฟล์รูปใน Google Drive ยังมีอยู่จริงและไม่ได้อยู่ในถังขยะ
function isDriveFileActive(url) {
  const fileId = extractDriveFileIdFromUrl(url);
  if (!fileId) return false;
  try {
    const file = DriveApp.getFileById(fileId);
    return !file.isTrashed();
  } catch (err) {
    Logger.log("isDriveFileActive check failed: " + err.toString());
    return false;
  }
}

// จัดการคำขอแบบ POST (อัปโหลดรูปก่อน แล้วค่อย Lock เฉพาะตอนเขียนลงชีต เพื่อลดการค้างเมื่อส่งพร้อมกันหลายสถานี)
function doPost(e) {
  const lock = LockService.getScriptLock();
  let hasLock = false;

  try {
    const postData = JSON.parse(e.postData.contents);
    const action = postData.action || "addRecord";
    const spreadsheet = getSpreadsheet();
    const parentFolder = getSheetParentFolder();

    // 1. เพิ่มข้อมูลสถานการณ์ขนถ่าย (Add Record)
    if (action === "addRecord") {
      const rec = postData.record;
      const dailyFolder = getOrCreateDailyFolder(parentFolder, rec.dateStr, rec.thaiDateFormatted);

      let scaleUrl = "";
      let craneUrl = "";
      const timeClean = (rec.timeSlot || "").replace(/[\s\:]/g, "_");
      const stationClean = (rec.stationName || "สถานี").replace(/[\s\/]/g, "_");
      const recordId = rec.id || ("REC-" + Date.now());

      // อัปโหลดรูปลง Drive นอก Lock เพื่อให้หลายสถานีอัปโหลดพร้อมกันได้เร็วขึ้น
      if (rec.scaleImageUrl) {
        const scaleName = rec.scaleImageName || ("ตาชั่ง_" + stationClean + "_" + timeClean + "_" + recordId + ".jpg");
        scaleUrl = saveImageToDrive(dailyFolder, rec.scaleImageUrl, scaleName);
      }
      if (rec.craneImageUrl) {
        const craneName = rec.craneImageName || ("เครน_" + stationClean + "_" + timeClean + "_" + recordId + ".jpg");
        craneUrl = saveImageToDrive(dailyFolder, rec.craneImageUrl, craneName);
      }

      hasLock = lock.tryLock(15000);
      const { sheet } = getOrCreateSheet(spreadsheet);

      // ป้องกันการบันทึกซ้ำเมื่อระบบส่งซ้ำอัตโนมัติ (Deduplicate by ID)
      const lastRow = sheet.getLastRow();
      if (lastRow > 1) {
        const idValues = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
        for (let i = idValues.length - 1; i >= 0; i--) {
          if (String(idValues[i][0]).trim() == String(recordId).trim()) {
            return ContentService.createTextOutput(JSON.stringify({
              status: "success",
              message: "บันทึกข้อมูลนี้ไว้แล้ว",
              scaleUrl: scaleUrl,
              craneUrl: craneUrl
            })).setMimeType(ContentService.MimeType.JSON);
          }
        }
      }

      const newRow = [
        recordId,
        rec.thaiDateFormatted || "",
        rec.timeSlot || "",
        rec.stationName || "",
        Array.isArray(rec.statuses) ? rec.statuses.join(", ") : (rec.statuses || ""),
        rec.note || "-",
        scaleUrl || (rec.scaleImageUrl ? "มีรูปภาพในระบบ" : "-"),
        craneUrl || (rec.craneImageUrl ? "มีรูปภาพในระบบ" : "-"),
        rec.recordedBy || "ผู้บันทึก",
        new Date().toLocaleString("th-TH")
      ];
      sheet.appendRow(newRow);

      return ContentService.createTextOutput(JSON.stringify({
        status: "success",
        message: "บันทึกข้อมูลและรูปภาพลง Google Drive สำเร็จ",
        dailyFolderName: dailyFolder.getName(),
        dailyFolderUrl: dailyFolder.getUrl(),
        scaleUrl: scaleUrl,
        craneUrl: craneUrl
      })).setMimeType(ContentService.MimeType.JSON);
    }

    // 2. แก้ไขข้อมูลสถานการณ์ขนถ่าย (Update Record)
    if (action === "updateRecord") {
      const rec = postData.record;
      const dailyFolder = getOrCreateDailyFolder(parentFolder, rec.dateStr, rec.thaiDateFormatted);
      const timeClean = (rec.timeSlot || "").replace(/[\s\:]/g, "_");
      const stationClean = (rec.stationName || "สถานี").replace(/[\s\/]/g, "_");

      let newScaleUrl = "";
      let newCraneUrl = "";
      if (rec.scaleImageUrl && rec.scaleImageUrl.startsWith("data:image")) {
        const scaleName = rec.scaleImageName || ("ตาชั่ง_" + stationClean + "_" + timeClean + "_" + rec.id + ".jpg");
        newScaleUrl = saveImageToDrive(dailyFolder, rec.scaleImageUrl, scaleName);
      }
      if (rec.craneImageUrl && rec.craneImageUrl.startsWith("data:image")) {
        const craneName = rec.craneImageName || ("เครน_" + stationClean + "_" + timeClean + "_" + rec.id + ".jpg");
        newCraneUrl = saveImageToDrive(dailyFolder, rec.craneImageUrl, craneName);
      }

      hasLock = lock.tryLock(15000);
      const { sheet } = getOrCreateSheet(spreadsheet);
      const data = sheet.getDataRange().getValues();
      let foundRow = -1;

      for (let i = 1; i < data.length; i++) {
        if (data[i][0] == rec.id) {
          foundRow = i + 1;
          break;
        }
      }

      if (foundRow > 0) {
        const scaleUrl = newScaleUrl || (rec.scaleImageUrl ? data[foundRow - 1][6] : "-");
        const craneUrl = newCraneUrl || (rec.craneImageUrl ? data[foundRow - 1][7] : "-");

        sheet.getRange(foundRow, 2, 1, 9).setValues([[
          rec.thaiDateFormatted || "",
          rec.timeSlot || "",
          rec.stationName || "",
          Array.isArray(rec.statuses) ? rec.statuses.join(", ") : (rec.statuses || ""),
          rec.note || "-",
          scaleUrl || "-",
          craneUrl || "-",
          rec.recordedBy || "ผู้บันทึก",
          new Date().toLocaleString("th-TH") + " (แก้ไข)"
        ]]);

        return ContentService.createTextOutput(JSON.stringify({
          status: "success",
          message: "แก้ไขข้อมูลและบันทึกรูปภาพเรียบร้อยแล้ว",
          dailyFolderName: dailyFolder.getName(),
          dailyFolderUrl: dailyFolder.getUrl(),
          scaleUrl: scaleUrl,
          craneUrl: craneUrl
        })).setMimeType(ContentService.MimeType.JSON);
      }
    }

    // 3. ลบข้อมูลสถานการณ์ขนถ่าย (Delete Record + ลบรูปใน Drive)
    if (action === "deleteRecord") {
      const recObj = postData.record || {};
      const recordId = postData.id || postData.recordId || recObj.id || recObj.recordId;
      if (!recordId) {
        return ContentService.createTextOutput(JSON.stringify({
          status: "error",
          message: "ไม่พบรหัสที่ต้องการลบ"
        })).setMimeType(ContentService.MimeType.JSON);
      }
      if (recObj.scaleImageUrl) trashDriveFileByUrl(recObj.scaleImageUrl);
      if (recObj.craneImageUrl) trashDriveFileByUrl(recObj.craneImageUrl);

      hasLock = lock.tryLock(15000);
      const { sheet } = getOrCreateSheet(spreadsheet);
      const data = sheet.getDataRange().getValues();
      for (let i = 1; i < data.length; i++) {
        if (String(data[i][0]).trim() == String(recordId).trim()) {
          trashDriveFileByUrl(data[i][6]);
          trashDriveFileByUrl(data[i][7]);
          sheet.deleteRow(i + 1);
          return ContentService.createTextOutput(JSON.stringify({
            status: "success",
            message: "ลบข้อมูลและรูปภาพใน Google Drive สำเร็จ"
          })).setMimeType(ContentService.MimeType.JSON);
        }
      }
      return ContentService.createTextOutput(JSON.stringify({
        status: "success",
        message: "ข้อมูลถูกลบไปแล้วหรือไม่มีในระบบ"
      })).setMimeType(ContentService.MimeType.JSON);
    }

    // 4. บันทึกข้อมูลรายงานอ้อยตกหล่น (Add Fallen Cane Record)
    if (action === "addFallenCaneRecord") {
      const fallenRootFolder = getOrCreateFallenCaneFolder(parentFolder);
      const rec = postData.record;
      const dailyFolder = getOrCreateDailyFolder(fallenRootFolder, rec.dateStr, rec.thaiDateFormatted);

      const recordId = rec.id || ("FALLEN-" + Date.now());
      let imageUrl = "";
      const stationClean = (rec.stationName || "สถานี").replace(/[\s\/]/g, "_");

      if (rec.imageUrl && rec.imageUrl.startsWith("data:image")) {
        const imgName = rec.imageName || ("อ้อยตกหล่น_" + stationClean + "_" + recordId + ".jpg");
        imageUrl = saveImageToDrive(dailyFolder, rec.imageUrl, imgName);
      } else if (rec.imageUrl && rec.imageUrl.startsWith("http")) {
        imageUrl = rec.imageUrl;
      }

      hasLock = lock.tryLock(15000);
      const fallenSheet = getOrCreateFallenCaneSheet(spreadsheet);
      const existingData = fallenSheet.getDataRange().getValues();
      for (let i = 1; i < existingData.length; i++) {
        if (String(existingData[i][0]).trim() == String(recordId).trim()) {
          return ContentService.createTextOutput(JSON.stringify({
            status: "success",
            message: "รายการนี้ถูกบันทึกไว้แล้ว",
            imageUrl: existingData[i][4] || "",
            recordId: recordId
          })).setMimeType(ContentService.MimeType.JSON);
        }
      }

      const newRow = [
        recordId,
        rec.thaiDateFormatted || "",
        rec.stationName || "",
        rec.note || "-",
        imageUrl || (rec.imageUrl ? "มีรูปภาพในระบบ" : "-"),
        rec.recordedBy || "ผู้บันทึก",
        new Date().toLocaleString("th-TH")
      ];
      fallenSheet.appendRow(newRow);

      return ContentService.createTextOutput(JSON.stringify({
        status: "success",
        message: "บันทึกรายงานอ้อยตกหล่นลง Google Sheet และ Google Drive เรียบร้อย",
        dailyFolderName: dailyFolder.getName(),
        dailyFolderUrl: dailyFolder.getUrl(),
        imageUrl: imageUrl,
        recordId: recordId
      })).setMimeType(ContentService.MimeType.JSON);
    }

    // 5. ลบรายงานอ้อยตกหล่น (Delete Fallen Cane Record + ลบรูปใน Drive)
    if (action === "deleteFallenCaneRecord") {
      const recObj = postData.record || {};
      const recordId = postData.id || postData.recordId || recObj.id || recObj.recordId;
      if (!recordId) {
        return ContentService.createTextOutput(JSON.stringify({
          status: "error",
          message: "ไม่พบรหัสที่ต้องการลบ"
        })).setMimeType(ContentService.MimeType.JSON);
      }
      if (recObj.imageUrl) trashDriveFileByUrl(recObj.imageUrl);
      if (recObj.driveUrl) trashDriveFileByUrl(recObj.driveUrl);

      hasLock = lock.tryLock(15000);
      const fallenSheet = getOrCreateFallenCaneSheet(spreadsheet);
      const data = fallenSheet.getDataRange().getValues();
      for (let i = 1; i < data.length; i++) {
        if (String(data[i][0]).trim() == String(recordId).trim()) {
          trashDriveFileByUrl(data[i][4]);
          fallenSheet.deleteRow(i + 1);
          return ContentService.createTextOutput(JSON.stringify({
            status: "success",
            message: "ลบรายงานอ้อยตกหล่นและรูปภาพใน Google Drive สำเร็จ"
          })).setMimeType(ContentService.MimeType.JSON);
        }
      }
      return ContentService.createTextOutput(JSON.stringify({
        status: "success",
        message: "รายงานถูกลบไปแล้วหรือไม่มีในระบบ"
      })).setMimeType(ContentService.MimeType.JSON);
    }

    // 6. บันทึกการตั้งค่าสถานีขนถ่าย (Save Station Config)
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
      return ContentService.createTextOutput(JSON.stringify({
        status: "success",
        message: "บันทึกการตั้งค่าสถานีขนถ่ายเรียบร้อย"
      })).setMimeType(ContentService.MimeType.JSON);
    }

    return ContentService.createTextOutput(JSON.stringify({
      status: "error",
      message: "ไม่พบคำสั่งที่ต้องการ: " + action
    })).setMimeType(ContentService.MimeType.JSON);

  } catch (error) {
    return ContentService.createTextOutput(JSON.stringify({
      status: "error",
      message: error.toString()
    })).setMimeType(ContentService.MimeType.JSON);
  } finally {
    if (hasLock) {
      try {
        lock.releaseLock();
      } catch (releaseErr) {}
    }
  }
}

// แปลงวันที่ในชีต (พ.ศ. / Date object / YYYY-MM-DD / DD/MM/YYYY) เป็น yyyy-MM-dd (ค.ศ.)
function normalizeSheetDateToIso(val) {
  if (!val) return "";
  if (Object.prototype.toString.call(val) === "[object Date]" && !isNaN(val.getTime())) {
    const formatted = Utilities.formatDate(val, "GMT+7", "yyyy-MM-dd");
    const parts = formatted.split("-");
    const y = parseInt(parts[0], 10);
    if (y > 2400) {
      return (y - 543) + "-" + parts[1] + "-" + parts[2];
    }
    return formatted;
  }
  const str = String(val).trim();
  const isoMatch = str.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (isoMatch) {
    let y = parseInt(isoMatch[1], 10);
    if (y > 2400) y -= 543;
    return y + "-" + ("0" + isoMatch[2]).slice(-2) + "-" + ("0" + isoMatch[3]).slice(-2);
  }
  const slashMatch = str.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (slashMatch) {
    let y = parseInt(slashMatch[3], 10);
    if (y > 2400) y -= 543;
    return y + "-" + ("0" + slashMatch[2]).slice(-2) + "-" + ("0" + slashMatch[1]).slice(-2);
  }
  const shortMonths = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
  const fullMonths = ["มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน", "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"];
  const thaiParts = str.replace(/^วันที่\s*/, "").replace(/พ\.ศ\.\s*/g, "").trim().split(/\s+/);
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

// จัดการคำขอแบบ GET (ดึงข้อมูลสถานการณ์ตามวันที่หรือทั้งหมด และรายงานอ้อยตกหล่น)
function doGet(e) {
  try {
    const params = (e && e.parameter) ? e.parameter : {};
    const filterDate = params.date ? String(params.date).trim() : "";
    const filterThaiDate = params.thaiDate ? String(params.thaiDate).trim() : "";
    const hasDateFilter = filterDate !== "" && filterDate !== "all";

    const spreadsheet = getSpreadsheet();
    const { sheet } = getOrCreateSheet(spreadsheet);
    const fallenSheet = getOrCreateFallenCaneSheet(spreadsheet);
    const parentFolder = getSheetParentFolder();
    const fallenRootFolder = getOrCreateFallenCaneFolder(parentFolder);
    
    // 1. Station records (กรองตามวันที่ที่เลือกถ้ามีพารามิเตอร์ date เพื่อลดขนาดข้อมูล)
    const data = sheet.getDataRange().getValues();
    const headers = data[0] || [];
    const dateColIdx = headers.indexOf("วันที่ (พ.ศ.)");
    const rows = [];
    for (let i = 1; i < data.length; i++) {
      if (hasDateFilter && dateColIdx >= 0) {
        const rawCell = data[i][dateColIdx];
        const rawCellStr = rawCell ? String(rawCell).trim() : "";
        const isoCell = normalizeSheetDateToIso(rawCell);
        if (isoCell !== filterDate && (!filterThaiDate || rawCellStr !== filterThaiDate)) {
          continue;
        }
      }
      const row = {};
      for (let j = 0; j < headers.length; j++) {
        row[headers[j]] = data[i][j];
      }
      rows.push(row);
    }

    // 2. Fallen cane records (เฉพาะรายการที่มีอยู่จริงใน Google Sheet และไฟล์รูปยังไม่ถูกลบใน Google Drive)
    const fallenData = fallenSheet.getDataRange().getValues();
    const fallenHeaders = fallenData[0] || [];
    const fallenRows = [];
    for (let i = 1; i < fallenData.length; i++) {
      const row = {};
      for (let j = 0; j < fallenHeaders.length; j++) {
        row[fallenHeaders[j]] = fallenData[i][j];
      }
      const imgLink = row["ลิงก์รูปอ้อยตกหล่น (Google Drive)"];
      if (isDriveFileActive(imgLink)) {
        fallenRows.push(row);
      }
    }
    
    // 3. Station Config (if available)
    let stationConfig = null;
    const cfgSheet = spreadsheet.getSheetByName(STATION_CONFIG_TAB_NAME);
    if (cfgSheet) {
      const cfgData = cfgSheet.getDataRange().getValues();
      for (let i = 1; i < cfgData.length; i++) {
        if (String(cfgData[i][0]).trim() === "station_config_v1" && cfgData[i][1]) {
          try {
            stationConfig = JSON.parse(cfgData[i][1]);
          } catch (parseErr) {}
          break;
        }
      }
    }
    
    return ContentService.createTextOutput(JSON.stringify({
      status: "success",
      message: "ระบบเชื่อมต่อ Google Sheet และ Google Drive สำเร็จ",
      spreadsheetId: SPREADSHEET_ID,
      sheetUrl: spreadsheet.getUrl(),
      driveFolderUrl: parentFolder.getUrl(),
      fallenCaneFolderUrl: fallenRootFolder.getUrl(),
      totalRecords: rows.length,
      data: rows,
      totalFallenCaneRecords: fallenRows.length,
      fallenCaneData: fallenRows,
      stationConfig: stationConfig
    })).setMimeType(ContentService.MimeType.JSON);
    
  } catch (error) {
    return ContentService.createTextOutput(JSON.stringify({
      status: "error",
      message: error.toString()
    })).setMimeType(ContentService.MimeType.JSON);
  }
}
`;
