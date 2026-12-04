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
} from './lib/storage';
import { getCurrentThaiDate } from './constants/stations';
import { Header } from './components/Header';
import { RecordForm } from './components/RecordForm';
import { FallenCaneForm } from './components/FallenCaneForm';
import { RecordTable } from './components/RecordTable';
import { Dashboard } from './components/Dashboard';
import { StationSettings } from './components/StationSettings';
import { AppsScriptView } from './components/AppsScriptView';
import {
  StationRecordScope,
  FallenCaneScope,
  getStationScopeKey,
  getFallenScopeKey,
  isQuotaExceededError,
  isInQuotaCooldown,
  clearQuotaCooldown,
  seedStationDateCache,
  createStationRecordInFirestore,
  updateStationRecordInFirestore,
  deleteStationRecordInFirestore,
  createFallenCaneRecordInFirestore,
  deleteFallenCaneRecordInFirestore,
  saveStationConfigInFirestore,
  fetchStationConfigFromFirestore,
  fetchStationRecordsScope,
  fetchFallenCaneScope,
  getMigrationMeta,
  loadCachedMigrationMeta,
} from './lib/firestoreDb';
import { migrateAllFromGoogleSheetToFirebase } from './lib/migration';
import { CheckCircle2, AlertCircle, AlertTriangle, RefreshCw } from 'lucide-react';

function extractFriendlyError(err: unknown, fallback: string): string {
  if (!err) return fallback;
  if (isQuotaExceededError(err)) {
    return 'โควต้าใช้งานฟรีประจำวันของ Firebase เต็มชั่วคราว (ระบบจะรีเซ็ตใหม่อัตโนมัติในวันถัดไป)';
  }
  const raw = err instanceof Error ? err.message : String(err);
  try {
    const parsed = JSON.parse(raw);
    if (parsed && parsed.error) {
      if (isQuotaExceededError(parsed.error)) {
        return 'โควต้าใช้งานฟรีประจำวันของ Firebase เต็มชั่วคราว (ระบบจะรีเซ็ตใหม่อัตโนมัติในวันถัดไป)';
      }
      if (String(parsed.error).includes('Missing or insufficient permissions')) {
        return `ไม่สามารถเข้าถึงข้อมูลฐานข้อมูล (${parsed.path || 'Firestore'}) กรุณาตรวจสอบกฎความปลอดภัยของ Firebase`;
      }
      return String(parsed.error);
    }
  } catch {
    // Plain string message
  }
  return raw || fallback;
}

function formatNowTime(): string {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')} น.`;
}

export default function App() {
  const todayStr = getCurrentThaiDate().dateStr;

  const [currentTab, setCurrentTab] = useState<ViewTab>('record');
  const [records, setRecords] = useState<StationRecord[]>(() => {
    const cached = loadRecords();
    seedStationDateCache(todayStr, cached);
    return cached;
  });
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

  const [tableDate, setTableDate] = useState<string>(todayStr);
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
  const [quotaExceeded, setQuotaExceeded] = useState<boolean>(() => isInQuotaCooldown());
  const [isMigrating, setIsMigrating] = useState<boolean>(false);
  const [migrationStatus, setMigrationStatus] = useState<{
    migratedAt: number;
    recordsMigrated: number;
    fallenCaneMigrated: number;
  } | null>(() => loadCachedMigrationMeta());
  const [fatalError, setFatalError] = useState<Error | null>(null);
  const [notification, setNotification] = useState<{
    type: 'success' | 'info' | 'error';
    message: string;
  } | null>(null);

  const hasFetchedBootConfigRef = useRef<boolean>(false);
  const hasCheckedSettingsMetaRef = useRef<boolean>(false);
  const stationSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const notifyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  if (fatalError) {
    throw fatalError;
  }

  const showNotification = useCallback(
    (message: string, type: 'success' | 'info' | 'error' = 'success') => {
      setNotification({ type, message });
      if (notifyTimerRef.current) clearTimeout(notifyTimerRef.current);
      notifyTimerRef.current = setTimeout(() => setNotification(null), 5000);
    },
    []
  );

  // Cleanup timers on unmount
  useEffect(() => {
    return () => {
      if (stationSyncTimerRef.current) clearTimeout(stationSyncTimerRef.current);
      if (notifyTimerRef.current) clearTimeout(notifyTimerRef.current);
    };
  }, []);

  // Helper: load shared station config (1 doc read max every 6 hours unless forceServer)
  const loadStationConfig = useCallback(async (forceServer = false) => {
    try {
      const res = await fetchStationConfigFromFirestore({ forceServer });
      if (res.quotaExceeded) {
        setQuotaExceeded(true);
      } else if (forceServer || !res.fromCache) {
        setQuotaExceeded(false);
      }
      if (res.config) {
        if (Array.isArray(res.config.stations) && res.config.stations.length > 0) {
          const normalizedStations = [...res.config.stations]
            .sort((a, b) => a.order - b.order)
            .map((s, idx) => ({ ...s, order: idx }));
          setStations(normalizedStations);
          saveStationItems(normalizedStations);
        }
        if (Array.isArray(res.config.groups)) {
          const normalizedGroups = [...res.config.groups]
            .sort((a, b) => a.order - b.order)
            .map((g, idx) => ({ ...g, order: idx }));
          setStationGroups(normalizedGroups);
          saveStationGroups(normalizedGroups);
        }
        if (res.config.updatedAt > 0) {
          saveStationConfigUpdatedAt(res.config.updatedAt);
        }
        if (!res.fromCache) setLastRefreshed(formatNowTime());
      }
      return res;
    } catch (err) {
      if (isQuotaExceededError(err)) {
        setQuotaExceeded(true);
        return { config: null, fromCache: true, quotaExceeded: true };
      }
      setFatalError(err instanceof Error ? err : new Error(String(err)));
      return { config: null, fromCache: true, quotaExceeded: false };
    }
  }, []);

  // Helper: on-demand cached fetch for station_records
  const loadStationRecords = useCallback(
    async (scope: StationRecordScope, forceServer = false) => {
      setIsLoadingRecords(true);
      try {
        const res = await fetchStationRecordsScope(scope, { forceServer });
        if (res.quotaExceeded) {
          setQuotaExceeded(true);
        } else {
          setQuotaExceeded(false);
        }

        if (res.records.length > 0 || !res.quotaExceeded) {
          setRecords(res.records);
          if (scope.loadAll && !res.quotaExceeded) {
            setHasLoadedAllRecords(true);
          }
          // Keep today's records cached in localStorage for instant offline fallback
          const todayKey = getCurrentThaiDate().dateStr;
          const todaySubset = res.records.filter((r) => r.dateStr === todayKey);
          if (todaySubset.length > 0 || scope.dateStr === todayKey) {
            saveRecords(todaySubset);
          }
        }
        if (!res.fromCache) {
          setLastRefreshed(formatNowTime());
        }
        return res;
      } catch (err) {
        if (isQuotaExceededError(err)) {
          setQuotaExceeded(true);
          return { records: [], fromCache: true, quotaExceeded: true };
        }
        setFatalError(err instanceof Error ? err : new Error(String(err)));
        return { records: [], fromCache: true, quotaExceeded: false };
      } finally {
        setIsLoadingRecords(false);
      }
    },
    []
  );

  // Helper: on-demand cached fetch for fallen_cane_records
  const loadFallenCane = useCallback(async (scope: FallenCaneScope, forceServer = false) => {
    setIsLoadingFallen(true);
    try {
      const res = await fetchFallenCaneScope(scope, { forceServer });
      if (res.quotaExceeded) {
        setQuotaExceeded(true);
      } else {
        setQuotaExceeded(false);
      }

      if (res.records.length > 0 || !res.quotaExceeded) {
        setFallenCaneRecords(res.records);
        const todayKey = getCurrentThaiDate().dateStr;
        const todaySubset = res.records.filter((r) => r.dateStr === todayKey);
        if (todaySubset.length > 0 || scope.dateStr === todayKey) {
          saveFallenCaneRecords(todaySubset);
        }
      }
      if (!res.fromCache) {
        setLastRefreshed(formatNowTime());
      }
      return res;
    } catch (err) {
      if (isQuotaExceededError(err)) {
        setQuotaExceeded(true);
        return { records: [], fromCache: true, quotaExceeded: true };
      }
      setFatalError(err instanceof Error ? err : new Error(String(err)));
      return { records: [], fromCache: true, quotaExceeded: false };
    } finally {
      setIsLoadingFallen(false);
    }
  }, []);

  // 1. On startup: ONLY check station_config (0 reads if cached within 6 hours; NO boot-time record downloads or auto-migration!)
  useEffect(() => {
    if (hasFetchedBootConfigRef.current) return;
    hasFetchedBootConfigRef.current = true;
    loadStationConfig(false);
  }, [loadStationConfig]);

  // 2. Load station_records ONLY when viewing Table or Dashboard
  useEffect(() => {
    if (currentTab === 'table') {
      loadStationRecords({ dateStr: tableDate }, false);
    } else if (currentTab === 'dashboard') {
      if (dashboardScope.loadAll && !hasLoadedAllRecords) {
        // Require explicit button click to load entire season
        return;
      }
      loadStationRecords(dashboardScope, false);
    }
  }, [currentTab, tableDate, dashboardScope, hasLoadedAllRecords, loadStationRecords]);

  // 3. Load fallen_cane_records ONLY when viewing Fallen Cane or Dashboard (scoped by date by default!)
  useEffect(() => {
    if (currentTab === 'fallen-cane') {
      loadFallenCane(fallenFormScope, false);
    } else if (currentTab === 'dashboard') {
      loadFallenCane(dashboardFallenScope, false);
    }
  }, [currentTab, fallenFormScope, dashboardFallenScope, loadFallenCane]);

  // 4. Load migration metadata ONLY once when user opens Settings tab (if not cached locally)
  useEffect(() => {
    if (currentTab !== 'settings' || migrationStatus || hasCheckedSettingsMetaRef.current) return;
    hasCheckedSettingsMetaRef.current = true;
    getMigrationMeta({ forceServer: false }).then((meta) => {
      if (meta && meta.migratedAt > 0) {
        setMigrationStatus({
          migratedAt: meta.migratedAt,
          recordsMigrated: meta.recordsMigrated,
          fallenCaneMigrated: meta.fallenCaneMigrated,
        });
      }
    });
  }, [currentTab, migrationStatus]);

  // Manual Google Sheet -> Firebase migration (never auto-runs on boot)
  const runMigrationFromSheet = useCallback(
    async (force = true) => {
      setIsMigrating(true);
      try {
        clearQuotaCooldown();
        const result = await migrateAllFromGoogleSheetToFirebase({
          webhookUrl: syncConfig.scriptWebhookUrl,
          force,
        });

        const latestMeta = loadCachedMigrationMeta();
        if (latestMeta) {
          setMigrationStatus({
            migratedAt: latestMeta.migratedAt,
            recordsMigrated: latestMeta.recordsMigrated,
            fallenCaneMigrated: latestMeta.fallenCaneMigrated,
          });
        }

        if (result.success) {
          setQuotaExceeded(false);
          showNotification(result.message, 'success');
        } else {
          showNotification(result.message, 'error');
        }
      } catch (err) {
        if (isQuotaExceededError(err)) setQuotaExceeded(true);
        showNotification(
          extractFriendlyError(err, 'เกิดข้อผิดพลาดในการย้ายข้อมูลเข้า Firebase'),
          'error'
        );
      } finally {
        setIsMigrating(false);
      }
    },
    [syncConfig.scriptWebhookUrl, showNotification]
  );

  // Scope handlers (deduplicated so switching tabs/renders never causes unnecessary reads)
  const handleSelectTableDate = useCallback((nextDate: string) => {
    setTableDate(nextDate);
  }, []);

  const handleDashboardRequestScope = useCallback((scope: StationRecordScope) => {
    setDashboardScope((prev) =>
      getStationScopeKey(prev) === getStationScopeKey(scope) ? prev : scope
    );
  }, []);

  const handleDashboardLoadAll = useCallback(async () => {
    setDashboardScope({ loadAll: true });
    const res = await loadStationRecords({ loadAll: true }, false);
    if (!res.quotaExceeded) {
      setHasLoadedAllRecords(true);
    }
  }, [loadStationRecords]);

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

  const handleTabChange = (tab: ViewTab) => {
    setCurrentTab(tab);
  };

  // Refresh ONLY the active tab's single scope to minimize read units
  const handleManualRefresh = async (showToast = true) => {
    setIsRefreshing(true);
    clearQuotaCooldown();
    try {
      let hitQuota = false;
      if (currentTab === 'table') {
        const res = await loadStationRecords({ dateStr: tableDate }, true);
        hitQuota = res.quotaExceeded;
      } else if (currentTab === 'fallen-cane') {
        const res = await loadFallenCane(fallenFormScope, true);
        hitQuota = res.quotaExceeded;
      } else if (currentTab === 'dashboard') {
        if (!dashboardScope.loadAll || hasLoadedAllRecords) {
          const r1 = await loadStationRecords(dashboardScope, true);
          if (r1.quotaExceeded) hitQuota = true;
        }
        if (!hitQuota) {
          const r2 = await loadFallenCane(dashboardFallenScope, true);
          if (r2.quotaExceeded) hitQuota = true;
        }
      } else {
        const res = await loadStationConfig(true);
        hitQuota = res.quotaExceeded;
      }

      if (showToast) {
        if (hitQuota) {
          showNotification(
            'โควต้าอ่านฟรีประจำวันของ Firebase ยังเต็มอยู่ แสดงข้อมูลที่บันทึกไว้ในเครื่องแทน',
            'error'
          );
        } else {
          showNotification('ดึงข้อมูลล่าสุดจาก Firebase เรียบร้อยแล้ว', 'success');
        }
      }
    } finally {
      setIsRefreshing(false);
    }
  };

  const handlePullStationConfig = async () => {
    setIsRefreshing(true);
    try {
      const res = await loadStationConfig(true);
      if (res.quotaExceeded) {
        showNotification('โควต้าอ่านฟรีประจำวันเต็มชั่วคราว ใช้รายการสถานีที่เก็บไว้ในเครื่อง', 'error');
      } else {
        showNotification('ดึงรายการสถานีและกลุ่มล่าสุดจาก Firebase เรียบร้อยแล้ว', 'success');
      }
    } finally {
      setIsRefreshing(false);
    }
  };

  // --- CRUD Handlers (Optimistic cache update = 0 follow-up reads!) ---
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
        syncedToGoogleSheet: true,
      };

      await createStationRecordInFirestore(fullRecord);

      setRecords((prev) => {
        const next = [fullRecord, ...prev.filter((r) => r.id !== fullRecord.id)].sort(
          (a, b) => b.createdAt - a.createdAt
        );
        if (fullRecord.dateStr === getCurrentThaiDate().dateStr) {
          saveRecords(next);
        }
        return next;
      });
      setLastRefreshed(formatNowTime());
      showNotification(`บันทึกข้อมูล ${fullRecord.stationName} ลง Firebase เรียบร้อยแล้ว`, 'success');
    } catch (err) {
      if (isQuotaExceededError(err)) setQuotaExceeded(true);
      const friendly = extractFriendlyError(err, 'ไม่สามารถบันทึกข้อมูลลง Firebase ได้');
      showNotification(friendly, 'error');
      throw new Error(friendly);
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
        syncedToGoogleSheet: true,
      };
      await updateStationRecordInFirestore(nextRec);
      setRecords((prev) => {
        const next = prev.map((r) => (r.id === nextRec.id ? nextRec : r));
        if (nextRec.dateStr === getCurrentThaiDate().dateStr) {
          saveRecords(next);
        }
        return next;
      });
      setLastRefreshed(formatNowTime());
      showNotification(`อัปเดตข้อมูล ${updated.stationName} ใน Firebase เรียบร้อยแล้ว`, 'success');
    } catch (err) {
      if (isQuotaExceededError(err)) setQuotaExceeded(true);
      showNotification(
        extractFriendlyError(err, 'ไม่สามารถอัปเดตข้อมูลใน Firebase ได้'),
        'error'
      );
    } finally {
      setIsSyncing(false);
    }
  };

  const handleDeleteRecord = async (id: string) => {
    const target = records.find((r) => r.id === id);
    try {
      await deleteStationRecordInFirestore(id);
      setRecords((prev) => {
        const next = prev.filter((r) => r.id !== id);
        saveRecords(next);
        return next;
      });
      showNotification(
        `ลบข้อมูล ${target ? target.stationName : ''} ออกจาก Firebase เรียบร้อยแล้ว`,
        'info'
      );
    } catch (err) {
      if (isQuotaExceededError(err)) setQuotaExceeded(true);
      showNotification(extractFriendlyError(err, 'ไม่สามารถลบข้อมูลใน Firebase ได้'), 'error');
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
        syncedToGoogleSheet: true,
      };
      await createFallenCaneRecordInFirestore(fullRecord);
      setFallenCaneRecords((prev) => {
        const next = [fullRecord, ...prev.filter((r) => r.id !== fullRecord.id)].sort(
          (a, b) => b.createdAt - a.createdAt
        );
        if (fullRecord.dateStr === getCurrentThaiDate().dateStr) {
          saveFallenCaneRecords(next);
        }
        return next;
      });
      setLastRefreshed(formatNowTime());
      showNotification(
        `บันทึกรายงานอ้อยตกหล่น (${fullRecord.stationName}) ลง Firebase เรียบร้อยแล้ว`,
        'success'
      );
    } catch (err) {
      if (isQuotaExceededError(err)) setQuotaExceeded(true);
      const friendly = extractFriendlyError(err, 'ไม่สามารถบันทึกรายงานอ้อยตกหล่นลง Firebase ได้');
      showNotification(friendly, 'error');
      throw new Error(friendly);
    } finally {
      setIsSyncing(false);
    }
  };

  const handleDeleteFallenCaneRecord = async (id: string) => {
    const target = fallenCaneRecords.find((r) => r.id === id);
    try {
      await deleteFallenCaneRecordInFirestore(id);
      setFallenCaneRecords((prev) => {
        const next = prev.filter((r) => r.id !== id);
        saveFallenCaneRecords(next);
        return next;
      });
      showNotification(
        `ลบรายงานอ้อยตกหล่น ${target ? target.stationName : ''} ออกจาก Firebase เรียบร้อยแล้ว`,
        'info'
      );
    } catch (err) {
      if (isQuotaExceededError(err)) setQuotaExceeded(true);
      showNotification(
        extractFriendlyError(err, 'ไม่สามารถลบรายงานอ้อยตกหล่นใน Firebase ได้'),
        'error'
      );
    }
  };

  const handleSaveSyncConfig = (cfg: GoogleSyncConfig) => {
    setSyncConfig(cfg);
    saveSyncConfig(cfg);
    showNotification('บันทึกการตั้งค่าการเชื่อมโยงฐานข้อมูลเดิมแล้ว', 'info');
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
      const affected = records.filter((r) => r.stationName === renameInfo.oldName);
      for (const rec of affected) {
        await updateStationRecordInFirestore({
          ...rec,
          stationName: renameInfo.newName,
          updatedAt: Date.now(),
        }).catch(() => {});
      }
      setRecords((prev) =>
        prev.map((r) =>
          r.stationName === renameInfo.oldName ? { ...r, stationName: renameInfo.newName } : r
        )
      );
    }

    if (stationSyncTimerRef.current) clearTimeout(stationSyncTimerRef.current);
    stationSyncTimerRef.current = setTimeout(async () => {
      try {
        await saveStationConfigInFirestore({
          stations: normalizedStations,
          groups: normalizedGroups,
          updatedAt,
        });
      } catch (err) {
        if (isQuotaExceededError(err)) setQuotaExceeded(true);
        showNotification(
          extractFriendlyError(err, 'ไม่สามารถซิงก์การตั้งค่าสถานีขึ้น Firebase ได้'),
          'error'
        );
      }
    }, 500);

    if (renameInfo) {
      showNotification(
        `เปลี่ยนชื่อสถานีเป็น "${renameInfo.newName}" และบันทึกผ่าน Firebase เรียบร้อยแล้ว`,
        'success'
      );
    } else {
      showNotification('บันทึกการตั้งค่าสถานีขึ้น Firebase แล้ว', 'success');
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

      await saveStationConfigInFirestore({
        stations: normalizedStations,
        groups: normalizedGroups,
        updatedAt: Date.now(),
      });
      setLastRefreshed(formatNowTime());
      showNotification('ซิงก์รายการสถานีและกลุ่มขึ้น Firebase เรียบร้อยแล้ว', 'success');
    } catch (err) {
      if (isQuotaExceededError(err)) setQuotaExceeded(true);
      showNotification(extractFriendlyError(err, 'ซิงก์การตั้งค่าขึ้น Firebase ไม่สำเร็จ'), 'error');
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

    try {
      await saveStationConfigInFirestore({
        stations: defaults.stations,
        groups: defaults.groups,
        updatedAt,
      });
    } catch (err) {
      if (isQuotaExceededError(err)) setQuotaExceeded(true);
      showNotification(extractFriendlyError(err, 'รีเซ็ตข้อมูลใน Firebase ไม่สำเร็จ'), 'error');
      return;
    }

    showNotification(
      `รีเซ็ตรายชื่อสถานีกลับเป็นค่าเริ่มต้น (${defaults.stations.length} สถานี) แล้ว`,
      'info'
    );
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col selection:bg-emerald-200 selection:text-emerald-900">
      {/* App Header & Navigation */}
      <Header
        currentTab={currentTab}
        onTabChange={handleTabChange}
        stationCount={stations.length}
        onRefreshFromGoogle={() => handleManualRefresh(true)}
        isRefreshing={isRefreshing}
        lastRefreshed={lastRefreshed}
        quotaExceeded={quotaExceeded}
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
        {/* Non-blocking Free-Tier Quota Notice */}
        {quotaExceeded && (
          <div className="bg-amber-50 border border-amber-300 rounded-2xl px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-amber-950 shadow-2xs">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <p className="font-bold text-amber-900">
                  โควต้าอ่านข้อมูลฟรีประจำวันของ Firebase เต็มชั่วคราว
                </p>
                <p className="text-amber-800 leading-relaxed">
                  ระบบจะรีเซ็ตโควต้าฟรีใหม่อัตโนมัติในวันถัดไป ระหว่างนี้ระบบจะแสดงข้อมูลที่แคชไว้ในเครื่องแทน และคุณยังสามารถลองบันทึกข้อมูลใหม่ได้ตามปกติ
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => handleManualRefresh(true)}
              disabled={isRefreshing}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-semibold shrink-0 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
              <span>ลองเชื่อมต่อใหม่</span>
            </button>
          </div>
        )}

        {/* Active Sheet -> Firebase Migration Progress Banner */}
        {isMigrating && (
          <div className="bg-emerald-50 border border-emerald-200 rounded-2xl px-4 py-3 flex items-center gap-3 text-xs text-emerald-900 font-medium">
            <RefreshCw className="w-4 h-4 text-emerald-600 animate-spin shrink-0" />
            <span>
              กำลังย้ายข้อมูลประวัติทั้งหมด (รายงานสถานการณ์, อ้อยตกหล่น และรายการสถานี) จาก Google Sheet เข้าสู่ Firebase Firestore...
            </span>
          </div>
        )}

        {currentTab === 'record' && (
          <RecordForm
            stations={stations}
            stationGroups={stationGroups}
            onSaveRecord={handleSaveRecord}
            isSyncing={isSyncing}
          />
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
            selectedDate={tableDate}
            onSelectDate={handleSelectTableDate}
            isLoadingDate={isLoadingRecords}
            onDeleteRecord={handleDeleteRecord}
            onUpdateRecord={handleUpdateRecord}
            onSyncAllToGoogle={() => handleManualRefresh(true)}
            onRefreshFromGoogle={() => handleManualRefresh(true)}
            isSyncing={isSyncing}
            isRefreshing={isRefreshing}
            lastRefreshed={lastRefreshed}
            googleConnected={!quotaExceeded}
          />
        )}

        {currentTab === 'dashboard' && (
          <Dashboard
            records={records}
            stations={stations}
            stationGroups={stationGroups}
            fallenCaneRecords={fallenCaneRecords}
            onDeleteFallenCane={handleDeleteFallenCaneRecord}
            onRequestScope={handleDashboardRequestScope}
            onRequestFallenScope={handleDashboardFallenRequestScope}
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
            onMigrateFromSheet={() => runMigrationFromSheet(true)}
            isMigrating={isMigrating}
            migrationStatus={migrationStatus}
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

      {/* Footer */}
      <footer className="border-t border-slate-200/80 bg-white py-4 px-4 text-center text-xs text-slate-500">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2">
          <span>
            ระบบรายงานสถานการณ์สถานีขนถ่ายอ้อย • โรงงานน้ำตาลราชสีมา ปีการผลิต 2569/70 ({stations.length} สถานี)
          </span>
          <span className="text-emerald-700 font-medium">
            Google Firebase Firestore • โหมดประหยัดโควต้าอ่านข้อมูล
          </span>
        </div>
      </footer>
    </div>
  );
}
