import { StationRecord, StatusType, FallenCaneRecord, StationItem, StationGroup } from '../types';
import { THAI_SHORT_MONTHS, THAI_MONTHS, toThaiDateFormatted } from '../constants/stations';
import {
  DEFAULT_SCRIPT_WEBHOOK_URL,
  TARGET_SPREADSHEET_ID,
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
 * Extracts direct embeddable CDN URL for Google Drive files
 * Uses lh3.googleusercontent.com which works in iFrames and cross-origin without 302 redirects or CORS/cookie blocks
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
 * Formats date from Google Sheet row (supports ISO strings, YYYY-MM-DD, DD/MM/YYYY, and Thai formats e.g. "30 พ.ย. 2569")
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

  // 1. ISO string like 2026-11-30T17:00:00.000Z or 2569-11-30T...
  if (rawStr.includes('T') && rawStr.includes('Z')) {
    const utc = new Date(rawStr).getTime();
    if (!isNaN(utc)) {
      // Add 7 hours for Thailand Time
      const thaiTime = new Date(utc + 7 * 3600 * 1000);
      const rawYear = thaiTime.getUTCFullYear();
      const m = thaiTime.getUTCMonth();
      const d = thaiTime.getUTCDate();
      const ceYear = rawYear > 2400 ? rawYear - 543 : rawYear;
      const beYear = rawYear > 2400 ? rawYear : rawYear + 543;
      const dateStr = `${ceYear}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const thaiFormatted = `${d} ${THAI_SHORT_MONTHS[m]} ${beYear}`;
      return { thaiFormatted, dateStr, buddhistYear: beYear };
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

  // 4. Thai formatted string e.g. "30 พ.ย. 2569" or "30 พฤศจิกายน 2569"
  const thaiParts = rawStr.replace(/^วันที่\s*/, '').replace(/พ\.ศ\.\s*/g, '').trim().split(/\s+/);
  if (thaiParts.length >= 3) {
    const d = parseInt(thaiParts[0], 10);
    const mText = thaiParts[1];
    const yNum = parseInt(thaiParts[2], 10);
    let mIdx = THAI_SHORT_MONTHS.indexOf(mText);
    if (mIdx < 0) {
      mIdx = THAI_MONTHS.indexOf(mText);
    }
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
  const id = row['รหัสบันทึก (ID)'] || `REC-SHEET-${index}`;
  const stationName = row['ชื่อสถานีขนถ่าย'] || 'ไม่ระบุสถานี';
  const timeSlot = row['ช่วงเวลา'] || '08:00 - 10:00 น.';
  
  // Statuses
  const rawStatus = row['สถานการณ์ / สถานะ'] || '';
  const statuses: StatusType[] = rawStatus
    ? (rawStatus.split(',').map((s: string) => s.trim()).filter(Boolean) as StatusType[])
    : ['ปกติ'];

  const note = (!row['หมายเหตุ'] || row['หมายเหตุ'] === '-') ? '' : String(row['หมายเหตุ']);
  const recordedBy = row['ผู้บันทึก'] || 'ผู้บันทึก';

  // Images
  const scaleDriveUrl = (!row['ลิงก์รูปตาชั่ง (Google Drive)'] || row['ลิงก์รูปตาชั่ง (Google Drive)'] === '-')
    ? ''
    : String(row['ลิงก์รูปตาชั่ง (Google Drive)']);
  const craneDriveUrl = (!row['ลิงก์รูปเครน (Google Drive)'] || row['ลิงก์รูปเครน (Google Drive)'] === '-')
    ? ''
    : String(row['ลิงก์รูปเครน (Google Drive)']);

  const { thaiFormatted, dateStr, buddhistYear } = formatSheetDate(row['วันที่ (พ.ศ.)']);

  let createdAt = Date.now();
  if (row['เวลาที่บันทึกลงระบบ']) {
    const parsed = Date.parse(row['เวลาที่บันทึกลงระบบ']);
    if (!isNaN(parsed)) {
      createdAt = parsed;
    }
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
    scaleImageUrl: scaleDriveUrl,
    craneImageUrl: craneDriveUrl,
    scaleImageName: scaleDriveUrl ? `ตาชั่ง_${stationName}` : undefined,
    craneImageName: craneDriveUrl ? `เครน_${stationName}` : undefined,
    scaleDriveId: scaleDriveUrl,
    craneDriveId: craneDriveUrl,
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
  const id = row['รหัสบันทึก (ID)'] || `FALLEN-SHEET-${index}`;
  const stationName = row['ชื่อสถานีขนถ่าย'] || 'ไม่ระบุสถานี';
  const { thaiFormatted, dateStr, buddhistYear } = formatSheetDate(row['วันที่ (พ.ศ.)']);
  const note = (!row['หมายเหตุ'] || row['หมายเหตุ'] === '-')
    ? (row['บริเวณหรือจุดที่พบอ้อยตกหล่น'] ? String(row['บริเวณหรือจุดที่พบอ้อยตกหล่น']) : '')
    : String(row['หมายเหตุ']);
  const recordedBy = row['ผู้บันทึก'] || 'ผู้บันทึก';
  const imageUrl = (!row['ลิงก์รูปอ้อยตกหล่น (Google Drive)'] || row['ลิงก์รูปอ้อยตกหล่น (Google Drive)'] === '-')
    ? ''
    : String(row['ลิงก์รูปอ้อยตกหล่น (Google Drive)']);

  let createdAt = Date.now();
  if (row['เวลาที่บันทึกลงระบบ']) {
    const parsed = Date.parse(row['เวลาที่บันทึกลงระบบ']);
    if (!isNaN(parsed)) {
      createdAt = parsed;
    }
  }

  return {
    id,
    stationName,
    dateStr,
    thaiDateFormatted: thaiFormatted,
    buddhistYear,
    imageUrl,
    imageName: imageUrl ? `อ้อยตกหล่น_${stationName}` : undefined,
    driveUrl: imageUrl,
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
}

export interface FetchSheetOptions {
  dateStr?: string; // Specific ISO date 'YYYY-MM-DD' to fetch, or 'all' for full history
}

/**
 * Fetches records from Google Apps Script Web App (optionally filtered to a single date)
 */
export async function fetchRecordsFromGoogleSheet(
  webhookUrl?: string,
  options?: FetchSheetOptions
): Promise<FetchSheetResult> {
  const targetUrl = (webhookUrl && webhookUrl.trim()) ? webhookUrl.trim() : DEFAULT_SCRIPT_WEBHOOK_URL;
  if (!targetUrl) {
    return {
      success: false,
      records: [],
      total: 0,
      fallenCaneRecords: [],
      totalFallenCane: 0,
      message: 'ไม่มี Webhook URL',
    };
  }

  const requestedDate =
    options?.dateStr && options.dateStr !== 'all' ? options.dateStr.trim() : null;

  try {
    let cacheBustedUrl: string;
    try {
      const urlObj = new URL(targetUrl);
      urlObj.searchParams.set('_ts', String(Date.now()));
      if (requestedDate) {
        urlObj.searchParams.set('date', requestedDate);
        urlObj.searchParams.set('thaiDate', toThaiDateFormatted(requestedDate));
      } else if (options?.dateStr === 'all') {
        urlObj.searchParams.set('date', 'all');
      }
      cacheBustedUrl = urlObj.toString();
    } catch {
      const separator = targetUrl.includes('?') ? '&' : '?';
      const dateQuery = requestedDate
        ? `&date=${encodeURIComponent(requestedDate)}&thaiDate=${encodeURIComponent(
            toThaiDateFormatted(requestedDate)
          )}`
        : options?.dateStr === 'all'
        ? '&date=all'
        : '';
      cacheBustedUrl = `${targetUrl}${separator}_ts=${Date.now()}${dateQuery}`;
    }

    const res = await fetch(cacheBustedUrl, {
      method: 'GET',
      cache: 'no-store',
      headers: {
        Accept: 'application/json',
      },
    });

    if (!res.ok) {
      return {
        success: false,
        records: [],
        total: 0,
        fallenCaneRecords: [],
        totalFallenCane: 0,
        message: `HTTP Error: ${res.status}`,
      };
    }

    const json = await res.json();
    if (json.status === 'success') {
      const deletedIds = getDeletedRecordIds();
      const parsedRecords: StationRecord[] = Array.isArray(json.data)
        ? json.data
            .reduce((acc: StationRecord[], row: any, i: number) => {
              if (requestedDate) {
                if (!row['วันที่ (พ.ศ.)']) return acc;
                const rowDate = formatSheetDate(row['วันที่ (พ.ศ.)']).dateStr;
                if (rowDate !== requestedDate) return acc;
              }
              const rec = parseSheetRowToRecord(row, i);
              if (!deletedIds.has(rec.id)) {
                acc.push(rec);
              }
              return acc;
            }, [])
            .reverse()
        : [];

      const deletedFallenIds = getDeletedFallenCaneIds();
      const parsedFallenCane: FallenCaneRecord[] = Array.isArray(json.fallenCaneData)
        ? json.fallenCaneData
            .map((row: any, i: number) => parseFallenCaneSheetRowToRecord(row, i))
            .filter(
              (r: FallenCaneRecord) =>
                !deletedFallenIds.has(r.id) &&
                Boolean(extractGoogleDriveFileId(r.driveUrl || r.imageUrl))
            )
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

      return {
        success: true,
        records: parsedRecords,
        total: parsedRecords.length,
        fallenCaneRecords: parsedFallenCane,
        totalFallenCane: parsedFallenCane.length,
        stationConfig: parsedStationConfig,
        message: 'ดึงข้อมูลสำเร็จ',
        sheetUrl: json.sheetUrl || `https://docs.google.com/spreadsheets/d/${TARGET_SPREADSHEET_ID}/edit`,
        driveFolderUrl: json.driveFolderUrl,
        spreadsheetId: json.spreadsheetId || TARGET_SPREADSHEET_ID,
      };
    } else {
      return {
        success: false,
        records: [],
        total: 0,
        fallenCaneRecords: [],
        totalFallenCane: 0,
        message: json.message || 'โครงสร้างข้อมูลไม่ถูกต้อง',
      };
    }
  } catch (err: any) {
    return {
      success: false,
      records: [],
      total: 0,
      fallenCaneRecords: [],
      totalFallenCane: 0,
      message: err.message || 'ไม่สามารถติดต่อ Google Apps Script ได้',
    };
  }
}

/**
 * Merges local records and cloud records seamlessly
 * Preserves local images if cloud has not yet populated them
 */
export function mergeLocalAndCloudRecords(
  localRecords: StationRecord[],
  cloudRecords: StationRecord[]
): StationRecord[] {
  const deletedIds = getDeletedRecordIds();
  const cleanLocal = localRecords.filter((r) => !deletedIds.has(r.id));
  const cleanCloud = cloudRecords.filter((r) => !deletedIds.has(r.id));

  if (cleanCloud.length === 0) return cleanLocal;

  const localMap = new Map<string, StationRecord>();
  cleanLocal.forEach((r) => localMap.set(r.id, r));

  const cloudMap = new Map<string, StationRecord>();
  // Enrich cloud records with local image data if cloud hasn't populated them yet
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

  enrichedCloud.forEach((r) => cloudMap.set(r.id, r));

  // Find any local records that have not been synced yet
  const unsyncedLocal = cleanLocal.filter((r) => !r.syncedToGoogleSheet && !cloudMap.has(r.id));

  // Combine unsynced local records at top, then enriched cloud records
  return [...unsyncedLocal, ...enrichedCloud];
}

/**
 * Merges cloud records for a specific date (or 'all') without discarding records cached for other dates
 */
export function mergeRecordsForDate(
  existingRecords: StationRecord[],
  cloudRecords: StationRecord[],
  targetDateStr?: string
): StationRecord[] {
  const deletedIds = getDeletedRecordIds();
  if (!targetDateStr || targetDateStr === 'all') {
    if (cloudRecords.length === 0) {
      return existingRecords.filter((r) => !deletedIds.has(r.id) && !r.syncedToGoogleSheet);
    }
    return mergeLocalAndCloudRecords(existingRecords, cloudRecords);
  }

  const otherDates = existingRecords.filter(
    (r) => r.dateStr !== targetDateStr && !deletedIds.has(r.id)
  );
  const localSameDate = existingRecords.filter(
    (r) => r.dateStr === targetDateStr && !deletedIds.has(r.id)
  );

  let mergedSameDate: StationRecord[];
  if (cloudRecords.length === 0) {
    // Keep only unsynced local records for this date (any previously synced ones missing on cloud were deleted)
    mergedSameDate = localSameDate.filter((r) => !r.syncedToGoogleSheet);
  } else {
    mergedSameDate = mergeLocalAndCloudRecords(localSameDate, cloudRecords);
  }

  return [...mergedSameDate, ...otherDates];
}

/**
 * Reconciles local and cloud fallen cane records.
 * Cloud (Google Sheet + Google Drive) is strictly authoritative:
 * any previously synced record missing from cloud was deleted and is removed.
 */
export function mergeLocalAndCloudFallenCaneRecords(
  _localRecords: FallenCaneRecord[],
  cloudRecords: FallenCaneRecord[]
): FallenCaneRecord[] {
  const deletedFallenIds = getDeletedFallenCaneIds();
  return cloudRecords.filter(
    (r) =>
      !deletedFallenIds.has(r.id) &&
      Boolean(extractGoogleDriveFileId(r.driveUrl || r.imageUrl))
  );
}
