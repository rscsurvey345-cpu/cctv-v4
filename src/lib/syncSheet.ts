import { StationRecord, StatusType, FallenCaneRecord, StationItem, StationGroup } from '../types';
import { THAI_SHORT_MONTHS, THAI_MONTHS, toThaiDateFormatted } from '../constants/stations';
import {
  DEFAULT_SCRIPT_WEBHOOK_URL,
  TARGET_SPREADSHEET_ID,
  extractSpreadsheetId,
  getDeletedRecordIds,
  getDeletedFallenCaneIds,
} from './storage';

/**
 * Extracts Google Drive file ID from various link styles
 */
export function extractGoogleDriveFileId(url?: string): string | null {
  if (!url) return null;
  const str = String(url).trim();
  if (!str || str === '-' || str.startsWith('data:image')) return null;

  const dMatch = str.match(/\/d\/([a-zA-Z0-9_-]+)/);
  if (dMatch && dMatch[1]) return dMatch[1];

  const idMatch = str.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (idMatch && idMatch[1]) return idMatch[1];

  if (/^[a-zA-Z0-9_-]{25,}$/.test(str)) return str;

  return null;
}

/**
 * Direct embeddable CDN URL for Google Drive files (works cleanly inside iFrames)
 */
export function getDriveThumbnailUrl(url?: string, size: number = 800): string {
  if (!url) return '';
  const trimmed = String(url).trim();
  if (!trimmed || trimmed === '-') return '';
  if (trimmed.startsWith('data:image')) return trimmed;

  const fileId = extractGoogleDriveFileId(trimmed);
  if (fileId) {
    return `https://lh3.googleusercontent.com/d/${fileId}=w${size}`;
  }
  return trimmed;
}

/**
 * Secondary fallback URL if CDN is temporarily unavailable
 */
export function getDriveFallbackUrl(url?: string): string {
  if (!url) return '';
  const trimmed = String(url).trim();
  if (!trimmed || trimmed === '-' || trimmed.startsWith('data:image')) return trimmed;

  const fileId = extractGoogleDriveFileId(trimmed);
  if (fileId) {
    return `https://drive.google.com/thumbnail?id=${fileId}&sz=w800`;
  }
  return trimmed;
}

function toLocalIsoDate(d: Date): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Formats date from Google Sheet row (supports ISO strings, YYYY-MM-DD, DD/MM/YYYY, and Thai dates e.g. "5 ธ.ค. 2569")
 */
export function formatSheetDate(raw: any): { thaiFormatted: string; dateStr: string; buddhistYear: number } {
  if (!raw) {
    const today = new Date();
    const thaiYear = today.getFullYear() + 543;
    const m = today.getMonth();
    const d = today.getDate();
    return {
      thaiFormatted: `${d} ${THAI_SHORT_MONTHS[m]} ${thaiYear}`,
      dateStr: toLocalIsoDate(today),
      buddhistYear: thaiYear,
    };
  }

  const rawStr = String(raw).trim();

  // 1. ISO timestamp string
  if (rawStr.includes('T') && rawStr.includes('Z')) {
    const utc = new Date(rawStr).getTime();
    if (!isNaN(utc)) {
      const thaiTime = new Date(utc + 7 * 3600 * 1000);
      const rawYear = thaiTime.getUTCFullYear();
      const m = thaiTime.getUTCMonth();
      const d = thaiTime.getUTCDate();
      const ceYear = rawYear > 2400 ? rawYear - 543 : rawYear;
      const beYear = rawYear > 2400 ? rawYear : rawYear + 543;
      const dateStr = `${ceYear}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      return { thaiFormatted: `${d} ${THAI_SHORT_MONTHS[m]} ${beYear}`, dateStr, buddhistYear: beYear };
    }
  }

  // 2. ISO date YYYY-MM-DD
  const isoMatch = rawStr.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (isoMatch) {
    const rawYear = parseInt(isoMatch[1], 10);
    const m = parseInt(isoMatch[2], 10) - 1;
    const d = parseInt(isoMatch[3], 10);
    const ceYear = rawYear > 2400 ? rawYear - 543 : rawYear;
    const beYear = rawYear > 2400 ? rawYear : rawYear + 543;
    return {
      thaiFormatted: `${d} ${THAI_SHORT_MONTHS[m] || ''} ${beYear}`,
      dateStr: `${ceYear}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
      buddhistYear: beYear,
    };
  }

  // 3. Slash format DD/MM/YYYY
  const slashMatch = rawStr.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (slashMatch) {
    const d = parseInt(slashMatch[1], 10);
    const m = parseInt(slashMatch[2], 10) - 1;
    const rawYear = parseInt(slashMatch[3], 10);
    const ceYear = rawYear > 2400 ? rawYear - 543 : rawYear;
    const beYear = rawYear > 2400 ? rawYear : rawYear + 543;
    return {
      thaiFormatted: `${d} ${THAI_SHORT_MONTHS[m] || ''} ${beYear}`,
      dateStr: `${ceYear}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
      buddhistYear: beYear,
    };
  }

  // 4. Thai formatted string e.g. "5 ธ.ค. 2569" or "5 ธันวาคม 2569"
  const thaiParts = rawStr.replace(/^วันที่\s*/, '').replace(/พ\.ศ\.\s*/g, '').trim().split(/\s+/);
  if (thaiParts.length >= 3) {
    const d = parseInt(thaiParts[0], 10);
    const mText = thaiParts[1];
    const yNum = parseInt(thaiParts[2], 10);
    let mIdx = THAI_SHORT_MONTHS.indexOf(mText);
    if (mIdx < 0) mIdx = THAI_MONTHS.indexOf(mText);
    if (!isNaN(d) && mIdx >= 0 && !isNaN(yNum)) {
      const ceYear = yNum > 2400 ? yNum - 543 : yNum;
      const beYear = yNum > 2400 ? yNum : yNum + 543;
      const dateStr = `${ceYear}-${String(mIdx + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      return {
        thaiFormatted: `${d} ${THAI_SHORT_MONTHS[mIdx]} ${beYear}`,
        dateStr,
        buddhistYear: beYear,
      };
    }
  }

  const today = new Date();
  let detectedYear = today.getFullYear() + 543;
  if (rawStr.includes('2570')) detectedYear = 2570;
  else if (rawStr.includes('2569')) detectedYear = 2569;

  return {
    thaiFormatted: rawStr,
    dateStr: toLocalIsoDate(today),
    buddhistYear: detectedYear,
  };
}

/**
 * Parses a single Google Sheet row into a StationRecord
 */
export function parseSheetRowToRecord(row: Record<string, any>, index: number): StationRecord {
  const id = String(row['รหัสบันทึก (ID)'] || `REC-SHEET-${index}`).trim();
  const stationName = String(row['ชื่อสถานีขนถ่าย'] || 'ไม่ระบุสถานี').trim();
  const timeSlot = String(row['ช่วงเวลา'] || '08:00 - 09:00 น.').trim();

  const rawStatus = String(row['สถานการณ์ / สถานะ'] || '');
  const statuses: StatusType[] = rawStatus
    ? (rawStatus.split(',').map((s: string) => s.trim()).filter(Boolean) as StatusType[])
    : ['ปกติ'];

  const note = !row['หมายเหตุ'] || row['หมายเหตุ'] === '-' ? '' : String(row['หมายเหตุ']);
  const recordedBy = String(row['ผู้บันทึก'] || 'ผู้บันทึก').trim();

  const rawScale = row['ลิงก์รูปตาชั่ง (Google Drive)'];
  const scaleDriveUrl =
    !rawScale || rawScale === '-' || rawScale === 'มีรูปภาพในระบบ' ? '' : String(rawScale).trim();
  const rawCrane = row['ลิงก์รูปเครน (Google Drive)'];
  const craneDriveUrl =
    !rawCrane || rawCrane === '-' || rawCrane === 'มีรูปภาพในระบบ' ? '' : String(rawCrane).trim();

  const dateSource = row['วันที่ ISO (YYYY-MM-DD)'] || row['วันที่ (พ.ศ.)'];
  const { thaiFormatted, dateStr, buddhistYear } = formatSheetDate(dateSource);

  let createdAt = Date.now() - index;
  if (row['เวลาที่บันทึกลงระบบ']) {
    const parsed = Date.parse(String(row['เวลาที่บันทึกลงระบบ']).replace(/\s*\(.*\)$/, ''));
    if (!isNaN(parsed)) createdAt = parsed;
  }

  return {
    id,
    dateStr,
    thaiDateFormatted: thaiFormatted,
    buddhistYear,
    timeSlot,
    stationName,
    statuses: statuses.length > 0 ? statuses : ['ปกติ'],
    note,
    recordedBy,
    scaleImageUrl: scaleDriveUrl || undefined,
    craneImageUrl: craneDriveUrl || undefined,
    scaleImageName: scaleDriveUrl ? `ตาชั่ง_${stationName}` : undefined,
    craneImageName: craneDriveUrl ? `เครน_${stationName}` : undefined,
    scaleDriveId: scaleDriveUrl || undefined,
    craneDriveId: craneDriveUrl || undefined,
    syncedToGoogleSheet: true,
    createdAt,
    updatedAt: createdAt,
  };
}

/**
 * Parses a single Google Sheet row into a FallenCaneRecord
 */
export function parseFallenCaneSheetRowToRecord(
  row: Record<string, any>,
  index: number
): FallenCaneRecord {
  const id = String(row['รหัสบันทึก (ID)'] || `FALLEN-SHEET-${index}`).trim();
  const stationName = String(row['ชื่อสถานีขนถ่าย'] || 'ไม่ระบุสถานี').trim();
  const dateSource = row['วันที่ ISO (YYYY-MM-DD)'] || row['วันที่ (พ.ศ.)'];
  const { thaiFormatted, dateStr, buddhistYear } = formatSheetDate(dateSource);
  const note =
    !row['หมายเหตุ'] || row['หมายเหตุ'] === '-'
      ? row['บริเวณหรือจุดที่พบอ้อยตกหล่น']
        ? String(row['บริเวณหรือจุดที่พบอ้อยตกหล่น'])
        : ''
      : String(row['หมายเหตุ']);
  const recordedBy = String(row['ผู้บันทึก'] || 'ผู้บันทึก').trim();
  const rawImg = row['ลิงก์รูปอ้อยตกหล่น (Google Drive)'];
  const imageUrl = !rawImg || rawImg === '-' || rawImg === 'มีรูปภาพในระบบ' ? '' : String(rawImg).trim();

  let createdAt = Date.now() - index;
  if (row['เวลาที่บันทึกลงระบบ']) {
    const parsed = Date.parse(String(row['เวลาที่บันทึกลงระบบ']));
    if (!isNaN(parsed)) createdAt = parsed;
  }

  return {
    id,
    stationName,
    dateStr,
    thaiDateFormatted: thaiFormatted,
    buddhistYear,
    imageUrl,
    imageName: imageUrl ? `อ้อยตกหล่น_${stationName}` : undefined,
    driveUrl: imageUrl || undefined,
    note,
    recordedBy,
    createdAt,
    updatedAt: createdAt,
    syncedToGoogleSheet: true,
  };
}

export interface FetchSheetResult {
  success: boolean;
  records: StationRecord[];
  total: number;
  fallenCaneRecords: FallenCaneRecord[];
  totalFallenCane: number;
  stationConfig?: {
    stations: StationItem[];
    groups: StationGroup[];
    updatedAt?: number;
  };
  message?: string;
  sheetUrl?: string;
  driveFolderUrl?: string;
  spreadsheetId?: string;
  scriptVersion?: string;
  fromCache?: boolean;
}

export interface FetchSheetOptions {
  dateStr?: string; // Specific ISO date 'YYYY-MM-DD', or 'all'
  monthPrefix?: string; // Specific ISO month 'YYYY-MM'
  fallenDateStr?: string; // Specific date for fallen cane, or 'all'
  spreadsheetId?: string;
  includeConfig?: boolean;
  includeFallen?: boolean;
  forceRefresh?: boolean;
}

// --- In-memory deduplication & TTL cache (zero auto-polling, minimizes Apps Script calls) ---
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes per scope unless user clicks Refresh
const responseCache = new Map<string, { result: FetchSheetResult; fetchedAt: number }>();
const inFlightRequests = new Map<string, Promise<FetchSheetResult>>();

export function invalidateSheetCache(dateStr?: string): void {
  if (!dateStr) {
    responseCache.clear();
    return;
  }
  const monthKey = dateStr.slice(0, 7);
  Array.from(responseCache.keys()).forEach((key) => {
    if (key.includes(dateStr) || key.includes(monthKey) || key.includes('date=all')) {
      responseCache.delete(key);
    }
  });
}

function getTargetUrl(webhookUrl?: string): string {
  return webhookUrl && webhookUrl.trim() ? webhookUrl.trim() : DEFAULT_SCRIPT_WEBHOOK_URL;
}

/**
 * Batch GET from Google Apps Script Web App
 * Fetches daily/monthly/all station records + fallen cane + station config in a SINGLE HTTP request.
 */
export async function fetchRecordsFromGoogleSheet(
  webhookUrl?: string,
  options?: FetchSheetOptions
): Promise<FetchSheetResult> {
  const targetUrl = getTargetUrl(webhookUrl);
  if (!targetUrl) {
    return {
      success: false,
      records: [],
      total: 0,
      fallenCaneRecords: [],
      totalFallenCane: 0,
      message: 'ยังไม่ได้ตั้งค่า Google Apps Script Web App URL',
    };
  }

  const requestedDate =
    options?.dateStr && options.dateStr !== 'all' ? options.dateStr.trim() : null;
  const requestedMonth =
    !requestedDate && options?.monthPrefix && /^\d{4}-\d{2}$/.test(options.monthPrefix)
      ? options.monthPrefix.trim()
      : null;
  const requestedFallenDate = options?.fallenDateStr
    ? options.fallenDateStr.trim()
    : requestedDate || 'all';
  const customSheetId = options?.spreadsheetId?.trim() || '';
  const includeConfig = options?.includeConfig !== false;
  const includeFallen = options?.includeFallen !== false;

  const cacheKey = `${targetUrl}|sid=${customSheetId}|date=${requestedDate || (requestedMonth ? '' : 'all')}|month=${requestedMonth || ''}|f=${includeFallen ? requestedFallenDate : '0'}`;

  if (!options?.forceRefresh) {
    const cached = responseCache.get(cacheKey);
    if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
      return { ...cached.result, fromCache: true };
    }
    const existingFlight = inFlightRequests.get(cacheKey);
    if (existingFlight) {
      return existingFlight;
    }
  }

  const task = (async (): Promise<FetchSheetResult> => {
    try {
      const customSheetIdClean = customSheetId ? extractSpreadsheetId(customSheetId) : '';
      const urlObj = new URL(targetUrl);
      urlObj.searchParams.set('_ts', String(Date.now()));
      if (customSheetIdClean) urlObj.searchParams.set('spreadsheetId', customSheetIdClean);
      if (requestedDate) {
        urlObj.searchParams.set('date', requestedDate);
        urlObj.searchParams.set('thaiDate', toThaiDateFormatted(requestedDate));
      } else if (requestedMonth) {
        urlObj.searchParams.set('month', requestedMonth);
      } else {
        urlObj.searchParams.set('date', 'all');
      }
      if (includeFallen && requestedFallenDate) {
        urlObj.searchParams.set('fallenDate', requestedFallenDate);
      }
      if (!includeConfig) urlObj.searchParams.set('includeConfig', '0');
      if (!includeFallen) urlObj.searchParams.set('includeFallen', '0');

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 30000);
      let res: Response;
      try {
        res = await fetch(urlObj.toString(), {
          method: 'GET',
          cache: 'no-store',
          credentials: 'omit',
          redirect: 'follow',
          headers: { Accept: 'application/json' },
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timeoutId);
      }

      if (!res.ok) {
        return {
          success: false,
          records: [],
          total: 0,
          fallenCaneRecords: [],
          totalFallenCane: 0,
          message: `ไม่สามารถเชื่อมต่อ Google Sheets ได้ (HTTP ${res.status})`,
        };
      }

      const text = await res.text();
      let json: any;
      try {
        json = JSON.parse(text);
      } catch {
        return {
          success: false,
          records: [],
          total: 0,
          fallenCaneRecords: [],
          totalFallenCane: 0,
          message: 'การตอบกลับจาก Google Apps Script ไม่ใช่ JSON (กรุณาตรวจสอบการ Deploy เป็น Web App สิทธิ์ Anyone)',
        };
      }

      if (json.status !== 'success') {
        return {
          success: false,
          records: [],
          total: 0,
          fallenCaneRecords: [],
          totalFallenCane: 0,
          message: json.message || 'โครงสร้างข้อมูลจาก Google Sheets ไม่ถูกต้อง',
        };
      }

      const deletedIds = getDeletedRecordIds();
      const parsedRecords: StationRecord[] = Array.isArray(json.data)
        ? json.data
            .reduce((acc: StationRecord[], row: any, i: number) => {
              const dateSource = row['วันที่ ISO (YYYY-MM-DD)'] || row['วันที่ (พ.ศ.)'];
              const rowDate = formatSheetDate(dateSource).dateStr;
              if (requestedDate && rowDate !== requestedDate) return acc;
              if (requestedMonth && !rowDate.startsWith(requestedMonth)) return acc;
              const rec = parseSheetRowToRecord(row, i);
              if (!deletedIds.has(rec.id)) acc.push(rec);
              return acc;
            }, [])
            .reverse()
        : [];

      const deletedFallenIds = getDeletedFallenCaneIds();
      const parsedFallenCane: FallenCaneRecord[] = Array.isArray(json.fallenCaneData)
        ? json.fallenCaneData
            .map((row: any, i: number) => parseFallenCaneSheetRowToRecord(row, i))
            .filter((r: FallenCaneRecord) => {
              if (deletedFallenIds.has(r.id)) return false;
              if (!r.imageUrl || (!r.imageUrl.startsWith('http') && !r.imageUrl.startsWith('data:image'))) {
                return false;
              }
              if (requestedFallenDate && requestedFallenDate !== 'all') {
                return r.dateStr === requestedFallenDate;
              }
              return true;
            })
            .reverse()
        : [];

      let parsedStationConfig:
        | { stations: StationItem[]; groups: StationGroup[]; updatedAt?: number }
        | undefined = undefined;
      if (
        json.stationConfig &&
        Array.isArray(json.stationConfig.stations) &&
        json.stationConfig.stations.length > 0
      ) {
        const normalizedStations: StationItem[] = [...json.stationConfig.stations]
          .filter((s: any) => s && typeof s.name === 'string' && s.name.trim())
          .map((s: any, idx: number) => ({
            id: String(s.id || `ST-${idx + 1}`),
            name: String(s.name).trim(),
            groupId: s.groupId ? String(s.groupId) : null,
            order: typeof s.order === 'number' && !isNaN(s.order) ? s.order : idx,
          }))
          .sort((a, b) => a.order - b.order)
          .map((s, idx) => ({ ...s, order: idx }));

        const normalizedGroups: StationGroup[] = Array.isArray(json.stationConfig.groups)
          ? [...json.stationConfig.groups]
              .filter((g: any) => g && typeof g.name === 'string' && g.name.trim())
              .map((g: any, idx: number) => ({
                id: String(g.id || `GRP-${idx + 1}`),
                name: String(g.name).trim(),
                order: typeof g.order === 'number' && !isNaN(g.order) ? g.order : idx,
              }))
              .sort((a, b) => a.order - b.order)
              .map((g, idx) => ({ ...g, order: idx }))
          : [];

        if (normalizedStations.length > 0) {
          parsedStationConfig = {
            stations: normalizedStations,
            groups: normalizedGroups,
            updatedAt:
              typeof json.stationConfig.updatedAt === 'number'
                ? json.stationConfig.updatedAt
                : undefined,
          };
        }
      }

      const result: FetchSheetResult = {
        success: true,
        records: parsedRecords,
        total: parsedRecords.length,
        fallenCaneRecords: parsedFallenCane,
        totalFallenCane: parsedFallenCane.length,
        stationConfig: parsedStationConfig,
        message: 'ดึงข้อมูลสำเร็จ',
        sheetUrl:
          json.sheetUrl ||
          `https://docs.google.com/spreadsheets/d/${customSheetIdClean || TARGET_SPREADSHEET_ID}/edit`,
        driveFolderUrl: json.driveFolderUrl,
        spreadsheetId: json.spreadsheetId || customSheetIdClean || TARGET_SPREADSHEET_ID,
        scriptVersion: json.version ? String(json.version) : undefined,
        fromCache: false,
      };

      responseCache.set(cacheKey, { result, fetchedAt: Date.now() });
      return result;
    } catch (err: any) {
      const isAbort = err?.name === 'AbortError';
      return {
        success: false,
        records: [],
        total: 0,
        fallenCaneRecords: [],
        totalFallenCane: 0,
        message: isAbort
          ? 'หมดเวลาการเชื่อมต่อ Google Sheets (เกิน 30 วินาที) กรุณาลองรีเฟรชอีกครั้ง'
          : err?.message || 'ไม่สามารถติดต่อ Google Apps Script ได้ กรุณาตรวจสอบอินเทอร์เน็ตหรือ URL',
      };
    } finally {
      inFlightRequests.delete(cacheKey);
    }
  })();

  inFlightRequests.set(cacheKey, task);
  return task;
}

// =========================================================================
// POST Helper (readable CORS JSON — never silently reports success on error)
// =========================================================================
export interface PostSheetResponse {
  success: boolean;
  outdatedScript?: boolean;
  message?: string;
  data?: any;
}

async function postToAppsScript(
  webhookUrl: string | undefined,
  payload: Record<string, any>
): Promise<PostSheetResponse> {
  const targetUrl = getTargetUrl(webhookUrl);
  if (!targetUrl) {
    return { success: false, message: 'ยังไม่ได้ตั้งค่า Google Apps Script Web App URL' };
  }

  const normalizedPayload = {
    ...payload,
    spreadsheetId: extractSpreadsheetId(payload.spreadsheetId),
  };
  const body = JSON.stringify(normalizedPayload);

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 45000);

  try {
    const res = await fetch(targetUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body,
      credentials: 'omit',
      redirect: 'follow',
      signal: controller.signal,
    });

    const text = await res.text();

    if (!res.ok) {
      return {
        success: false,
        message: `Google Apps Script ปฏิเสธคำขอ (HTTP ${res.status}) กรุณาตรวจสอบสิทธิ์ Deploy เป็น "ทุกคน (Anyone)"`,
      };
    }

    let json: any;
    try {
      json = JSON.parse(text);
    } catch {
      const looksLikeLogin =
        text.includes('accounts.google.com') || text.includes('ServiceLogin');
      return {
        success: false,
        message: looksLikeLogin
          ? 'Google Apps Script ขอสิทธิ์ล็อกอิน กรุณาตั้งค่า Deploy > ผู้มีสิทธิ์เข้าถึงเป็น "ทุกคน (Anyone)"'
          : 'Google Apps Script ตอบกลับไม่ใช่ JSON กรุณาตรวจสอบ Web App URL (.../exec) หรือกดคืนค่า URL v2.0',
      };
    }

    if (json.status === 'success') {
      return { success: true, message: json.message, data: json };
    }

    const rawMsg = String(json.message || 'Apps Script แจ้งข้อผิดพลาด');
    if (
      rawMsg.includes('ไม่พบคำสั่งที่ต้องการ') &&
      (rawMsg.includes('batchSaveRecords') || rawMsg.includes('deleteByDate'))
    ) {
      return {
        success: false,
        outdatedScript: true,
        message:
          'Web App URL ที่ใช้อยู่ยังเป็นเวอร์ชันเก่า (ไม่รองรับบันทึก Batch / ลบรายวัน) กรุณากด "คืนค่า URL v2.0" แล้วลองบันทึกใหม่',
        data: json,
      };
    }

    return { success: false, message: rawMsg, data: json };
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      return {
        success: false,
        message:
          'หมดเวลารอการบันทึกไปยัง Google Sheets (เกิน 45 วินาที) กรุณากดรีเฟรชเพื่อตรวจดูว่าข้อมูลถูกบันทึกแล้วหรือไม่',
      };
    }
    const detail = err?.message ? ` (${err.message})` : '';
    return {
      success: false,
      message: `ไม่สามารถเชื่อมต่อเพื่อบันทึกข้อมูลลง Google Sheets ได้${detail} — กรุณาตรวจสอบอินเทอร์เน็ต/พร็อกซี หรือลองรีเฟรชหน้าเว็บแล้วบันทึกใหม่`,
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function addStationRecordToSheet(
  record: StationRecord,
  config: { webhookUrl?: string; spreadsheetId?: string }
): Promise<PostSheetResponse> {
  const res = await postToAppsScript(config.webhookUrl, {
    action: 'addRecord',
    spreadsheetId: config.spreadsheetId || TARGET_SPREADSHEET_ID,
    record,
  });
  if (res.success) invalidateSheetCache(record.dateStr);
  return res;
}

export async function updateStationRecordInSheet(
  record: StationRecord,
  config: { webhookUrl?: string; spreadsheetId?: string }
): Promise<PostSheetResponse> {
  const res = await postToAppsScript(config.webhookUrl, {
    action: 'updateRecord',
    spreadsheetId: config.spreadsheetId || TARGET_SPREADSHEET_ID,
    record,
  });
  if (res.success) invalidateSheetCache(record.dateStr);
  return res;
}

/**
 * Batch save / update multiple records (e.g., all 24 time slots or multiple stations) in ONE request!
 */
export async function batchSaveStationRecordsToSheet(
  records: StationRecord[],
  dateStr: string,
  config: { webhookUrl?: string; spreadsheetId?: string }
): Promise<PostSheetResponse> {
  if (records.length === 0) {
    return { success: true, message: 'ไม่มีรายการที่ต้องบันทึก', data: { savedCount: 0 } };
  }
  const res = await postToAppsScript(config.webhookUrl, {
    action: 'batchSaveRecords',
    spreadsheetId: config.spreadsheetId || TARGET_SPREADSHEET_ID,
    dateStr,
    thaiDateFormatted: toThaiDateFormatted(dateStr),
    records,
  });
  if (res.success) invalidateSheetCache(dateStr);
  return res;
}

export async function deleteStationRecordFromSheet(
  record: Pick<StationRecord, 'id' | 'dateStr' | 'scaleImageUrl' | 'craneImageUrl'>,
  config: { webhookUrl?: string; spreadsheetId?: string }
): Promise<PostSheetResponse> {
  const res = await postToAppsScript(config.webhookUrl, {
    action: 'deleteRecord',
    spreadsheetId: config.spreadsheetId || TARGET_SPREADSHEET_ID,
    id: record.id,
    record,
  });
  if (res.success) invalidateSheetCache(record.dateStr);
  return res;
}

/**
 * Delete ALL records of a specific date (daily reset) in ONE batch rewrite request!
 */
export async function deleteRecordsByDateFromSheet(
  dateStr: string,
  options: {
    webhookUrl?: string;
    spreadsheetId?: string;
    includeFallenCane?: boolean;
    trashDrivePhotos?: boolean;
  }
): Promise<PostSheetResponse> {
  const res = await postToAppsScript(options.webhookUrl, {
    action: 'deleteByDate',
    spreadsheetId: options.spreadsheetId || TARGET_SPREADSHEET_ID,
    dateStr,
    thaiDateFormatted: toThaiDateFormatted(dateStr),
    includeFallenCane: Boolean(options.includeFallenCane),
    trashDrivePhotos: options.trashDrivePhotos !== false,
  });
  if (res.success) invalidateSheetCache(dateStr);
  return res;
}

export async function addFallenCaneRecordToSheet(
  record: FallenCaneRecord,
  config: { webhookUrl?: string; spreadsheetId?: string }
): Promise<PostSheetResponse> {
  const res = await postToAppsScript(config.webhookUrl, {
    action: 'addFallenCaneRecord',
    spreadsheetId: config.spreadsheetId || TARGET_SPREADSHEET_ID,
    record,
  });
  if (res.success) invalidateSheetCache(record.dateStr);
  return res;
}

export async function deleteFallenCaneRecordFromSheet(
  record: Pick<FallenCaneRecord, 'id' | 'dateStr' | 'imageUrl' | 'driveUrl'>,
  config: { webhookUrl?: string; spreadsheetId?: string }
): Promise<PostSheetResponse> {
  const res = await postToAppsScript(config.webhookUrl, {
    action: 'deleteFallenCaneRecord',
    spreadsheetId: config.spreadsheetId || TARGET_SPREADSHEET_ID,
    id: record.id,
    record,
  });
  if (res.success) invalidateSheetCache(record.dateStr);
  return res;
}

export async function saveStationConfigToSheet(
  stationConfig: { stations: StationItem[]; groups: StationGroup[]; updatedAt: number },
  config: { webhookUrl?: string; spreadsheetId?: string }
): Promise<PostSheetResponse> {
  const res = await postToAppsScript(config.webhookUrl, {
    action: 'saveStationConfig',
    spreadsheetId: config.spreadsheetId || TARGET_SPREADSHEET_ID,
    config: stationConfig,
  });
  if (res.success) invalidateSheetCache();
  return res;
}

/**
 * Merges local unsynced records with authoritative cloud records for a target date
 */
export function mergeLocalAndCloudRecords(
  localRecords: StationRecord[],
  cloudRecords: StationRecord[]
): StationRecord[] {
  const deletedIds = getDeletedRecordIds();
  const cleanLocal = localRecords.filter((r) => !deletedIds.has(r.id));
  const cleanCloud = cloudRecords.filter((r) => !deletedIds.has(r.id));

  const localMap = new Map<string, StationRecord>();
  cleanLocal.forEach((r) => localMap.set(r.id, r));

  const enrichedCloud = cleanCloud.map((cloudRec) => {
    const localMatch = localMap.get(cloudRec.id);
    if (!localMatch) return cloudRec;
    return {
      ...cloudRec,
      scaleImageUrl: cloudRec.scaleImageUrl || localMatch.scaleImageUrl,
      craneImageUrl: cloudRec.craneImageUrl || localMatch.craneImageUrl,
      scaleImageName: cloudRec.scaleImageName || localMatch.scaleImageName,
      craneImageName: cloudRec.craneImageName || localMatch.craneImageName,
    };
  });

  const cloudIds = new Set(enrichedCloud.map((r) => r.id));
  const unsyncedLocal = cleanLocal.filter((r) => !r.syncedToGoogleSheet && !cloudIds.has(r.id));
  return [...unsyncedLocal, ...enrichedCloud].sort((a, b) => b.createdAt - a.createdAt);
}
