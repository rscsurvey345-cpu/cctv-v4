import { User } from 'firebase/auth';
import {
  DEFAULT_SCRIPT_WEBHOOK_URL,
  TARGET_SPREADSHEET_ID,
  loadRecords,
  loadFallenCaneRecords,
  loadStationItems,
  loadStationGroups,
} from './storage';
import { fetchRecordsFromGoogleSheet } from './syncSheet';
import {
  batchUpsertRecordsToFirestore,
  saveStationConfigInFirestore,
  saveMigrationMeta,
  getMigrationMeta,
} from './firestoreDb';
import { StationRecord, FallenCaneRecord } from '../types';

export interface MigrationResult {
  success: boolean;
  recordsMigrated: number;
  fallenCaneMigrated: number;
  stationConfigMigrated: boolean;
  message: string;
}

/**
 * Fetches all existing records, fallen cane reports, and station/group configuration
 * from Google Sheet (Apps Script Web App) + any local unsynced items,
 * and migrates them cleanly into Google Firebase Firestore.
 */
export async function migrateAllFromGoogleSheetToFirebase(
  user: User,
  options?: { webhookUrl?: string; authorizedEmails?: string[]; force?: boolean }
): Promise<MigrationResult> {
  if (!options?.force) {
    const existingMeta = await getMigrationMeta();
    if (existingMeta && existingMeta.migratedAt > 0) {
      return {
        success: true,
        recordsMigrated: existingMeta.recordsMigrated,
        fallenCaneMigrated: existingMeta.fallenCaneMigrated,
        stationConfigMigrated: existingMeta.stationConfigMigrated,
        message: 'ฐานข้อมูลถูกย้ายมายัง Firebase เรียบร้อยแล้ว',
      };
    }
  }

  const webhook = (options?.webhookUrl && options.webhookUrl.trim()) || DEFAULT_SCRIPT_WEBHOOK_URL;
  const sheetRes = await fetchRecordsFromGoogleSheet(webhook, { dateStr: 'all' });

  if (!sheetRes.success) {
    return {
      success: false,
      recordsMigrated: 0,
      fallenCaneMigrated: 0,
      stationConfigMigrated: false,
      message: sheetRes.message || 'ไม่สามารถดึงข้อมูลจาก Google Sheet ได้',
    };
  }

  // Merge Google Sheet rows with any unsynced localStorage records
  const localRecords = loadRecords();
  const recordMap = new Map<string, StationRecord>();
  for (const r of sheetRes.records) {
    recordMap.set(r.id, r);
  }
  for (const r of localRecords) {
    if (!recordMap.has(r.id)) {
      recordMap.set(r.id, r);
    }
  }

  const localFallen = loadFallenCaneRecords();
  const fallenMap = new Map<string, FallenCaneRecord>();
  for (const r of sheetRes.fallenCaneRecords) {
    fallenMap.set(r.id, r);
  }
  for (const r of localFallen) {
    if (!fallenMap.has(r.id)) {
      fallenMap.set(r.id, r);
    }
  }

  const allRecords = Array.from(recordMap.values());
  const allFallen = Array.from(fallenMap.values());
  const authEmails = options?.authorizedEmails || [];

  const { recordsCount, fallenCount } = await batchUpsertRecordsToFirestore(
    allRecords,
    allFallen,
    user,
    authEmails
  );

  let stationConfigMigrated = false;
  const cloudCfg = sheetRes.stationConfig;
  if (cloudCfg && Array.isArray(cloudCfg.stations) && cloudCfg.stations.length > 0) {
    await saveStationConfigInFirestore(
      {
        stations: cloudCfg.stations,
        groups: cloudCfg.groups || [],
        updatedAt: cloudCfg.updatedAt || Date.now(),
        authorizedEmails: authEmails,
      },
      user
    );
    stationConfigMigrated = true;
  } else {
    const localStations = loadStationItems();
    const localGroups = loadStationGroups();
    if (localStations.length > 0) {
      await saveStationConfigInFirestore(
        {
          stations: localStations,
          groups: localGroups,
          updatedAt: Date.now(),
          authorizedEmails: authEmails,
        },
        user
      );
      stationConfigMigrated = true;
    }
  }

  await saveMigrationMeta(
    {
      recordsMigrated: recordsCount,
      fallenCaneMigrated: fallenCount,
      stationConfigMigrated,
      sourceSpreadsheetId: TARGET_SPREADSHEET_ID,
    },
    user
  );

  return {
    success: true,
    recordsMigrated: recordsCount,
    fallenCaneMigrated: fallenCount,
    stationConfigMigrated,
    message: `ย้ายข้อมูลเข้า Firebase สำเร็จ (รายงานสถานการณ์ ${recordsCount} รายการ, อ้อยตกหล่น ${fallenCount} รายการ)`,
  };
}
