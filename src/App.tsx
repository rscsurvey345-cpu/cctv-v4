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
import { initAuth, googleSignIn } from './lib/firebase';
import {
  isAdminUser,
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
import { User } from 'firebase/auth';
import {
  CheckCircle2,
  AlertCircle,
  LogIn,
  Flame,
  RefreshCw,
} from 'lucide-react';

function extractFriendlyError(err: unknown, fallback: string): string {
  if (!err) return fallback;
  const raw = err instanceof Error ? err.message : String(err);
  try {
    const parsed = JSON.parse(raw);
    if (parsed && parsed.error) {
      if (String(parsed.error).includes('Missing or insufficient permissions')) {
        return `บัญชี ${parsed.authInfo?.email || 'ปัจจุบัน'} ยังไม่มีสิทธิ์เข้าถึงหรือแก้ไขข้อมูลส่วนนี้ กรุณาติดต่อผู้ดูแลระบบ`;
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
  const [authorizedEmails, setAuthorizedEmails] = useState<string[]>([]);
  const [syncConfig, setSyncConfig] = useState<GoogleSyncConfig>(() => loadSyncConfig());

  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState<boolean>(false);
  const [isLoggingIn, setIsLoggingIn] = useState<boolean>(false);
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

  const authorizedEmailsRef = useRef<string[]>([]);
  const hasCheckedMigrationRef = useRef<string | null>(null);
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

  // 1. Listen to Firebase Auth state
  useEffect(() => {
    const unsubscribe = initAuth(
      (currentUser) => {
        setUser(currentUser);
        setAuthReady(true);
      },
      () => {
        setUser(null);
        setAuthReady(true);
        hasCheckedMigrationRef.current = null;
        setRecords([]);
        setFallenCaneRecords([]);
      }
    );
    return () => {
      unsubscribe();
      if (stationSyncTimerRef.current) clearTimeout(stationSyncTimerRef.current);
      if (notifyTimerRef.current) clearTimeout(notifyTimerRef.current);
    };
  }, []);

  const handleSignInPrompt = useCallback(async () => {
    setIsLoggingIn(true);
    try {
      await googleSignIn();
      showNotification('เข้าสู่ระบบ Google และเชื่อมต่อ Firebase สำเร็จ', 'success');
    } catch (err: any) {
      const code = err?.code || '';
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        showNotification('ยกเลิกการเข้าสู่ระบบ Google', 'info');
      } else {
        showNotification(
          'ไม่สามารถเข้าสู่ระบบ Google ได้ กรุณาอนุญาตป๊อปอัปแล้วลองใหม่อีกครั้ง',
          'error'
        );
      }
    } finally {
      setIsLoggingIn(false);
    }
  }, [showNotification]);

  // 2. Manual & Automatic Google Sheet -> Firebase Migration
  const runMigrationFromSheet = useCallback(
    async (activeUser: User, force = false) => {
      setIsMigrating(true);
      try {
        const result = await migrateAllFromGoogleSheetToFirebase(activeUser, {
          webhookUrl: syncConfig.scriptWebhookUrl,
          authorizedEmails: authorizedEmailsRef.current,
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

        if (result.success) {
          showNotification(result.message, 'success');
        } else {
          showNotification(result.message, 'error');
        }
      } catch (err) {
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

  // 3. Check migration status & auto-migrate existing Google Sheet data on first admin sign-in
  useEffect(() => {
    if (!authReady || !user) return;
    if (hasCheckedMigrationRef.current === user.uid) return;
    hasCheckedMigrationRef.current = user.uid;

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
      } else if (isAdminUser(user)) {
        await runMigrationFromSheet(user, false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [authReady, user, runMigrationFromSheet]);

  // 4. Realtime subscription: Shared Station & Group Config + Authorized Team Emails
  useEffect(() => {
    if (!authReady || !user) return;

    const unsubscribe = subscribeStationConfig(
      user,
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
        const safeEmails = Array.isArray(cfg.authorizedEmails) ? cfg.authorizedEmails : [];
        authorizedEmailsRef.current = safeEmails;
        setAuthorizedEmails(safeEmails);
        setLastRefreshed(formatNowTime());
      },
      (err) => {
        setFatalError(err);
      }
    );

    return () => unsubscribe();
  }, [authReady, user]);

  // 5. Realtime subscription: Fallen Cane Records
  useEffect(() => {
    if (!authReady || !user) return;

    const unsubscribe = subscribeFallenCaneRecords(
      user,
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
  }, [authReady, user]);

  // 6. Realtime subscription: Station Operational Records (scoped by active date or Dashboard all-period)
  useEffect(() => {
    if (!authReady || !user) return;

    setIsLoadingTableDate(true);
    const unsubscribe = subscribeStationRecordsScope(
      user,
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
  }, [authReady, user, recordScope]);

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
    if (!user) {
      showNotification('กรุณาเข้าสู่ระบบ Google เพื่อเชื่อมต่อ Firebase Firestore', 'info');
      return;
    }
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

  const ensureAuthenticatedUser = async (): Promise<User | null> => {
    if (user) return user;
    showNotification('กรุณาเข้าสู่ระบบ Google ก่อนบันทึกข้อมูลลง Firebase', 'info');
    return null;
  };

  // --- CRUD Handlers (Firebase Firestore) ---
  const handleSaveRecord = async (
    newRecordData: Omit<StationRecord, 'id' | 'createdAt' | 'updatedAt'>
  ) => {
    const activeUser = await ensureAuthenticatedUser();
    if (!activeUser) return;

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

      await createStationRecordInFirestore(fullRecord, activeUser, authorizedEmailsRef.current);

      // Ensure active scope shows this date if user immediately views table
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
    const activeUser = await ensureAuthenticatedUser();
    if (!activeUser) return;

    setIsSyncing(true);
    try {
      const nextRec: StationRecord = {
        ...updated,
        updatedAt: Date.now(),
        syncedToGoogleSheet: true,
      };
      await updateStationRecordInFirestore(nextRec, activeUser, authorizedEmailsRef.current);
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
    const activeUser = await ensureAuthenticatedUser();
    if (!activeUser) return;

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
    const activeUser = await ensureAuthenticatedUser();
    if (!activeUser) return;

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
      await createFallenCaneRecordInFirestore(fullRecord, activeUser, authorizedEmailsRef.current);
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
    const activeUser = await ensureAuthenticatedUser();
    if (!activeUser) return;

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

  // --- Station & Group Config Handlers (Firebase Realtime) ---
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

    if (!user) {
      showNotification('บันทึกไว้ในเครื่องแล้ว กรุณาเข้าสู่ระบบ Google เพื่อซิงก์ขึ้น Firebase', 'info');
      return;
    }

    if (renameInfo?.updateRecords && renameInfo.oldName !== renameInfo.newName) {
      const affected = records.filter((r) => r.stationName === renameInfo.oldName);
      for (const rec of affected) {
        await updateStationRecordInFirestore(
          { ...rec, stationName: renameInfo.newName, updatedAt: Date.now() },
          user,
          authorizedEmailsRef.current
        ).catch(() => {});
      }
    }

    if (stationSyncTimerRef.current) clearTimeout(stationSyncTimerRef.current);
    stationSyncTimerRef.current = setTimeout(async () => {
      try {
        await saveStationConfigInFirestore(
          {
            stations: normalizedStations,
            groups: normalizedGroups,
            updatedAt,
            authorizedEmails: authorizedEmailsRef.current,
          },
          user
        );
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
    const activeUser = await ensureAuthenticatedUser();
    if (!activeUser) return;

    setIsSyncing(true);
    try {
      if (stationSyncTimerRef.current) clearTimeout(stationSyncTimerRef.current);
      const normalizedStations = [...stations]
        .sort((a, b) => a.order - b.order)
        .map((s, idx) => ({ ...s, order: idx }));
      const normalizedGroups = [...stationGroups]
        .sort((a, b) => a.order - b.order)
        .map((g, idx) => ({ ...g, order: idx }));

      await saveStationConfigInFirestore(
        {
          stations: normalizedStations,
          groups: normalizedGroups,
          updatedAt: Date.now(),
          authorizedEmails: authorizedEmailsRef.current,
        },
        activeUser
      );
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

    if (user) {
      try {
        await saveStationConfigInFirestore(
          {
            stations: defaults.stations,
            groups: defaults.groups,
            updatedAt,
            authorizedEmails: authorizedEmailsRef.current,
          },
          user
        );
      } catch (err) {
        showNotification(extractFriendlyError(err, 'รีเซ็ตข้อมูลใน Firebase ไม่สำเร็จ'), 'error');
        return;
      }
    }

    showNotification(`รีเซ็ตรายชื่อสถานีกลับเป็นค่าเริ่มต้น (${defaults.stations.length} สถานี) แล้ว`, 'info');
  };

  const handleUpdateAuthorizedEmails = async (nextEmails: string[]) => {
    const activeUser = await ensureAuthenticatedUser();
    if (!activeUser) return;

    authorizedEmailsRef.current = nextEmails;
    setAuthorizedEmails(nextEmails);

    try {
      await saveStationConfigInFirestore(
        {
          stations,
          groups: stationGroups,
          updatedAt: Date.now(),
          authorizedEmails: nextEmails,
        },
        activeUser
      );
      showNotification('อัปเดตรายชื่ออีเมลทีมงานที่มีสิทธิ์เข้าถึง Firebase แล้ว', 'success');
    } catch (err) {
      showNotification(extractFriendlyError(err, 'ไม่สามารถอัปเดตสิทธิ์ทีมงานได้'), 'error');
    }
  };

  const handleManualMigration = async () => {
    const activeUser = await ensureAuthenticatedUser();
    if (!activeUser) return;
    await runMigrationFromSheet(activeUser, true);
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
          sheetConnected: !!user,
          driveConnected: !!user,
        }}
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
        {/* Firebase Google Sign-in Prompt when logged out */}
        {authReady && !user && (
          <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-xs">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
                <Flame className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-amber-950">
                  เข้าสู่ระบบ Google เพื่อเชื่อมต่อฐานข้อมูล Firebase Firestore
                </h2>
                <p className="text-xs text-amber-800 mt-0.5 leading-relaxed">
                  ระบบได้ย้ายฐานข้อมูลหลักไปยัง Google Firebase เพื่อการบันทึกและเปิดดูรูปภาพที่รวดเร็วแบบเรียลไทม์ กรุณาเข้าสู่ระบบก่อนบันทึกหรือดึงข้อมูล
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleSignInPrompt}
              disabled={isLoggingIn}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              <LogIn className="w-4 h-4" />
              <span>{isLoggingIn ? 'กำลังเข้าสู่ระบบ...' : 'เข้าสู่ระบบ Google'}</span>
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
            onSyncAllToGoogle={() => handleManualRefresh(true)}
            onRefreshFromGoogle={() => handleManualRefresh(true)}
            isSyncing={isSyncing}
            isRefreshing={isRefreshing}
            lastRefreshed={lastRefreshed}
            googleConnected={!!user}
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
            onMigrateFromSheet={handleManualMigration}
            isMigrating={isMigrating}
            migrationStatus={migrationStatus}
            authorizedEmails={authorizedEmails}
            onUpdateAuthorizedEmails={handleUpdateAuthorizedEmails}
            isAdmin={isAdminUser(user)}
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
            ฐานข้อมูล Google Firebase Firestore แบบเรียลไทม์
          </span>
        </div>
      </footer>
    </div>
  );
}
