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
  saveRecords,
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
  createStationRecordInFirestore,
  updateStationRecordInFirestore,
  deleteStationRecordInFirestore,
  createFallenCaneRecordInFirestore,
  deleteFallenCaneRecordInFirestore,
  saveStationConfigInFirestore,
  subscribeStationRecordsScope,
  subscribeFallenCaneRecords,
  subscribeStationConfig,
  getMigrationMeta,
} from './lib/firestoreDb';
import { migrateAllFromGoogleSheetToFirebase } from './lib/migration';
import { CheckCircle2, AlertCircle, RefreshCw } from 'lucide-react';

function extractFriendlyError(err: unknown, fallback: string): string {
  if (!err) return fallback;
  const raw = err instanceof Error ? err.message : String(err);
  try {
    const parsed = JSON.parse(raw);
    if (parsed && parsed.error) {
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
  const [currentTab, setCurrentTab] = useState<ViewTab>('record');
  const [records, setRecords] = useState<StationRecord[]>([]);
  const [fallenCaneRecords, setFallenCaneRecords] = useState<FallenCaneRecord[]>([]);
  const [stations, setStations] = useState<StationItem[]>(() => loadStationItems());
  const [stationGroups, setStationGroups] = useState<StationGroup[]>(() => loadStationGroups());
  const [syncConfig, setSyncConfig] = useState<GoogleSyncConfig>(() => loadSyncConfig());

  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [isLoadingTableDate, setIsLoadingTableDate] = useState<boolean>(false);
  const [tableDate, setTableDate] = useState<string>(() => getCurrentThaiDate().dateStr);
  const [recordScope, setRecordScope] = useState<{ dateStr?: string; loadAll?: boolean }>(() => ({
    dateStr: getCurrentThaiDate().dateStr,
  }));
  const [lastRefreshed, setLastRefreshed] = useState<string>('');
  const [isMigrating, setIsMigrating] = useState<boolean>(false);
  const [migrationStatus, setMigrationStatus] = useState<{
    migratedAt: number;
    recordsMigrated: number;
    fallenCaneMigrated: number;
  } | null>(null);
  const [fatalError, setFatalError] = useState<Error | null>(null);
  const [notification, setNotification] = useState<{
    type: 'success' | 'info' | 'error';
    message: string;
  } | null>(null);

  const hasCheckedMigrationRef = useRef<boolean>(false);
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

  // 1. Google Sheet -> Firebase Migration (automatic once + manual trigger)
  const runMigrationFromSheet = useCallback(
    async (force = false) => {
      setIsMigrating(true);
      try {
        const result = await migrateAllFromGoogleSheetToFirebase({
          webhookUrl: syncConfig.scriptWebhookUrl,
          force,
        });

        const latestMeta = await getMigrationMeta();
        if (latestMeta) {
          setMigrationStatus({
            migratedAt: latestMeta.migratedAt,
            recordsMigrated: latestMeta.recordsMigrated,
            fallenCaneMigrated: latestMeta.fallenCaneMigrated,
          });
        }

        if (force || result.recordsMigrated > 0 || result.fallenCaneMigrated > 0) {
          if (result.success) {
            showNotification(result.message, 'success');
          } else {
            showNotification(result.message, 'error');
          }
        }
      } catch (err) {
        if (force) {
          showNotification(
            extractFriendlyError(err, 'เกิดข้อผิดพลาดในการย้ายข้อมูลเข้า Firebase'),
            'error'
          );
        }
      } finally {
        setIsMigrating(false);
      }
    },
    [syncConfig.scriptWebhookUrl, showNotification]
  );

  // 2. Check migration status on first boot without requiring any login
  useEffect(() => {
    if (hasCheckedMigrationRef.current) return;
    hasCheckedMigrationRef.current = true;

    let cancelled = false;
    (async () => {
      const meta = await getMigrationMeta();
      if (cancelled) return;
      if (meta && meta.migratedAt > 0) {
        setMigrationStatus({
          migratedAt: meta.migratedAt,
          recordsMigrated: meta.recordsMigrated,
          fallenCaneMigrated: meta.fallenCaneMigrated,
        });
      } else {
        await runMigrationFromSheet(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [runMigrationFromSheet]);

  // 3. Realtime subscription: Shared Station & Group Config
  useEffect(() => {
    const unsubscribe = subscribeStationConfig(
      (cfg) => {
        if (!cfg) return;
        if (Array.isArray(cfg.stations) && cfg.stations.length > 0) {
          const normalizedStations = [...cfg.stations]
            .sort((a, b) => a.order - b.order)
            .map((s, idx) => ({ ...s, order: idx }));
          setStations(normalizedStations);
          saveStationItems(normalizedStations);
        }
        if (Array.isArray(cfg.groups)) {
          const normalizedGroups = [...cfg.groups]
            .sort((a, b) => a.order - b.order)
            .map((g, idx) => ({ ...g, order: idx }));
          setStationGroups(normalizedGroups);
          saveStationGroups(normalizedGroups);
        }
        if (cfg.updatedAt > 0) {
          saveStationConfigUpdatedAt(cfg.updatedAt);
        }
        setLastRefreshed(formatNowTime());
      },
      (err) => {
        setFatalError(err);
      }
    );

    return () => unsubscribe();
  }, []);

  // 4. Realtime subscription: Fallen Cane Records
  useEffect(() => {
    const unsubscribe = subscribeFallenCaneRecords(
      (list) => {
        setFallenCaneRecords(list);
        saveFallenCaneRecords(list);
        setLastRefreshed(formatNowTime());
      },
      (err) => {
        setFatalError(err);
      }
    );

    return () => unsubscribe();
  }, []);

  // 5. Realtime subscription: Station Operational Records (scoped by active date or Dashboard all-period)
  useEffect(() => {
    setIsLoadingTableDate(true);
    const unsubscribe = subscribeStationRecordsScope(
      recordScope,
      (list) => {
        setRecords(list);
        saveRecords(list);
        setIsLoadingTableDate(false);
        setIsRefreshing(false);
        setLastRefreshed(formatNowTime());
      },
      (err) => {
        setIsLoadingTableDate(false);
        setIsRefreshing(false);
        setFatalError(err);
      }
    );

    return () => unsubscribe();
  }, [recordScope]);

  // Scope handlers for Table & Dashboard
  const handleSelectTableDate = useCallback((nextDate: string) => {
    setTableDate(nextDate);
    setRecordScope({ dateStr: nextDate });
  }, []);

  const handleDashboardRequestScope = useCallback(
    (scope: { dateStr?: string; loadAll?: boolean }) => {
      if (scope.loadAll) {
        setRecordScope((prev) => (prev.loadAll ? prev : { loadAll: true }));
      } else if (scope.dateStr) {
        setRecordScope((prev) =>
          !prev.loadAll && prev.dateStr === scope.dateStr ? prev : { dateStr: scope.dateStr }
        );
      }
    },
    []
  );

  const handleTabChange = (tab: ViewTab) => {
    setCurrentTab(tab);
    if (tab === 'table') {
      setRecordScope({ dateStr: tableDate });
    }
  };

  const handleManualRefresh = async (showToast = true) => {
    setIsRefreshing(true);
    setRecordScope((prev) => ({ ...prev }));
    setTimeout(() => {
      setIsRefreshing(false);
      setLastRefreshed(formatNowTime());
      if (showToast) {
        showNotification('ซิงค์ข้อมูลล่าสุดจาก Firebase Firestore เรียบร้อยแล้ว', 'success');
      }
    }, 500);
  };

  // --- CRUD Handlers (Direct to Firebase Firestore) ---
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

      if (tableDate === fullRecord.dateStr) {
        setRecordScope((prev) => (prev.loadAll ? prev : { dateStr: fullRecord.dateStr }));
      }

      showNotification(`บันทึกข้อมูล ${fullRecord.stationName} ลง Firebase เรียบร้อยแล้ว`, 'success');
    } catch (err) {
      showNotification(
        extractFriendlyError(err, 'ไม่สามารถบันทึกข้อมูลลง Firebase ได้'),
        'error'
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
        syncedToGoogleSheet: true,
      };
      await updateStationRecordInFirestore(nextRec);
      showNotification(`อัปเดตข้อมูล ${updated.stationName} ใน Firebase เรียบร้อยแล้ว`, 'success');
    } catch (err) {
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
      showNotification(
        `ลบข้อมูล ${target ? target.stationName : ''} ออกจาก Firebase เรียบร้อยแล้ว`,
        'info'
      );
    } catch (err) {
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
      showNotification(
        `บันทึกรายงานอ้อยตกหล่น (${fullRecord.stationName}) ลง Firebase เรียบร้อยแล้ว`,
        'success'
      );
    } catch (err) {
      showNotification(
        extractFriendlyError(err, 'ไม่สามารถบันทึกรายงานอ้อยตกหล่นลง Firebase ได้'),
        'error'
      );
    } finally {
      setIsSyncing(false);
    }
  };

  const handleDeleteFallenCaneRecord = async (id: string) => {
    const target = fallenCaneRecords.find((r) => r.id === id);
    try {
      await deleteFallenCaneRecordInFirestore(id);
      showNotification(
        `ลบรายงานอ้อยตกหล่น ${target ? target.stationName : ''} ออกจาก Firebase เรียบร้อยแล้ว`,
        'info'
      );
    } catch (err) {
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

  // --- Station & Group Config Handlers (Direct Firebase Realtime) ---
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
        showNotification(
          extractFriendlyError(err, 'ไม่สามารถซิงก์การตั้งค่าสถานีขึ้น Firebase ได้'),
          'error'
        );
      }
    }, 250);

    if (renameInfo) {
      showNotification(
        `เปลี่ยนชื่อสถานีเป็น "${renameInfo.newName}" และซิงก์ผ่าน Firebase เรียบร้อยแล้ว`,
        'success'
      );
    } else {
      showNotification('บันทึกและซิงก์การตั้งค่าสถานีผ่าน Firebase แล้ว', 'success');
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
      showNotification('ซิงก์รายการสถานีและกลุ่มขึ้น Firebase เรียบร้อยแล้ว', 'success');
    } catch (err) {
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
      showNotification(extractFriendlyError(err, 'รีเซ็ตข้อมูลใน Firebase ไม่สำเร็จ'), 'error');
      return;
    }

    showNotification(`รีเซ็ตรายชื่อสถานีกลับเป็นค่าเริ่มต้น (${defaults.stations.length} สถานี) แล้ว`, 'info');
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col selection:bg-emerald-200 selection:text-emerald-900">
      {/* App Header & Navigation */}
      <Header
        currentTab={currentTab}
        onTabChange={handleTabChange}
        fallenCaneCount={fallenCaneRecords.length}
        stationCount={stations.length}
        onRefreshFromGoogle={() => handleManualRefresh(true)}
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
      <main className="flex-1 max-w-7xl w-full mx-auto p-4 sm:p-6 lg:p-8 space-y-5">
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
            onSyncAllToGoogle={() => handleManualRefresh(true)}
            onRefreshFromGoogle={() => handleManualRefresh(true)}
            isSyncing={isSyncing}
            isRefreshing={isRefreshing}
            lastRefreshed={lastRefreshed}
            googleConnected={true}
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
            onPullFromCloud={() => handleManualRefresh(true)}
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
            เชื่อมต่อฐานข้อมูล Google Firebase Firestore โดยตรง
          </span>
        </div>
      </footer>
    </div>
  );
}
