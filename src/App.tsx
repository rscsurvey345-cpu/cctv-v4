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
  addDeletedRecordId,
  addDeletedFallenCaneId,
  loadStationItems,
  saveStationItems,
  loadStationGroups,
  saveStationGroups,
  loadStationConfigUpdatedAt,
  saveStationConfigUpdatedAt,
  resetStationsToDefault,
  isStationConfigCustomized,
  DEFAULT_SCRIPT_WEBHOOK_URL,
  TARGET_SPREADSHEET_ID,
} from './lib/storage';
import {
  fetchRecordsFromGoogleSheet,
  mergeRecordsForDate,
  mergeLocalAndCloudFallenCaneRecords,
} from './lib/syncSheet';
import { getCurrentThaiDate, toThaiDateFormatted } from './constants/stations';
import { Header } from './components/Header';
import { RecordForm } from './components/RecordForm';
import { FallenCaneForm } from './components/FallenCaneForm';
import { RecordTable } from './components/RecordTable';
import { Dashboard } from './components/Dashboard';
import { StationSettings } from './components/StationSettings';
import { AppsScriptView } from './components/AppsScriptView';
import { initAuth, googleSignIn, getAccessToken } from './lib/firebase';
import {
  createSugarcaneSheet,
  createDriveFolder,
  createDailyDriveFolder,
  createFallenCaneDailyDriveFolder,
  uploadBase64ImageToDrive,
  appendRecordToSheet,
  getSpreadsheetParentFolderId,
  appendFallenCaneRecordToGoogleSheetDirect,
  fetchFallenCaneRecordsFromGoogleSheetApi,
  deleteRecordFromGoogleSheetDirect,
  saveStationConfigToGoogleSheetDirect,
  fetchStationConfigFromGoogleSheetDirect,
} from './lib/googleApi';
import { User } from 'firebase/auth';
import { FileSpreadsheet, HardDrive, CheckCircle2, AlertCircle } from 'lucide-react';

export default function App() {
  const [currentTab, setCurrentTab] = useState<ViewTab>('record');
  const [records, setRecords] = useState<StationRecord[]>([]);
  const [fallenCaneRecords, setFallenCaneRecords] = useState<FallenCaneRecord[]>([]);
  const [stations, setStations] = useState<StationItem[]>(() => loadStationItems());
  const [stationGroups, setStationGroups] = useState<StationGroup[]>(() => loadStationGroups());
  const [syncConfig, setSyncConfig] = useState<GoogleSyncConfig>(() => loadSyncConfig());
  const [user, setUser] = useState<User | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState<boolean>(false);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [isLoadingTableDate, setIsLoadingTableDate] = useState<boolean>(false);
  const [tableDate, setTableDate] = useState<string>(() => getCurrentThaiDate().dateStr);
  const [lastRefreshed, setLastRefreshed] = useState<string>('');
  const [notification, setNotification] = useState<{
    type: 'success' | 'info' | 'error';
    message: string;
  } | null>(null);

  const localStationWriteUntilRef = useRef<number>(0);
  const stationSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stationVerifyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasAutoSeededStationRef = useRef<boolean>(false);
  const activeFetchDateRef = useRef<string>(getCurrentThaiDate().dateStr);
  const loadedDatesRef = useRef<Set<string>>(new Set());
  const allDatesLoadedRef = useRef<boolean>(false);
  const lastAutoRetryRef = useRef<Map<string, number>>(new Map());

  const showNotification = (
    message: string,
    type: 'success' | 'info' | 'error' = 'success'
  ) => {
    setNotification({ type, message });
    setTimeout(() => setNotification(null), 4500);
  };

  // Pull latest records live from Google Sheets (scoped to today or requested date so table loads fast)
  const refreshFromGoogleSheet = useCallback(
    async (showToast = false, targetDateOverride?: string) => {
      const targetWebhook = syncConfig.scriptWebhookUrl || DEFAULT_SCRIPT_WEBHOOK_URL;
      if (!targetWebhook) return;

      const scopeDate =
        targetDateOverride || activeFetchDateRef.current || getCurrentThaiDate().dateStr;

      setIsRefreshing(true);
      try {
        const res = await fetchRecordsFromGoogleSheet(targetWebhook, { dateStr: scopeDate });
        if (res.success) {
          let pendingRetryRecords: StationRecord[] = [];
          setRecords((prev) => {
            const merged = mergeRecordsForDate(prev, res.records, scopeDate);
            saveRecords(merged);
            const nowMs = Date.now();
            pendingRetryRecords = merged.filter(
              (r) =>
                !r.syncedToGoogleSheet &&
                nowMs - (r.updatedAt || r.createdAt) > 12000 &&
                nowMs - (lastAutoRetryRef.current.get(r.id) || 0) > 30000
            );
            return merged;
          });
          if (pendingRetryRecords.length > 0) {
            for (const recToRetry of pendingRetryRecords) {
              lastAutoRetryRef.current.set(recToRetry.id, Date.now());
              fetch(targetWebhook, {
                method: 'POST',
                headers: { 'Content-Type': 'text/plain;charset=utf-8' },
                body: JSON.stringify({
                  action: 'addRecord',
                  id: recToRetry.id,
                  recordId: recToRetry.id,
                  record: recToRetry,
                }),
                mode: 'no-cors',
              }).catch(() => {});
            }
          }
          if (scopeDate === 'all') {
            allDatesLoadedRef.current = true;
          } else {
            loadedDatesRef.current.add(scopeDate);
          }

          // Authoritatively reconcile fallen cane records against Google Sheet & Google Drive (even if empty [])
          setFallenCaneRecords((prev) => {
            const mergedFallen = mergeLocalAndCloudFallenCaneRecords(
              prev,
              res.fallenCaneRecords || []
            );
            saveFallenCaneRecords(mergedFallen);
            return mergedFallen;
          });

          const localCfgUpdatedAt = loadStationConfigUpdatedAt();
          let latestCloudCfg = res.stationConfig;

          // If signed in with Google, also check Google Sheets API directly for fallen cane & station config
          const token = accessToken || (await getAccessToken());
          if (token) {
            try {
              const directFallen = await fetchFallenCaneRecordsFromGoogleSheetApi(
                token,
                TARGET_SPREADSHEET_ID
              );
              if (directFallen && directFallen.length > 0 && (!res.fallenCaneRecords || res.fallenCaneRecords.length === 0)) {
                setFallenCaneRecords((prev) => {
                  const mergedFallen = mergeLocalAndCloudFallenCaneRecords(prev, directFallen);
                  saveFallenCaneRecords(mergedFallen);
                  return mergedFallen;
                });
              }

              const directCfg = await fetchStationConfigFromGoogleSheetDirect(
                token,
                TARGET_SPREADSHEET_ID
              );
              if (
                directCfg &&
                (!latestCloudCfg || (directCfg.updatedAt || 0) >= (latestCloudCfg.updatedAt || 0))
              ) {
                latestCloudCfg = directCfg;
              }
            } catch (apiErr) {
              console.warn('Direct Google Sheet API check:', apiErr);
            }
          }

          if (
            latestCloudCfg &&
            Array.isArray(latestCloudCfg.stations) &&
            latestCloudCfg.stations.length > 0
          ) {
            hasAutoSeededStationRef.current = true;
            const cloudTs = latestCloudCfg.updatedAt || 0;
            const inLocalWriteGrace = !showToast && Date.now() < localStationWriteUntilRef.current;

            // Cloud Google Sheet is the authoritative single source of truth across all devices
            if (!inLocalWriteGrace) {
              const normalizedStations = [...latestCloudCfg.stations]
                .sort((a, b) => a.order - b.order)
                .map((s, idx) => ({ ...s, order: idx }));
              const normalizedGroups = Array.isArray(latestCloudCfg.groups)
                ? [...latestCloudCfg.groups]
                    .sort((a, b) => a.order - b.order)
                    .map((g, idx) => ({ ...g, order: idx }))
                : [];
              setStations(normalizedStations);
              saveStationItems(normalizedStations);
              setStationGroups(normalizedGroups);
              saveStationGroups(normalizedGroups);
              if (cloudTs > 0) {
                saveStationConfigUpdatedAt(cloudTs);
              }
            }
          } else if (
            !hasAutoSeededStationRef.current &&
            Date.now() >= localStationWriteUntilRef.current
          ) {
            // Cloud has no station config yet: if this device has customized stations/groups, seed Cloud once
            const localStations = loadStationItems();
            const localGroups = loadStationGroups();
            const localTs = loadStationConfigUpdatedAt();
            if (localTs > 0 || isStationConfigCustomized(localStations, localGroups)) {
              hasAutoSeededStationRef.current = true;
              localStationWriteUntilRef.current = Date.now() + 8000;
              const seedPayload = {
                stations: localStations,
                groups: localGroups,
                updatedAt: Date.now(),
              };
              if (token) {
                saveStationConfigToGoogleSheetDirect(
                  token,
                  TARGET_SPREADSHEET_ID,
                  seedPayload
                ).catch((err) => console.warn('Direct seed station config error:', err));
              }
              fetch(targetWebhook, {
                method: 'POST',
                headers: { 'Content-Type': 'text/plain;charset=utf-8' },
                body: JSON.stringify({
                  action: 'saveStationConfig',
                  id: 'station_config_v1',
                  recordId: 'station_config_v1',
                  record: seedPayload,
                }),
                mode: 'no-cors',
              }).catch((err) => console.warn('Seed station config webhook error:', err));
            }
          }

          const now = new Date();
          const timeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')} น.`;
          setLastRefreshed(timeStr);

          if (showToast) {
            const toastText =
              scopeDate === 'all'
                ? `ดึงข้อมูลล่าสุดจาก Google Sheets สำเร็จ (${res.total} รายการ)`
                : `ดึงข้อมูลวันที่ ${toThaiDateFormatted(scopeDate)} สำเร็จ (${res.total} รายการ)`;
            showNotification(toastText, 'success');
          }
        } else if (showToast && !res.success) {
          showNotification(res.message || 'ไม่สามารถดึงข้อมูลได้', 'error');
        }
      } catch (err: any) {
        console.warn('Sync error:', err);
        if (showToast) {
          showNotification('เกิดข้อผิดพลาดในการดึงข้อมูลจาก Google Sheets', 'error');
        }
      } finally {
        setIsRefreshing(false);
      }
    },
    [syncConfig.scriptWebhookUrl, accessToken]
  );

  // Switch selected calendar date in Data Table and load that date's records on demand
  const handleSelectTableDate = useCallback(
    async (nextDate: string) => {
      setTableDate(nextDate);
      activeFetchDateRef.current = nextDate;
      setIsLoadingTableDate(true);
      try {
        await refreshFromGoogleSheet(false, nextDate);
      } finally {
        setIsLoadingTableDate(false);
      }
    },
    [refreshFromGoogleSheet]
  );

  // On-demand loader for Dashboard when user switches date or selects monthly/all-season view
  const handleDashboardRequestScope = useCallback(
    async (scope: { dateStr?: string; loadAll?: boolean }) => {
      if (scope.loadAll) {
        activeFetchDateRef.current = 'all';
        if (!allDatesLoadedRef.current) {
          await refreshFromGoogleSheet(false, 'all');
        }
      } else if (scope.dateStr) {
        activeFetchDateRef.current = scope.dateStr;
        if (!allDatesLoadedRef.current && !loadedDatesRef.current.has(scope.dateStr)) {
          await refreshFromGoogleSheet(false, scope.dateStr);
        }
      }
    },
    [refreshFromGoogleSheet]
  );

  const handleTabChange = (tab: ViewTab) => {
    setCurrentTab(tab);
    if (tab === 'table') {
      activeFetchDateRef.current = tableDate;
      if (!loadedDatesRef.current.has(tableDate)) {
        handleSelectTableDate(tableDate);
      }
    }
  };

  // Initialize records and sync config + fetch live sheet data
  useEffect(() => {
    // 1. Instant load from local storage
    const loaded = loadRecords();
    setRecords(loaded);
    const loadedFallen = loadFallenCaneRecords();
    setFallenCaneRecords(loadedFallen);
    setStations(loadStationItems());
    setStationGroups(loadStationGroups());
    const loadedConfig = loadSyncConfig();
    setSyncConfig(loadedConfig);

    // 2. Fetch live data immediately so mobile and PC show the exact same records
    refreshFromGoogleSheet(false);

    // 3. Periodic background poll every 25 seconds
    const interval = setInterval(() => {
      refreshFromGoogleSheet(false);
    }, 25000);

    // 4. Auto-refresh when tab gains focus (e.g. switching between phone & computer)
    const handleFocus = () => {
      refreshFromGoogleSheet(false);
    };
    window.addEventListener('focus', handleFocus);
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        refreshFromGoogleSheet(false);
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      clearInterval(interval);
      if (stationSyncTimerRef.current) clearTimeout(stationSyncTimerRef.current);
      if (stationVerifyTimerRef.current) clearTimeout(stationVerifyTimerRef.current);
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [refreshFromGoogleSheet]);

  // Listen to Firebase Auth state
  useEffect(() => {
    const unsubscribe = initAuth(
      (currentUser, token) => {
        setUser(currentUser);
        setAccessToken(token);
      },
      () => {
        setUser(null);
        setAccessToken(null);
      }
    );
    return () => unsubscribe();
  }, []);

  // Sync a single record to Google Drive & Google Sheets (parallel uploads)
  const syncRecordToGoogleServices = async (
    rec: StationRecord,
    token: string,
    currentConfig: GoogleSyncConfig
  ): Promise<Partial<StationRecord>> => {
    let scaleDriveLink = '';
    let craneDriveLink = '';
    let updatedConfig = { ...currentConfig };

    try {
      // 1. Ensure Google Drive Root Folder exists (prefer same parent folder as the Spreadsheet)
      let rootFolderId = updatedConfig.driveFolderId;
      if (!rootFolderId) {
        const parentId = await getSpreadsheetParentFolderId(token, TARGET_SPREADSHEET_ID);
        if (parentId && parentId !== 'root') {
          rootFolderId = parentId;
        } else {
          const folderRes = await createDriveFolder(token);
          rootFolderId = folderRes.folderId;
        }
        updatedConfig.driveFolderId = rootFolderId;
        updatedConfig.driveFolderName = 'สถานีขนถ่ายอ้อย_โรงงานน้ำตาลราชสีมา_2569-70';
      }

      // 1.1 Create or get Daily Subfolder under Root Folder
      const dailyFolderName = `วันที่ ${rec.thaiDateFormatted || rec.dateStr}`;
      const dailyFolderRes = await createDailyDriveFolder(token, rootFolderId, dailyFolderName);
      const targetFolderId = dailyFolderRes.folderId;

      // 2. Upload Scale & Crane images in PARALLEL
      const [scaleUpload, craneUpload] = await Promise.all([
        rec.scaleImageUrl && targetFolderId && rec.scaleImageUrl.startsWith('data:image')
          ? uploadBase64ImageToDrive(
              token,
              targetFolderId,
              rec.scaleImageName ||
                `ตาชั่ง_${rec.stationName}_${rec.timeSlot.replace(/[\s\:]/g, '_')}.jpg`,
              rec.scaleImageUrl
            )
          : Promise.resolve(null),
        rec.craneImageUrl && targetFolderId && rec.craneImageUrl.startsWith('data:image')
          ? uploadBase64ImageToDrive(
              token,
              targetFolderId,
              rec.craneImageName ||
                `เครน_${rec.stationName}_${rec.timeSlot.replace(/[\s\:]/g, '_')}.jpg`,
              rec.craneImageUrl
            )
          : Promise.resolve(null),
      ]);

      if (scaleUpload) scaleDriveLink = scaleUpload.webViewLink;
      if (craneUpload) craneDriveLink = craneUpload.webViewLink;

      // 3. Ensure Google Sheet exists
      let sheetId = updatedConfig.spreadsheetId || TARGET_SPREADSHEET_ID;
      if (!sheetId) {
        const sheetRes = await createSugarcaneSheet(token);
        sheetId = sheetRes.spreadsheetId;
        updatedConfig.spreadsheetId = sheetId;
        updatedConfig.spreadsheetName = 'รายงานสถานการณ์สถานีขนถ่ายอ้อย_2569-70';
      }

      // 4. Append to Google Sheet
      let appendedOk = false;
      if (sheetId) {
        appendedOk = await appendRecordToSheet(
          token,
          sheetId,
          rec,
          records.length + 1,
          scaleDriveLink,
          craneDriveLink
        );
      }

      setSyncConfig(updatedConfig);
      saveSyncConfig(updatedConfig);

      return {
        syncedToGoogleSheet: appendedOk,
        ...(scaleDriveLink ? { scaleDriveId: scaleDriveLink, scaleImageUrl: scaleDriveLink } : {}),
        ...(craneDriveLink ? { craneDriveId: craneDriveLink, craneImageUrl: craneDriveLink } : {}),
      };
    } catch (err: any) {
      console.warn('Google direct sync notice:', err);
      return { syncedToGoogleSheet: false };
    }
  };

  // Sync to Google Apps Script Webhook with timeout and retry
  const syncToAppsScriptWebhook = async (
    action: string,
    payload: any,
    options?: { retries?: number; timeoutMs?: number }
  ): Promise<boolean> => {
    const targetWebhook = syncConfig.scriptWebhookUrl || DEFAULT_SCRIPT_WEBHOOK_URL;
    if (!targetWebhook) return false;
    const maxRetries = options?.retries ?? (action === 'addRecord' || action === 'addFallenCaneRecord' ? 1 : 0);
    const timeoutMs = options?.timeoutMs ?? 18000;

    const id = typeof payload === 'string' ? payload : (payload?.id || payload?.recordId);
    const record = typeof payload === 'object' ? payload : { id };
    const bodyStr = JSON.stringify({
      action,
      id: id || (record && record.id) || '',
      recordId: id || (record && record.id) || '',
      record: record || { id: id || '' },
    });

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        await fetch(targetWebhook, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: bodyStr,
          mode: 'no-cors',
          signal: controller.signal,
        });
        clearTimeout(timer);
        return true;
      } catch (err) {
        clearTimeout(timer);
        console.warn(`Apps Script webhook attempt ${attempt + 1} error:`, err);
        if (attempt < maxRetries) {
          await new Promise((r) => setTimeout(r, 800));
        }
      }
    }
    return false;
  };

  // Save new record handler (instant local persistence + non-duplicated fast sync)
  const handleSaveRecord = async (
    newRecordData: Omit<StationRecord, 'id' | 'createdAt' | 'updatedAt'>
  ) => {
    setIsSyncing(true);
    try {
      const id = `REC-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
      let fullRecord: StationRecord = {
        ...newRecordData,
        id,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        syncedToGoogleSheet: false,
      };

      // 1. Immediately persist locally (with syncedToGoogleSheet: false so background polls never wipe it)
      setRecords((prev) => {
        const next = [fullRecord, ...prev];
        saveRecords(next);
        return next;
      });

      // 2. If signed in with Google, upload images in parallel & append directly via Google API
      const currentToken = accessToken || (await getAccessToken());
      if (currentToken) {
        const syncUpdates = await syncRecordToGoogleServices(
          fullRecord,
          currentToken,
          syncConfig
        );
        fullRecord = { ...fullRecord, ...syncUpdates };
        if (syncUpdates.syncedToGoogleSheet) {
          setRecords((prev) => {
            const next = prev.map((r) => (r.id === fullRecord.id ? fullRecord : r));
            saveRecords(next);
            return next;
          });
        }
      }

      // 3. Only call Apps Script webhook if direct OAuth did NOT already save it (prevents double upload!)
      //    Keep syncedToGoogleSheet: false until refreshFromGoogleSheet verifies the row is in Google Sheet.
      let webhookDispatched = false;
      const targetWebhook = syncConfig.scriptWebhookUrl || DEFAULT_SCRIPT_WEBHOOK_URL;
      if (targetWebhook && !fullRecord.syncedToGoogleSheet) {
        webhookDispatched = await syncToAppsScriptWebhook('addRecord', fullRecord);
      }

      if (fullRecord.syncedToGoogleSheet || webhookDispatched) {
        showNotification(`บันทึกข้อมูล ${fullRecord.stationName} และจัดเก็บรูปภาพเรียบร้อยแล้ว`);
      } else {
        showNotification(
          `บันทึก ${fullRecord.stationName} ลงเครื่องแล้ว ระบบจะซิงค์ขึ้น Google Sheet ให้อัตโนมัติ`,
          'info'
        );
      }

      // Verify & replace base64 with Drive links once Apps Script finishes writing
      setTimeout(() => {
        refreshFromGoogleSheet(false, fullRecord.dateStr);
      }, 2800);
      setTimeout(() => {
        refreshFromGoogleSheet(false, fullRecord.dateStr);
      }, 7000);
    } finally {
      setIsSyncing(false);
    }
  };

  // Update existing record handler
  const handleUpdateRecord = (updated: StationRecord) => {
    const newRecords = records.map((r) => (r.id === updated.id ? updated : r));
    setRecords(newRecords);
    saveRecords(newRecords);

    const targetWebhook = syncConfig.scriptWebhookUrl || DEFAULT_SCRIPT_WEBHOOK_URL;
    if (targetWebhook) {
      syncToAppsScriptWebhook('updateRecord', updated);
      setTimeout(() => {
        refreshFromGoogleSheet(false, updated.dateStr);
      }, 2500);
    }

    showNotification(`อัปเดตข้อมูล ${updated.stationName} สำเร็จ`);
  };

  // Delete record handler - permanently removes from sheet, Google Drive, and local state
  const handleDeleteRecord = async (id: string) => {
    const target = records.find((r) => r.id === id);
    addDeletedRecordId(id);
    const newRecords = records.filter((r) => r.id !== id);
    setRecords(newRecords);
    saveRecords(newRecords);

    // 1. Sync delete to Google Apps Script Webhook (including Drive URLs so Apps Script trashes Drive files)
    const targetWebhook = syncConfig.scriptWebhookUrl || DEFAULT_SCRIPT_WEBHOOK_URL;
    if (targetWebhook) {
      await syncToAppsScriptWebhook('deleteRecord', {
        id,
        scaleImageUrl: target?.scaleDriveId || target?.scaleImageUrl,
        craneImageUrl: target?.craneDriveId || target?.craneImageUrl,
      });
    }

    // 2. Direct Google Sheets & Drive API deletion if authenticated
    const currentToken = accessToken || (await getAccessToken());
    if (currentToken) {
      try {
        await deleteRecordFromGoogleSheetDirect(
          currentToken,
          TARGET_SPREADSHEET_ID,
          id,
          'ข้อมูลสถานการณ์ขนถ่าย',
          [target?.scaleDriveId, target?.scaleImageUrl, target?.craneDriveId, target?.craneImageUrl]
        );
      } catch (sheetApiErr) {
        console.warn('Direct Google Sheet API delete record:', sheetApiErr);
      }
    }

    showNotification(
      `ลบข้อมูล ${target ? target.stationName : ''} และรูปภาพใน Google Drive เรียบร้อยแล้ว`,
      'info'
    );

    // Delayed refresh to ensure cloud state is aligned without reviving deleted row
    setTimeout(() => {
      refreshFromGoogleSheet(false, target?.dateStr || tableDate);
    }, 2500);
  };

  // Save Fallen Sugarcane Record handler
  const handleSaveFallenCaneRecord = async (
    recordData: Omit<FallenCaneRecord, 'id' | 'createdAt' | 'updatedAt'>
  ) => {
    setIsSyncing(true);
    try {
      const id = `FALLEN-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
      let fullRecord: FallenCaneRecord = {
        ...recordData,
        id,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        syncedToGoogleSheet: false,
      };

      let uploadedDriveUrl = '';

      // 1. Direct Google Workspace sync (if user is signed in with Google)
      const currentToken = accessToken || (await getAccessToken());
      if (currentToken) {
        try {
          const sheetParentFolderId = await getSpreadsheetParentFolderId(
            currentToken,
            TARGET_SPREADSHEET_ID
          );

          if (fullRecord.imageUrl && fullRecord.imageUrl.startsWith('data:image')) {
            const dailyFolderName = `วันที่ ${fullRecord.thaiDateFormatted || fullRecord.dateStr}`;
            const dailyFolder = await createFallenCaneDailyDriveFolder(
              currentToken,
              sheetParentFolderId,
              dailyFolderName
            );
            const fileName =
              fullRecord.imageName ||
              `อ้อยตกหล่น_${fullRecord.stationName.replace(/[\s\/]/g, '_')}_${id}.jpg`;
            const uploadRes = await uploadBase64ImageToDrive(
              currentToken,
              dailyFolder.folderId,
              fileName,
              fullRecord.imageUrl
            );
            uploadedDriveUrl = uploadRes.webViewLink;
            fullRecord.driveUrl = uploadedDriveUrl;
          }

          await appendFallenCaneRecordToGoogleSheetDirect(
            currentToken,
            TARGET_SPREADSHEET_ID,
            fullRecord,
            uploadedDriveUrl
          );
          fullRecord.syncedToGoogleSheet = true;
        } catch (driveErr) {
          console.warn('Direct Google API save notice:', driveErr);
        }
      }

      // 2. Sync to Apps Script webhook only if direct OAuth didn't already write it
      const targetWebhook = syncConfig.scriptWebhookUrl || DEFAULT_SCRIPT_WEBHOOK_URL;
      if (targetWebhook && !fullRecord.syncedToGoogleSheet) {
        await syncToAppsScriptWebhook('addFallenCaneRecord', {
          ...fullRecord,
          imageUrl: uploadedDriveUrl || fullRecord.imageUrl,
        });
      }

      // Pull verified record back in background without stalling the Save button
      setTimeout(() => {
        refreshFromGoogleSheet(false);
      }, 1200);
      setTimeout(() => {
        refreshFromGoogleSheet(false);
      }, 4000);

      showNotification(
        `บันทึกรายงานอ้อยตกหล่น (${fullRecord.stationName}) ลง Google Sheet และ Google Drive เรียบร้อยแล้ว`,
        'success'
      );
    } finally {
      setIsSyncing(false);
    }
  };

  // Delete Fallen Sugarcane Record handler (removes from Google Sheet AND Google Drive)
  const handleDeleteFallenCaneRecord = async (id: string) => {
    const target = fallenCaneRecords.find((r) => r.id === id);
    addDeletedFallenCaneId(id);
    const newRecords = fallenCaneRecords.filter((r) => r.id !== id);
    setFallenCaneRecords(newRecords);
    saveFallenCaneRecords(newRecords);

    // 1. Sync delete to Google Apps Script Webhook (including Drive URL so Apps Script trashes the Drive file)
    const targetWebhook = syncConfig.scriptWebhookUrl || DEFAULT_SCRIPT_WEBHOOK_URL;
    if (targetWebhook) {
      await syncToAppsScriptWebhook('deleteFallenCaneRecord', {
        id,
        imageUrl: target?.imageUrl,
        driveUrl: target?.driveUrl,
      });
    }

    // 2. Direct Google Sheets & Drive API deletion if authenticated
    const currentToken = accessToken || (await getAccessToken());
    if (currentToken) {
      try {
        await deleteRecordFromGoogleSheetDirect(
          currentToken,
          TARGET_SPREADSHEET_ID,
          id,
          'รายงานอ้อยตกหล่น',
          [target?.driveUrl, target?.imageUrl]
        );
      } catch (sheetApiErr) {
        console.warn('Direct Google Sheet API delete fallen cane record:', sheetApiErr);
      }
    }

    showNotification(
      `ลบรายงานอ้อยตกหล่น ${target ? target.stationName : ''} และรูปภาพใน Google Drive เรียบร้อยแล้ว`,
      'info'
    );

    setTimeout(() => {
      refreshFromGoogleSheet(false);
    }, 2500);
  };

  // Batch sync all unsynced records to Google
  const handleSyncAllToGoogle = async () => {
    setIsSyncing(true);
    try {
      const targetWebhook = syncConfig.scriptWebhookUrl || DEFAULT_SCRIPT_WEBHOOK_URL;
      // 1. If Apps Script Webhook is configured, sync directly via webhook
      if (targetWebhook) {
        const updatedList = [...records];
        let syncedCount = 0;

        for (let i = 0; i < updatedList.length; i++) {
          if (!updatedList[i].syncedToGoogleSheet) {
            await syncToAppsScriptWebhook('addRecord', updatedList[i]);
            updatedList[i] = {
              ...updatedList[i],
              syncedToGoogleSheet: true,
            };
            syncedCount++;
          }
        }

        setRecords(updatedList);
        saveRecords(updatedList);
        showNotification(
          syncedCount > 0
            ? `ซิงค์ข้อมูล ${syncedCount} รายการไปยัง Google Sheets และ Google Drive เรียบร้อยแล้ว`
            : 'ข้อมูลทั้งหมดซิงค์กับ Google Sheets เรียบร้อยแล้ว'
        );
        return;
      }

      // 2. Direct Google OAuth flow if no webhook configured
      const token = accessToken || (await getAccessToken());
      if (!token) {
        try {
          const result = await googleSignIn();
          if (!result?.accessToken) {
            alert('กรุณาเข้าสู่ระบบ Google หรือตั้งค่า Google Apps Script Webhook');
            return;
          }
        } catch (e: any) {
          alert('เกิดข้อผิดพลาดในการเข้าสู่ระบบ Google');
          return;
        }
      }

      const activeToken = accessToken || (await getAccessToken())!;
      const updatedList = [...records];

      for (let i = 0; i < updatedList.length; i++) {
        if (!updatedList[i].syncedToGoogleSheet) {
          const syncRes = await syncRecordToGoogleServices(
            updatedList[i],
            activeToken,
            syncConfig
          );
          updatedList[i] = { ...updatedList[i], ...syncRes };
        }
      }

      setRecords(updatedList);
      saveRecords(updatedList);
      showNotification('ซิงค์ข้อมูลทั้งหมดลงใน Google Sheets สำเร็จเรียบร้อย');
    } catch (err: any) {
      alert('เกิดข้อผิดพลาดในการซิงค์: ' + (err.message || err));
    } finally {
      setIsSyncing(false);
    }
  };

  const handleSaveSyncConfig = (cfg: GoogleSyncConfig) => {
    setSyncConfig(cfg);
    saveSyncConfig(cfg);
    showNotification('บันทึกการตั้งค่าการเชื่อมต่อแล้ว');
  };

  // Update stations & groups configuration and sync across all devices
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

    localStationWriteUntilRef.current = Date.now() + 8000;
    hasAutoSeededStationRef.current = true;

    setStations(normalizedStations);
    saveStationItems(normalizedStations);
    setStationGroups(normalizedGroups);
    saveStationGroups(normalizedGroups);
    saveStationConfigUpdatedAt(updatedAt);

    const targetWebhook = syncConfig.scriptWebhookUrl || DEFAULT_SCRIPT_WEBHOOK_URL;

    if (renameInfo?.updateRecords && renameInfo.oldName !== renameInfo.newName) {
      const updatedRecordsList: StationRecord[] = [];
      setRecords((prev) => {
        const next = prev.map((r) => {
          if (r.stationName === renameInfo.oldName) {
            const updatedRec = {
              ...r,
              stationName: renameInfo.newName,
              updatedAt: Date.now(),
            };
            updatedRecordsList.push(updatedRec);
            return updatedRec;
          }
          return r;
        });
        saveRecords(next);
        return next;
      });

      setFallenCaneRecords((prev) => {
        const next = prev.map((r) =>
          r.stationName === renameInfo.oldName
            ? { ...r, stationName: renameInfo.newName, updatedAt: Date.now() }
            : r
        );
        saveFallenCaneRecords(next);
        return next;
      });

      if (targetWebhook && updatedRecordsList.length > 0) {
        for (const rec of updatedRecordsList) {
          syncToAppsScriptWebhook('updateRecord', rec);
        }
      }
    }

    const configPayload = {
      stations: normalizedStations,
      groups: normalizedGroups,
      updatedAt,
    };

    if (stationSyncTimerRef.current) clearTimeout(stationSyncTimerRef.current);
    if (stationVerifyTimerRef.current) clearTimeout(stationVerifyTimerRef.current);

    // Debounce Cloud writes so rapid reordering/edits coalesce into one authoritative snapshot
    stationSyncTimerRef.current = setTimeout(async () => {
      try {
        const currentToken = accessToken || (await getAccessToken());
        if (currentToken) {
          await saveStationConfigToGoogleSheetDirect(
            currentToken,
            TARGET_SPREADSHEET_ID,
            configPayload
          );
        }
        if (targetWebhook) {
          await syncToAppsScriptWebhook('saveStationConfig', configPayload);
        }
      } finally {
        localStationWriteUntilRef.current = Date.now() + 1800;
        stationVerifyTimerRef.current = setTimeout(() => {
          refreshFromGoogleSheet(false);
        }, 2200);
      }
    }, 350);

    if (renameInfo) {
      showNotification(
        `เปลี่ยนชื่อสถานีเป็น "${renameInfo.newName}" และซิงก์ข้อมูลเรียบร้อยแล้ว`,
        'success'
      );
    } else {
      showNotification('บันทึกและซิงก์การตั้งค่าสถานีขนถ่ายไปยังทุกอุปกรณ์แล้ว', 'success');
    }
  };

  // Explicit push current station settings to Cloud
  const handlePushStationConfigToCloud = async () => {
    setIsSyncing(true);
    try {
      if (stationSyncTimerRef.current) clearTimeout(stationSyncTimerRef.current);
      if (stationVerifyTimerRef.current) clearTimeout(stationVerifyTimerRef.current);

      const normalizedStations = [...stations]
        .sort((a, b) => a.order - b.order)
        .map((s, idx) => ({ ...s, order: idx }));
      const normalizedGroups = [...stationGroups]
        .sort((a, b) => a.order - b.order)
        .map((g, idx) => ({ ...g, order: idx }));
      const updatedAt = Date.now();

      localStationWriteUntilRef.current = Date.now() + 8000;
      hasAutoSeededStationRef.current = true;
      saveStationItems(normalizedStations);
      saveStationGroups(normalizedGroups);
      saveStationConfigUpdatedAt(updatedAt);

      const configPayload = {
        stations: normalizedStations,
        groups: normalizedGroups,
        updatedAt,
      };
      const currentToken = accessToken || (await getAccessToken());
      if (currentToken) {
        await saveStationConfigToGoogleSheetDirect(
          currentToken,
          TARGET_SPREADSHEET_ID,
          configPayload
        );
      }
      const targetWebhook = syncConfig.scriptWebhookUrl || DEFAULT_SCRIPT_WEBHOOK_URL;
      if (targetWebhook) {
        await syncToAppsScriptWebhook('saveStationConfig', configPayload);
      }

      await new Promise((resolve) => setTimeout(resolve, 1500));
      localStationWriteUntilRef.current = 0;
      await refreshFromGoogleSheet(false);
      showNotification('ซิงค์รายการสถานีและกลุ่มขึ้น Google Sheet สำหรับทุกอุปกรณ์เรียบร้อยแล้ว', 'success');
    } finally {
      setIsSyncing(false);
    }
  };

  // Reset stations back to default 43 stations
  const handleResetStationsDefault = async () => {
    if (stationSyncTimerRef.current) clearTimeout(stationSyncTimerRef.current);
    if (stationVerifyTimerRef.current) clearTimeout(stationVerifyTimerRef.current);

    localStationWriteUntilRef.current = Date.now() + 8000;
    hasAutoSeededStationRef.current = true;

    const defaults = resetStationsToDefault();
    const updatedAt = Date.now();
    saveStationConfigUpdatedAt(updatedAt);
    setStations(defaults.stations);
    setStationGroups(defaults.groups);

    const configPayload = {
      stations: defaults.stations,
      groups: defaults.groups,
      updatedAt,
    };

    const currentToken = accessToken || (await getAccessToken());
    if (currentToken) {
      await saveStationConfigToGoogleSheetDirect(currentToken, TARGET_SPREADSHEET_ID, configPayload);
    }

    const targetWebhook = syncConfig.scriptWebhookUrl || DEFAULT_SCRIPT_WEBHOOK_URL;
    if (targetWebhook) {
      await syncToAppsScriptWebhook('saveStationConfig', configPayload);
    }

    stationVerifyTimerRef.current = setTimeout(() => {
      localStationWriteUntilRef.current = 0;
      refreshFromGoogleSheet(false);
    }, 2200);

    showNotification(`รีเซ็ตรายชื่อสถานีกลับเป็นค่าเริ่มต้น (${defaults.stations.length} สถานี) แล้ว`, 'info');
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col selection:bg-emerald-200 selection:text-emerald-900">
      {/* App Header & Navigation */}
      <Header
        currentTab={currentTab}
        onTabChange={handleTabChange}
        user={user}
        isLoggingIn={isLoggingIn}
        fallenCaneCount={fallenCaneRecords.length}
        stationCount={stations.length}
        syncStatus={{
          sheetConnected: !!syncConfig.spreadsheetId || !!syncConfig.scriptWebhookUrl,
          driveConnected: !!syncConfig.driveFolderId || !!syncConfig.scriptWebhookUrl,
        }}
        onRefreshFromGoogle={() =>
          refreshFromGoogleSheet(
            true,
            currentTab === 'table' ? tableDate : activeFetchDateRef.current
          )
        }
        isRefreshing={isRefreshing}
        lastRefreshed={lastRefreshed}
      />

      {/* Global Toast Notification */}
      {notification && (
        <div className="fixed bottom-5 right-5 z-50 animate-in slide-in-from-bottom-3 duration-200">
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
      <main className="flex-1 max-w-7xl w-full mx-auto p-4 sm:p-6 lg:p-8">
        {currentTab === 'record' && (
          <RecordForm
            stations={stations}
            stationGroups={stationGroups}
            onSaveRecord={handleSaveRecord}
            isSyncing={isSyncing}
            userEmail={user?.email}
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
            userEmail={user?.email}
          />
        )}

        {currentTab === 'table' && (
          <RecordTable
            records={records}
            stations={stations}
            stationGroups={stationGroups}
            selectedDate={tableDate}
            onSelectDate={handleSelectTableDate}
            isLoadingDate={isLoadingTableDate}
            onDeleteRecord={handleDeleteRecord}
            onUpdateRecord={handleUpdateRecord}
            onSyncAllToGoogle={handleSyncAllToGoogle}
            onRefreshFromGoogle={() => refreshFromGoogleSheet(true, tableDate)}
            isSyncing={isSyncing}
            isRefreshing={isRefreshing}
            lastRefreshed={lastRefreshed}
            googleConnected={!!user || !!syncConfig.scriptWebhookUrl}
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
            onPullFromCloud={() => refreshFromGoogleSheet(true)}
            isSyncing={isSyncing}
            isRefreshing={isRefreshing}
            lastRefreshed={lastRefreshed}
            googleUserEmail={user?.email}
          />
        )}

        {currentTab === 'appsscript' && (
          <AppsScriptView
            syncConfig={syncConfig}
            onSaveSyncConfig={handleSaveSyncConfig}
            googleUserEmail={user?.email}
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
            เชื่อมต่อ Google Sheets & Google Drive อัตโนมัติ
          </span>
        </div>
      </footer>
    </div>
  );
}
