import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  StationRecord,
  FallenCaneRecord,
  ViewTab,
  GoogleSyncConfig,
  StationItem,
  StationGroup,
} from './types';
import {
  loadRecords,
  saveRecords,
  clearRecordsForDateFromStorage,
  clearFallenForDateFromStorage,
  addDeletedRecordId,
  addDeletedFallenCaneId,
  loadFallenCaneRecords,
  saveFallenCaneRecords,
  loadSyncConfig,
  saveSyncConfig,
  loadStationItems,
  saveStationItems,
  loadStationGroups,
  saveStationGroups,
  saveStationConfigUpdatedAt,
  resetStationsToDefault,
  resetSyncConfigToPermanentDefault,
  DEFAULT_SCRIPT_WEBHOOK_URL,
  TARGET_SPREADSHEET_ID,
} from './lib/storage';
import {
  getCurrentThaiDate,
  toFullThaiDate,
  toThaiDateFormatted,
  normalizeTimeSlot,
} from './constants/stations';
import {
  fetchRecordsFromGoogleSheet,
  invalidateSheetCache,
  addStationRecordToSheet,
  updateStationRecordInSheet,
  batchSaveStationRecordsToSheet,
  deleteStationRecordFromSheet,
  deleteRecordsByDateFromSheet,
  addFallenCaneRecordToSheet,
  deleteFallenCaneRecordFromSheet,
  saveStationConfigToSheet,
  mergeLocalAndCloudRecords,
} from './lib/syncSheet';
import { exportDailyReportToExcel } from './lib/excelExport';
import { Header } from './components/Header';
import { RecordForm } from './components/RecordForm';
import { DailyBatchForm } from './components/DailyBatchForm';
import { FallenCaneForm } from './components/FallenCaneForm';
import { RecordTable } from './components/RecordTable';
import { Dashboard } from './components/Dashboard';
import { StationSettings } from './components/StationSettings';
import { AppsScriptView } from './components/AppsScriptView';
import { ConfirmModal } from './components/ConfirmModal';
import {
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  RefreshCw,
  Camera,
  Table2,
  FileSpreadsheet,
  X,
} from 'lucide-react';

interface StationRecordScope {
  dateStr?: string;
  monthPrefix?: string;
  loadAll?: boolean;
}

interface FallenCaneScope {
  dateStr?: string;
  loadAll?: boolean;
}

function getStationScopeKey(scope: StationRecordScope): string {
  if (scope.loadAll) return 'all';
  if (scope.monthPrefix) return `m:${scope.monthPrefix}`;
  return `d:${scope.dateStr || ''}`;
}

function getFallenScopeKey(scope: FallenCaneScope): string {
  if (scope.loadAll) return 'all';
  return `d:${scope.dateStr || ''}`;
}

function formatNowTime(): string {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')} น.`;
}

export default function App() {
  const todayStr = getCurrentThaiDate().dateStr;

  const [currentTab, setCurrentTab] = useState<ViewTab>('record');
  const [recordMode, setRecordMode] = useState<'batch' | 'single'>('batch');
  const [activeDate, setActiveDate] = useState<string>(todayStr);
  const [resetVersion, setResetVersion] = useState<number>(0);

  const [records, setRecords] = useState<StationRecord[]>(() => loadRecords());
  const [fallenCaneRecords, setFallenCaneRecords] = useState<FallenCaneRecord[]>(() =>
    loadFallenCaneRecords()
  );
  const [stations, setStations] = useState<StationItem[]>(() => loadStationItems());
  const [stationGroups, setStationGroups] = useState<StationGroup[]>(() => loadStationGroups());
  const [syncConfig, setSyncConfig] = useState<GoogleSyncConfig>(() => loadSyncConfig());

  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [isLoadingRecords, setIsLoadingRecords] = useState<boolean>(false);
  const [isLoadingFallen, setIsLoadingFallen] = useState<boolean>(false);
  const [hasLoadedAllRecords, setHasLoadedAllRecords] = useState<boolean>(false);

  const [dashboardScope, setDashboardScope] = useState<StationRecordScope>(() => ({
    dateStr: todayStr,
  }));
  const [fallenFormScope, setFallenFormScope] = useState<FallenCaneScope>(() => ({
    dateStr: todayStr,
  }));
  const [dashboardFallenScope, setDashboardFallenScope] = useState<FallenCaneScope>(() => ({
    dateStr: todayStr,
  }));

  const [lastRefreshed, setLastRefreshed] = useState<string>('');
  const [syncError, setSyncError] = useState<string | null>(null);
  const [notification, setNotification] = useState<{
    type: 'success' | 'info' | 'error';
    message: string;
  } | null>(null);

  // Confirm Modal state for daily delete
  const [deleteDateModal, setDeleteDateModal] = useState<{
    dateStr: string;
    includeFallenCane: boolean;
  } | null>(null);
  const [isDeletingDate, setIsDeletingDate] = useState<boolean>(false);

  const hasBootFetchedRef = useRef<boolean>(false);
  const stationSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const notifyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const sheetCfg = {
    webhookUrl: syncConfig.scriptWebhookUrl,
    spreadsheetId: syncConfig.spreadsheetId || TARGET_SPREADSHEET_ID,
  };

  const showNotification = useCallback(
    (message: string, type: 'success' | 'info' | 'error' = 'success') => {
      setNotification({ type, message });
      if (notifyTimerRef.current) clearTimeout(notifyTimerRef.current);
      notifyTimerRef.current = setTimeout(() => setNotification(null), 5000);
    },
    []
  );

  useEffect(() => {
    return () => {
      if (stationSyncTimerRef.current) clearTimeout(stationSyncTimerRef.current);
      if (notifyTimerRef.current) clearTimeout(notifyTimerRef.current);
    };
  }, []);

  const applyStationConfigFromCloud = useCallback(
    (cfg?: { stations: StationItem[]; groups: StationGroup[]; updatedAt?: number }) => {
      if (!cfg) return;
      if (Array.isArray(cfg.stations) && cfg.stations.length > 0) {
        const normStations = [...cfg.stations]
          .sort((a, b) => a.order - b.order)
          .map((s, idx) => ({ ...s, order: idx }));
        setStations(normStations);
        saveStationItems(normStations);
      }
      if (Array.isArray(cfg.groups)) {
        const normGroups = [...cfg.groups]
          .sort((a, b) => a.order - b.order)
          .map((g, idx) => ({ ...g, order: idx }));
        setStationGroups(normGroups);
        saveStationGroups(normGroups);
      }
      if (cfg.updatedAt && cfg.updatedAt > 0) {
        saveStationConfigUpdatedAt(cfg.updatedAt);
      }
    },
    []
  );

  /**
   * Single Batch Read from Google Sheets (NO auto-polling!).
   * Only called on initial page open, explicit date/scope change (hits 5-min memory cache), or explicit Refresh click.
   */
  const loadDateFromSheet = useCallback(
    async (
      scope: StationRecordScope,
      options?: {
        includeConfig?: boolean;
        includeFallen?: boolean;
        fallenDateStr?: string;
        forceRefresh?: boolean;
      }
    ) => {
      setIsLoadingRecords(true);
      if (options?.includeFallen) setIsLoadingFallen(true);
      try {
        const res = await fetchRecordsFromGoogleSheet(syncConfig.scriptWebhookUrl, {
          dateStr: scope.loadAll ? 'all' : scope.dateStr,
          monthPrefix: scope.monthPrefix,
          fallenDateStr: options?.fallenDateStr || scope.dateStr || 'all',
          spreadsheetId: syncConfig.spreadsheetId || TARGET_SPREADSHEET_ID,
          includeConfig: options?.includeConfig ?? false,
          includeFallen: options?.includeFallen ?? false,
          forceRefresh: options?.forceRefresh ?? false,
        });

        if (!res.success) {
          setSyncError(res.message || 'ไม่สามารถดึงข้อมูลจาก Google Sheets ได้');
          return res;
        }

        setSyncError(null);

        if (options?.includeConfig && res.stationConfig) {
          applyStationConfigFromCloud(res.stationConfig);
        }

        setRecords((prev) => {
          let next: StationRecord[];
          if (scope.loadAll) {
            next = mergeLocalAndCloudRecords(prev, res.records);
            setHasLoadedAllRecords(true);
          } else if (scope.monthPrefix) {
            const other = prev.filter((r) => !r.dateStr.startsWith(scope.monthPrefix!));
            const localMonth = prev.filter((r) => r.dateStr.startsWith(scope.monthPrefix!));
            const merged = mergeLocalAndCloudRecords(localMonth, res.records);
            next = [...merged, ...other].sort((a, b) => b.createdAt - a.createdAt);
          } else if (scope.dateStr) {
            const other = prev.filter((r) => r.dateStr !== scope.dateStr);
            const localDay = prev.filter((r) => r.dateStr === scope.dateStr);
            const merged = mergeLocalAndCloudRecords(localDay, res.records);
            next = [...merged, ...other].sort((a, b) => b.createdAt - a.createdAt);
          } else {
            next = res.records;
          }
          saveRecords(next);
          return next;
        });

        if (options?.includeFallen) {
          const fTarget = options.fallenDateStr || scope.dateStr || 'all';
          setFallenCaneRecords((prev) => {
            if (fTarget === 'all') {
              saveFallenCaneRecords(res.fallenCaneRecords);
              return res.fallenCaneRecords;
            }
            const other = prev.filter((f) => f.dateStr !== fTarget);
            const next = [...res.fallenCaneRecords, ...other].sort(
              (a, b) => b.createdAt - a.createdAt
            );
            saveFallenCaneRecords(next);
            return next;
          });
        }

        if (!res.fromCache) {
          setLastRefreshed(formatNowTime());
        }
        return res;
      } finally {
        setIsLoadingRecords(false);
        if (options?.includeFallen) setIsLoadingFallen(false);
      }
    },
    [syncConfig.scriptWebhookUrl, syncConfig.spreadsheetId, applyStationConfigFromCloud]
  );

  // 1. Initial boot: 1 single batch read for today's date + station config + today's fallen cane
  useEffect(() => {
    if (hasBootFetchedRef.current) return;
    hasBootFetchedRef.current = true;
    loadDateFromSheet(
      { dateStr: todayStr },
      { includeConfig: true, includeFallen: true, fallenDateStr: todayStr, forceRefresh: false }
    );
  }, [todayStr, loadDateFromSheet]);

  // 2. When activeDate changes while on record or table tab (cached for 5 mins per date)
  const prevActiveDateRef = useRef<string>(todayStr);
  useEffect(() => {
    if (prevActiveDateRef.current === activeDate) return;
    prevActiveDateRef.current = activeDate;
    loadDateFromSheet(
      { dateStr: activeDate },
      { includeConfig: false, includeFallen: true, fallenDateStr: activeDate, forceRefresh: false }
    );
  }, [activeDate, loadDateFromSheet]);

  // 3. When viewing Dashboard and scope changes
  useEffect(() => {
    if (currentTab !== 'dashboard') return;
    if (dashboardScope.loadAll && !hasLoadedAllRecords) return;
    loadDateFromSheet(dashboardScope, {
      includeConfig: false,
      includeFallen: true,
      fallenDateStr: dashboardFallenScope.loadAll ? 'all' : dashboardFallenScope.dateStr,
      forceRefresh: false,
    });
  }, [currentTab, dashboardScope, dashboardFallenScope, hasLoadedAllRecords, loadDateFromSheet]);

  // 4. When viewing Fallen Cane tab and filter date changes
  useEffect(() => {
    if (currentTab !== 'fallen-cane') return;
    const fDate = fallenFormScope.loadAll ? 'all' : fallenFormScope.dateStr || activeDate;
    setIsLoadingFallen(true);
    fetchRecordsFromGoogleSheet(syncConfig.scriptWebhookUrl, {
      dateStr: activeDate,
      fallenDateStr: fDate,
      spreadsheetId: syncConfig.spreadsheetId || TARGET_SPREADSHEET_ID,
      includeConfig: false,
      includeFallen: true,
      forceRefresh: false,
    })
      .then((res) => {
        if (res.success) {
          setSyncError(null);
          setFallenCaneRecords((prev) => {
            if (fDate === 'all') {
              saveFallenCaneRecords(res.fallenCaneRecords);
              return res.fallenCaneRecords;
            }
            const other = prev.filter((f) => f.dateStr !== fDate);
            const next = [...res.fallenCaneRecords, ...other].sort(
              (a, b) => b.createdAt - a.createdAt
            );
            saveFallenCaneRecords(next);
            return next;
          });
        } else if (res.message) {
          setSyncError(res.message);
        }
      })
      .finally(() => setIsLoadingFallen(false));
  }, [
    currentTab,
    fallenFormScope,
    activeDate,
    syncConfig.scriptWebhookUrl,
    syncConfig.spreadsheetId,
  ]);

  // Scope handlers
  const handleSelectActiveDate = useCallback((nextDate: string) => {
    if (!nextDate) return;
    setActiveDate(nextDate);
  }, []);

  const handleDashboardRequestScope = useCallback((scope: StationRecordScope) => {
    setDashboardScope((prev) =>
      getStationScopeKey(prev) === getStationScopeKey(scope) ? prev : scope
    );
  }, []);

  const handleDashboardLoadAll = useCallback(async () => {
    setDashboardScope({ loadAll: true });
    const res = await loadDateFromSheet(
      { loadAll: true },
      { includeConfig: false, includeFallen: true, fallenDateStr: 'all', forceRefresh: true }
    );
    if (res.success) {
      setHasLoadedAllRecords(true);
      showNotification(`โหลดประวัติทั้งหมด ${res.records.length} รายการเรียบร้อยแล้ว`, 'success');
    } else {
      showNotification(res.message || 'ไม่สามารถโหลดข้อมูลทั้งหมดได้', 'error');
    }
  }, [loadDateFromSheet, showNotification]);

  const handleFallenFormRequestScope = useCallback((scope: FallenCaneScope) => {
    setFallenFormScope((prev) =>
      getFallenScopeKey(prev) === getFallenScopeKey(scope) ? prev : scope
    );
  }, []);

  const handleDashboardFallenRequestScope = useCallback((scope: FallenCaneScope) => {
    setDashboardFallenScope((prev) =>
      getFallenScopeKey(prev) === getFallenScopeKey(scope) ? prev : scope
    );
  }, []);

  const handleEnsureDateLoaded = useCallback(
    (dateStr: string) => {
      if (!dateStr) return;
      loadDateFromSheet(
        { dateStr },
        { includeConfig: false, includeFallen: false, forceRefresh: false }
      );
    },
    [loadDateFromSheet]
  );

  // Manual Refresh ONLY (force-bypasses 5-min cache)
  const handleManualRefresh = async (showToast = true) => {
    setIsRefreshing(true);
    try {
      let res;
      if (currentTab === 'dashboard') {
        res = await loadDateFromSheet(dashboardScope, {
          includeConfig: true,
          includeFallen: true,
          fallenDateStr: dashboardFallenScope.loadAll ? 'all' : dashboardFallenScope.dateStr,
          forceRefresh: true,
        });
      } else if (currentTab === 'fallen-cane') {
        res = await loadDateFromSheet(
          { dateStr: activeDate },
          {
            includeConfig: false,
            includeFallen: true,
            fallenDateStr: fallenFormScope.loadAll ? 'all' : fallenFormScope.dateStr || activeDate,
            forceRefresh: true,
          }
        );
      } else {
        res = await loadDateFromSheet(
          { dateStr: activeDate },
          {
            includeConfig: true,
            includeFallen: true,
            fallenDateStr: activeDate,
            forceRefresh: true,
          }
        );
      }

      if (showToast) {
        if (res.success) {
          showNotification(
            `รีเฟรชข้อมูลวันที่ ${toThaiDateFormatted(activeDate)} จาก Google Sheets เรียบร้อยแล้ว`,
            'success'
          );
        } else {
          showNotification(res.message || 'ไม่สามารถดึงข้อมูลจาก Google Sheets ได้', 'error');
        }
      }
    } finally {
      setIsRefreshing(false);
    }
  };

  const handlePullStationConfig = async () => {
    setIsRefreshing(true);
    try {
      const res = await fetchRecordsFromGoogleSheet(syncConfig.scriptWebhookUrl, {
        dateStr: activeDate,
        spreadsheetId: syncConfig.spreadsheetId || TARGET_SPREADSHEET_ID,
        includeConfig: true,
        includeFallen: false,
        forceRefresh: true,
      });
      if (res.success) {
        setSyncError(null);
        if (res.stationConfig) {
          applyStationConfigFromCloud(res.stationConfig);
        }
        setLastRefreshed(formatNowTime());
        showNotification('ดึงรายการสถานีและกลุ่มล่าสุดจาก Google Sheets เรียบร้อยแล้ว', 'success');
      } else {
        showNotification(res.message || 'ไม่สามารถดึงรายชื่อสถานีได้', 'error');
      }
    } finally {
      setIsRefreshing(false);
    }
  };

  // --- Excel (.xlsx) Export ---
  const handleExportExcel = useCallback(
    (targetDateStr?: string) => {
      const dateToExport = targetDateStr || activeDate;
      const { fileName, recordCount } = exportDailyReportToExcel({
        dateStr: dateToExport,
        records,
        stations,
        stationGroups,
        fallenCaneRecords,
      });
      showNotification(
        `ดาวน์โหลดไฟล์ ${fileName} เรียบร้อยแล้ว (${recordCount} รายการ ครบ 24 ช่วงเวลา)`,
        'success'
      );
    },
    [activeDate, records, stations, stationGroups, fallenCaneRecords, showNotification]
  );

  // --- CRUD Handlers (Google Sheets via Apps Script) ---
  const handleSaveRecord = async (
    newRecordData: Omit<StationRecord, 'id' | 'createdAt' | 'updatedAt'>
  ) => {
    setIsSyncing(true);
    try {
      const id = `REC-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
      const fullRecord: StationRecord = {
        ...newRecordData,
        id,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        syncedToGoogleSheet: false,
      };

      const res = await addStationRecordToSheet(fullRecord, sheetCfg);
      if (!res.success) {
        const msg = res.message || 'ไม่สามารถบันทึกข้อมูลลง Google Sheets ได้';
        setSyncError(msg);
        showNotification(msg, 'error');
        throw new Error(msg);
      }

      const resolvedScaleUrl =
        res.data?.scaleDriveUrl || res.data?.scaleUrl || fullRecord.scaleImageUrl;
      const resolvedCraneUrl =
        res.data?.craneDriveUrl || res.data?.craneUrl || fullRecord.craneImageUrl;

      const savedRecord: StationRecord = {
        ...fullRecord,
        scaleImageUrl: resolvedScaleUrl,
        craneImageUrl: resolvedCraneUrl,
        scaleDriveId: res.data?.scaleDriveUrl || res.data?.scaleUrl || fullRecord.scaleDriveId,
        craneDriveId: res.data?.craneDriveUrl || res.data?.craneUrl || fullRecord.craneDriveId,
        syncedToGoogleSheet: true,
      };

      setSyncError(null);
      setRecords((prev) => {
        const next = [savedRecord, ...prev.filter((r) => r.id !== savedRecord.id)].sort(
          (a, b) => b.createdAt - a.createdAt
        );
        saveRecords(next);
        return next;
      });
      setLastRefreshed(formatNowTime());
      showNotification(
        `บันทึกข้อมูล ${savedRecord.stationName} ลง Google Sheets เรียบร้อยแล้ว`,
        'success'
      );
    } finally {
      setIsSyncing(false);
    }
  };

  // Batch save multiple time slots / stations in ONE HTTP POST request
  const handleBatchSaveRecords = async (recordsToSave: StationRecord[], dateStr: string) => {
    if (recordsToSave.length === 0) return;
    setIsSyncing(true);
    try {
      const res = await batchSaveStationRecordsToSheet(recordsToSave, dateStr, sheetCfg);
      if (!res.success) {
        const msg = res.message || 'ไม่สามารถบันทึกแบบรวมชุดลง Google Sheets ได้';
        setSyncError(msg);
        showNotification(msg, 'error');
        throw new Error(msg);
      }

      const savedByKey = new Map<string, any>();
      if (Array.isArray(res.data?.savedResults)) {
        res.data.savedResults.forEach((sr: any) => {
          if (sr && sr.stationName && sr.timeSlot) {
            savedByKey.set(`${sr.stationName}|${normalizeTimeSlot(sr.timeSlot)}`, sr);
          }
        });
      }

      const syncedItems: StationRecord[] = recordsToSave.map((r) => {
        const matched = savedByKey.get(`${r.stationName}|${normalizeTimeSlot(r.timeSlot)}`);
        const scaleUrl = matched?.scaleDriveUrl || matched?.scaleUrl || r.scaleImageUrl;
        const craneUrl = matched?.craneDriveUrl || matched?.craneUrl || r.craneImageUrl;
        return {
          ...r,
          id: matched?.id || r.id,
          scaleImageUrl: scaleUrl,
          craneImageUrl: craneUrl,
          scaleDriveId: matched?.scaleDriveUrl || matched?.scaleUrl || r.scaleDriveId,
          craneDriveId: matched?.craneDriveUrl || matched?.craneUrl || r.craneDriveId,
          syncedToGoogleSheet: true,
        };
      });

      setSyncError(null);
      setRecords((prev) => {
        const map = new Map<string, StationRecord>();
        prev.forEach((r) => {
          map.set(`${r.dateStr}|${r.stationName}|${normalizeTimeSlot(r.timeSlot)}`, r);
        });
        syncedItems.forEach((r) => {
          map.set(`${r.dateStr}|${r.stationName}|${normalizeTimeSlot(r.timeSlot)}`, r);
        });
        const next = Array.from(map.values()).sort((a, b) => b.createdAt - a.createdAt);
        saveRecords(next);
        return next;
      });
      setLastRefreshed(formatNowTime());

      const updatedCount = res.data?.updatedCount;
      const insertedCount = res.data?.insertedCount;
      const detail =
        typeof updatedCount === 'number' && typeof insertedCount === 'number'
          ? ` (เพิ่มใหม่ ${insertedCount}, อัปเดต ${updatedCount})`
          : '';
      showNotification(
        `บันทึกข้อมูล ${syncedItems.length} รายการ${detail} ลง Google Sheets เรียบร้อยแล้ว`,
        'success'
      );
    } finally {
      setIsSyncing(false);
    }
  };

  const handleUpdateRecord = async (updated: StationRecord) => {
    setIsSyncing(true);
    try {
      const nextRec: StationRecord = {
        ...updated,
        updatedAt: Date.now(),
      };
      const res = await updateStationRecordInSheet(nextRec, sheetCfg);
      if (!res.success) {
        const msg = res.message || 'ไม่สามารถอัปเดตข้อมูลใน Google Sheets ได้';
        setSyncError(msg);
        showNotification(msg, 'error');
        return;
      }

      const resolvedScaleUrl =
        res.data?.scaleDriveUrl || res.data?.scaleUrl || nextRec.scaleImageUrl;
      const resolvedCraneUrl =
        res.data?.craneDriveUrl || res.data?.craneUrl || nextRec.craneImageUrl;

      const finalRec: StationRecord = {
        ...nextRec,
        scaleImageUrl: resolvedScaleUrl,
        craneImageUrl: resolvedCraneUrl,
        scaleDriveId: res.data?.scaleDriveUrl || res.data?.scaleUrl || nextRec.scaleDriveId,
        craneDriveId: res.data?.craneDriveUrl || res.data?.craneUrl || nextRec.craneDriveId,
        syncedToGoogleSheet: true,
      };
      setSyncError(null);

      setRecords((prev) => {
        const next = prev.map((r) => (r.id === finalRec.id ? finalRec : r));
        saveRecords(next);
        return next;
      });
      setLastRefreshed(formatNowTime());
      showNotification(
        `อัปเดตข้อมูล ${updated.stationName} ใน Google Sheets เรียบร้อยแล้ว`,
        'success'
      );
    } finally {
      setIsSyncing(false);
    }
  };

  const handleDeleteRecord = async (id: string) => {
    const target = records.find((r) => r.id === id);
    if (!target) return;
    setIsSyncing(true);
    try {
      const res = await deleteStationRecordFromSheet(target, sheetCfg);
      if (!res.success) {
        showNotification(res.message || 'ไม่สามารถลบข้อมูลใน Google Sheets ได้', 'error');
        return;
      }
      addDeletedRecordId(id);
      setRecords((prev) => {
        const next = prev.filter((r) => r.id !== id);
        saveRecords(next);
        return next;
      });
      showNotification(
        `ลบข้อมูล ${target.stationName} (${target.timeSlot}) ออกจาก Google Sheets แล้ว`,
        'info'
      );
    } finally {
      setIsSyncing(false);
    }
  };

  // Delete ALL records for selected date (confirmed via ConfirmModal)
  const handleConfirmDeleteDate = async () => {
    if (!deleteDateModal) return;
    const { dateStr, includeFallenCane } = deleteDateModal;
    setIsDeletingDate(true);
    try {
      const res = await deleteRecordsByDateFromSheet(dateStr, {
        ...sheetCfg,
        includeFallenCane,
        trashDrivePhotos: true,
      });

      if (!res.success) {
        setSyncError(res.message || 'ไม่สามารถลบข้อมูลของวันที่เลือกได้');
        showNotification(res.message || 'ไม่สามารถลบข้อมูลของวันที่เลือกได้', 'error');
        return;
      }

      // Clear local state & localStorage immediately so forms/table reset to blank
      clearRecordsForDateFromStorage(dateStr);
      setRecords((prev) => prev.filter((r) => r.dateStr !== dateStr));

      if (includeFallenCane) {
        clearFallenForDateFromStorage(dateStr);
        setFallenCaneRecords((prev) => prev.filter((f) => f.dateStr !== dateStr));
      }

      invalidateSheetCache(dateStr);
      setResetVersion((v) => v + 1);
      setDeleteDateModal(null);
      setSyncError(null);
      setLastRefreshed(formatNowTime());

      const deletedRecCount = res.data?.deletedRecords;
      const countText =
        typeof deletedRecCount === 'number' ? ` (${deletedRecCount} รายการ)` : '';
      showNotification(
        `ลบข้อมูลวันที่ ${toThaiDateFormatted(dateStr)}${countText} เรียบร้อยแล้ว พร้อมเริ่มบันทึกใหม่ทันที`,
        'success'
      );
    } finally {
      setIsDeletingDate(false);
    }
  };

  const handleSaveFallenCaneRecord = async (
    recordData: Omit<FallenCaneRecord, 'id' | 'createdAt' | 'updatedAt'>
  ) => {
    setIsSyncing(true);
    try {
      const id = `FALLEN-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
      const fullRecord: FallenCaneRecord = {
        ...recordData,
        id,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        syncedToGoogleSheet: false,
      };
      const res = await addFallenCaneRecordToSheet(fullRecord, sheetCfg);
      if (!res.success) {
        const msg = res.message || 'ไม่สามารถบันทึกรายงานอ้อยตกหล่นลง Google Sheets ได้';
        setSyncError(msg);
        showNotification(msg, 'error');
        throw new Error(msg);
      }

      const resolvedDriveUrl = res.data?.driveUrl || res.data?.imageUrl;
      const saved: FallenCaneRecord = {
        ...fullRecord,
        imageUrl: resolvedDriveUrl || fullRecord.imageUrl,
        driveUrl: resolvedDriveUrl || fullRecord.driveUrl,
        syncedToGoogleSheet: true,
      };
      setSyncError(null);
      setFallenCaneRecords((prev) => {
        const next = [saved, ...prev.filter((r) => r.id !== saved.id)].sort(
          (a, b) => b.createdAt - a.createdAt
        );
        saveFallenCaneRecords(next);
        return next;
      });
      setLastRefreshed(formatNowTime());
      showNotification(
        `บันทึกรายงานอ้อยตกหล่น (${saved.stationName}) ลง Google Sheets เรียบร้อยแล้ว`,
        'success'
      );
    } finally {
      setIsSyncing(false);
    }
  };

  const handleDeleteFallenCaneRecord = async (id: string) => {
    const target = fallenCaneRecords.find((r) => r.id === id);
    if (!target) return;
    setIsSyncing(true);
    try {
      const res = await deleteFallenCaneRecordFromSheet(target, sheetCfg);
      if (!res.success) {
        showNotification(res.message || 'ไม่สามารถลบรายงานอ้อยตกหล่นได้', 'error');
        return;
      }
      addDeletedFallenCaneId(id);
      setFallenCaneRecords((prev) => {
        const next = prev.filter((r) => r.id !== id);
        saveFallenCaneRecords(next);
        return next;
      });
      showNotification(
        `ลบรายงานอ้อยตกหล่น ${target.stationName} ออกจาก Google Sheets แล้ว`,
        'info'
      );
    } finally {
      setIsSyncing(false);
    }
  };

  const handleSaveSyncConfig = (cfg: GoogleSyncConfig) => {
    setSyncConfig(cfg);
    saveSyncConfig(cfg);
    invalidateSheetCache();
    setSyncError(null);
    showNotification('บันทึกการตั้งค่า Google Sheets & Apps Script URL เรียบร้อยแล้ว', 'success');
  };

  // --- Station & Group Config Handlers ---
  const handleUpdateStationConfig = async (
    nextStations: StationItem[],
    nextGroups: StationGroup[],
    renameInfo?: { oldName: string; newName: string; updateRecords: boolean }
  ) => {
    const normalizedStations = [...nextStations]
      .sort((a, b) => a.order - b.order)
      .map((s, idx) => ({ ...s, order: idx }));
    const normalizedGroups = [...nextGroups]
      .sort((a, b) => a.order - b.order)
      .map((g, idx) => ({ ...g, order: idx }));
    const updatedAt = Date.now();

    setStations(normalizedStations);
    saveStationItems(normalizedStations);
    setStationGroups(normalizedGroups);
    saveStationGroups(normalizedGroups);
    saveStationConfigUpdatedAt(updatedAt);

    if (renameInfo?.updateRecords && renameInfo.oldName !== renameInfo.newName) {
      const affected = records
        .filter((r) => r.stationName === renameInfo.oldName)
        .map((r) => ({ ...r, stationName: renameInfo.newName, updatedAt: Date.now() }));
      if (affected.length > 0) {
        batchSaveStationRecordsToSheet(affected, activeDate, sheetCfg).catch(() => {});
      }
      setRecords((prev) =>
        prev.map((r) =>
          r.stationName === renameInfo.oldName ? { ...r, stationName: renameInfo.newName } : r
        )
      );
    }

    if (stationSyncTimerRef.current) clearTimeout(stationSyncTimerRef.current);
    stationSyncTimerRef.current = setTimeout(async () => {
      const res = await saveStationConfigToSheet(
        { stations: normalizedStations, groups: normalizedGroups, updatedAt },
        sheetCfg
      );
      if (!res.success) {
        showNotification(res.message || 'ไม่สามารถซิงก์การตั้งค่าสถานีขึ้น Google Sheets ได้', 'error');
      }
    }, 600);

    if (renameInfo) {
      showNotification(
        `เปลี่ยนชื่อสถานีเป็น "${renameInfo.newName}" และบันทึกแล้ว`,
        'success'
      );
    } else {
      showNotification('บันทึกการตั้งค่าสถานีขึ้น Google Sheets แล้ว', 'success');
    }
  };

  const handlePushStationConfigToCloud = async () => {
    setIsSyncing(true);
    try {
      if (stationSyncTimerRef.current) clearTimeout(stationSyncTimerRef.current);
      const normalizedStations = [...stations]
        .sort((a, b) => a.order - b.order)
        .map((s, idx) => ({ ...s, order: idx }));
      const normalizedGroups = [...stationGroups]
        .sort((a, b) => a.order - b.order)
        .map((g, idx) => ({ ...g, order: idx }));

      const res = await saveStationConfigToSheet(
        { stations: normalizedStations, groups: normalizedGroups, updatedAt: Date.now() },
        sheetCfg
      );
      if (res.success) {
        setLastRefreshed(formatNowTime());
        showNotification('ซิงก์รายการสถานีและกลุ่มขึ้น Google Sheets เรียบร้อยแล้ว', 'success');
      } else {
        showNotification(res.message || 'ซิงก์การตั้งค่าขึ้น Google Sheets ไม่สำเร็จ', 'error');
      }
    } finally {
      setIsSyncing(false);
    }
  };

  const handleResetStationsDefault = async () => {
    if (stationSyncTimerRef.current) clearTimeout(stationSyncTimerRef.current);
    const defaults = resetStationsToDefault();
    const updatedAt = Date.now();
    saveStationConfigUpdatedAt(updatedAt);
    setStations(defaults.stations);
    setStationGroups(defaults.groups);

    const res = await saveStationConfigToSheet(
      { stations: defaults.stations, groups: defaults.groups, updatedAt },
      sheetCfg
    );
    if (!res.success) {
      showNotification(res.message || 'รีเซ็ตข้อมูลใน Google Sheets ไม่สำเร็จ', 'error');
      return;
    }

    showNotification(
      `รีเซ็ตรายชื่อสถานีกลับเป็นค่าเริ่มต้น (${defaults.stations.length} สถานี) แล้ว`,
      'info'
    );
  };

  const modalDateRecordCount = deleteDateModal
    ? records.filter((r) => r.dateStr === deleteDateModal.dateStr).length
    : 0;
  const modalDateFallenCount = deleteDateModal
    ? fallenCaneRecords.filter((f) => f.dateStr === deleteDateModal.dateStr).length
    : 0;

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col selection:bg-emerald-200 selection:text-emerald-900">
      {/* App Header & Navigation */}
      <Header
        currentTab={currentTab}
        onTabChange={setCurrentTab}
        stationCount={stations.length}
        onRefreshFromGoogle={() => handleManualRefresh(true)}
        isRefreshing={isRefreshing || isLoadingRecords}
        lastRefreshed={lastRefreshed}
        hasSyncError={Boolean(syncError)}
      />

      {/* Global Toast Notification */}
      {notification && (
        <div className="fixed bottom-5 right-5 z-50 animate-in slide-in-from-bottom-3 duration-200 max-w-sm">
          <div
            className={`flex items-center gap-2.5 px-4 py-3 rounded-xl shadow-lg text-xs font-medium border ${
              notification.type === 'success'
                ? 'bg-emerald-900 text-emerald-50 border-emerald-700'
                : notification.type === 'error'
                ? 'bg-rose-900 text-rose-50 border-rose-700'
                : 'bg-slate-900 text-slate-50 border-slate-700'
            }`}
          >
            {notification.type === 'success' && (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            )}
            {notification.type === 'error' && (
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
            )}
            <span>{notification.message}</span>
          </div>
        </div>
      )}

      {/* Main Tab Views */}
      <main className="flex-1 max-w-7xl w-full mx-auto p-4 sm:p-6 lg:p-8 space-y-5">
        {/* Connection / Apps Script Error Banner */}
        {syncError && (
          <div className="bg-amber-50 border border-amber-300 rounded-2xl px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-amber-950 shadow-2xs">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <p className="font-bold text-amber-900">แจ้งเตือนการเชื่อมต่อ Google Sheets</p>
                <p className="text-amber-800 leading-relaxed">{syncError}</p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {syncConfig.scriptWebhookUrl !== DEFAULT_SCRIPT_WEBHOOK_URL && (
                <button
                  type="button"
                  onClick={() => {
                    const restored = resetSyncConfigToPermanentDefault();
                    setSyncConfig(restored);
                    invalidateSheetCache();
                    setSyncError(null);
                    showNotification('คืนค่า Web App URL เวอร์ชัน 2.0 เรียบร้อยแล้ว กรุณาลองบันทึกใหม่', 'success');
                  }}
                  className="px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold cursor-pointer"
                >
                  คืนค่า URL v2.0
                </button>
              )}
              <button
                type="button"
                onClick={() => setCurrentTab('appsscript')}
                className="px-3 py-2 rounded-xl bg-white border border-amber-300 hover:bg-amber-100 text-amber-900 font-semibold cursor-pointer"
              >
                ตั้งค่า Apps Script
              </button>
              <button
                type="button"
                onClick={() => handleManualRefresh(true)}
                disabled={isRefreshing}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-semibold cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
                <span>ลองใหม่</span>
              </button>
              <button
                type="button"
                onClick={() => setSyncError(null)}
                className="p-1.5 rounded-lg text-amber-700 hover:bg-amber-200/60 cursor-pointer"
                aria-label="ปิดการแจ้งเตือน"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {currentTab === 'record' && (
          <div className="space-y-4">
            {/* Sub-mode Toggle: 24-Slot Batch vs Single Record (with photos) */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white rounded-2xl border border-slate-200 px-4 py-2.5 shadow-2xs">
              <div className="inline-flex items-center gap-1 bg-slate-100 p-1 rounded-xl self-start">
                <button
                  type="button"
                  onClick={() => setRecordMode('batch')}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    recordMode === 'batch'
                      ? 'bg-emerald-600 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Table2 className="w-3.5 h-3.5" />
                  <span>บันทึกแบบรวมชุด 24 ช่วงเวลา (Batch)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setRecordMode('single')}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    recordMode === 'single'
                      ? 'bg-emerald-600 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span>บันทึกทีละรายการ (แนบรูปตาชั่ง/เครน)</span>
                </button>
              </div>
              <span className="text-[11px] text-slate-500">
                วันที่ใช้งานปัจจุบัน: <strong className="text-emerald-800">{toThaiDateFormatted(activeDate)}</strong>
              </span>
            </div>

            {recordMode === 'batch' ? (
              <DailyBatchForm
                selectedDate={activeDate}
                onSelectDate={handleSelectActiveDate}
                records={records}
                stations={stations}
                stationGroups={stationGroups}
                isLoadingDate={isLoadingRecords}
                isSyncing={isSyncing}
                resetVersion={resetVersion}
                onBatchSave={handleBatchSaveRecords}
                onRefreshDate={() => handleManualRefresh(true)}
                onExportExcel={() => handleExportExcel(activeDate)}
                onRequestDeleteDate={() =>
                  setDeleteDateModal({ dateStr: activeDate, includeFallenCane: false })
                }
              />
            ) : (
              <RecordForm
                stations={stations}
                stationGroups={stationGroups}
                selectedDate={activeDate}
                onSelectDate={handleSelectActiveDate}
                resetVersion={resetVersion}
                onSaveRecord={handleSaveRecord}
                isSyncing={isSyncing}
              />
            )}
          </div>
        )}

        {currentTab === 'fallen-cane' && (
          <FallenCaneForm
            stations={stations}
            stationGroups={stationGroups}
            onSaveFallenCane={handleSaveFallenCaneRecord}
            onDeleteFallenCane={handleDeleteFallenCaneRecord}
            fallenCaneRecords={fallenCaneRecords}
            isSyncing={isSyncing}
            isLoadingHistory={isLoadingFallen}
            onRequestScope={handleFallenFormRequestScope}
          />
        )}

        {currentTab === 'table' && (
          <RecordTable
            records={records}
            stations={stations}
            stationGroups={stationGroups}
            selectedDate={activeDate}
            onSelectDate={handleSelectActiveDate}
            isLoadingDate={isLoadingRecords}
            onDeleteRecord={handleDeleteRecord}
            onUpdateRecord={handleUpdateRecord}
            onExportExcel={() => handleExportExcel(activeDate)}
            onRequestDeleteDate={() =>
              setDeleteDateModal({ dateStr: activeDate, includeFallenCane: false })
            }
            onSyncAllToGoogle={() => handleManualRefresh(true)}
            onRefreshFromGoogle={() => handleManualRefresh(true)}
            isSyncing={isSyncing}
            isRefreshing={isRefreshing}
            lastRefreshed={lastRefreshed}
            googleConnected={!syncError}
          />
        )}

        {currentTab === 'dashboard' && (
          <Dashboard
            records={records}
            stations={stations}
            stationGroups={stationGroups}
            fallenCaneRecords={fallenCaneRecords}
            onDeleteFallenCane={handleDeleteFallenCaneRecord}
            onExportExcel={handleExportExcel}
            onRequestScope={handleDashboardRequestScope}
            onRequestFallenScope={handleDashboardFallenRequestScope}
            onEnsureDateLoaded={handleEnsureDateLoaded}
            isLoadingRecords={isLoadingRecords}
            isLoadingFallen={isLoadingFallen}
            hasLoadedAllRecords={hasLoadedAllRecords}
            onLoadAllRecords={handleDashboardLoadAll}
          />
        )}

        {currentTab === 'settings' && (
          <StationSettings
            stations={stations}
            groups={stationGroups}
            onUpdateConfig={handleUpdateStationConfig}
            onResetDefault={handleResetStationsDefault}
            syncConfig={syncConfig}
            onSaveSyncConfig={handleSaveSyncConfig}
            onPushToCloud={handlePushStationConfigToCloud}
            onPullFromCloud={handlePullStationConfig}
            isSyncing={isSyncing}
            isRefreshing={isRefreshing}
            lastRefreshed={lastRefreshed}
          />
        )}

        {currentTab === 'appsscript' && (
          <AppsScriptView
            syncConfig={syncConfig}
            onSaveSyncConfig={handleSaveSyncConfig}
          />
        )}
      </main>

      {/* Confirm Modal: Delete ALL records for selected date */}
      <ConfirmModal
        isOpen={Boolean(deleteDateModal)}
        title={
          deleteDateModal
            ? `ยืนยันลบข้อมูล${toFullThaiDate(deleteDateModal.dateStr)}?`
            : 'ยืนยันลบข้อมูลรายวัน'
        }
        description={
          deleteDateModal ? (
            <div className="space-y-2">
              <p>
                ระบบจะลบข้อมูลรายงานสถานการณ์สถานีขนถ่ายอ้อยทั้งหมดของ{' '}
                <strong className="text-slate-900">
                  {toFullThaiDate(deleteDateModal.dateStr)}
                </strong>{' '}
                (พบ <strong>{modalDateRecordCount}</strong> รายการในหน้าปัจจุบัน) ออกจาก{' '}
                <strong>Google Sheets</strong> และรีเซ็ตตารางของวันนี้กลับเป็นค่าว่างทันที
              </p>
              <p className="text-rose-700 font-semibold">
                แนะนำให้ดาวน์โหลดไฟล์ Excel (.xlsx) เก็บสำรองไว้ก่อนลบข้อมูล
              </p>
            </div>
          ) : null
        }
        extraContent={
          deleteDateModal ? (
            <div className="space-y-3">
              <button
                type="button"
                onClick={() => handleExportExcel(deleteDateModal.dateStr)}
                className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 text-xs font-bold cursor-pointer transition-colors"
              >
                <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
                <span>ดาวน์โหลด Excel (.xlsx) สำรองก่อนลบ</span>
              </button>

              <label className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={deleteDateModal.includeFallenCane}
                  onChange={(e) =>
                    setDeleteDateModal((prev) =>
                      prev ? { ...prev, includeFallenCane: e.target.checked } : null
                    )
                  }
                  className="mt-0.5 w-4 h-4 rounded-sm text-rose-600 border-slate-300 focus:ring-rose-500"
                />
                <span className="text-xs text-slate-700">
                  ลบรายงาน<strong>อ้อยตกหล่น</strong>ของวันนี้ด้วย
                  {modalDateFallenCount > 0 ? ` (${modalDateFallenCount} รายการ)` : ''}
                </span>
              </label>
            </div>
          ) : null
        }
        confirmLabel="ยืนยันลบข้อมูลวันที่นี้"
        cancelLabel="ยกเลิก"
        variant="danger"
        isLoading={isDeletingDate}
        onConfirm={handleConfirmDeleteDate}
        onCancel={() => setDeleteDateModal(null)}
      />

      {/* Footer */}
      <footer className="border-t border-slate-200/80 bg-white py-4 px-4 text-center text-xs text-slate-500">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2">
          <span>
            ระบบรายงานสถานการณ์สถานีขนถ่ายอ้อย • โรงงานน้ำตาลราชสีมา ปีการผลิต 2569/70 ({stations.length} สถานี)
          </span>
          <span className="text-emerald-700 font-medium">
            Google Sheets (Batch รายวัน 24 ช่วงเวลา) • ไม่มี Auto-Polling
          </span>
        </div>
      </footer>
    </div>
  );
}
