import React, { useState, useMemo } from 'react';
import { StationGroup, StationItem, GoogleSyncConfig } from '../types';
import {
  Plus,
  Trash2,
  Edit3,
  Check,
  X,
  ArrowUp,
  ArrowDown,
  GripVertical,
  Search,
  FolderPlus,
  Layers,
  MapPin,
  RotateCcw,
  ArrowUpDown,
  FolderInput,
  AlertCircle,
  RefreshCw,
  Code2,
  Cloud,
  Database,
  Users,
} from 'lucide-react';
import { AppsScriptView } from './AppsScriptView';

interface StationSettingsProps {
  stations: StationItem[];
  groups: StationGroup[];
  onUpdateConfig: (
    nextStations: StationItem[],
    nextGroups: StationGroup[],
    renameInfo?: { oldName: string; newName: string; updateRecords: boolean }
  ) => void;
  onResetDefault: () => void;
  syncConfig?: GoogleSyncConfig;
  onSaveSyncConfig?: (cfg: GoogleSyncConfig) => void;
  onPushToCloud?: () => void;
  onPullFromCloud?: () => void;
  onMigrateFromSheet?: () => void;
  isMigrating?: boolean;
  migrationStatus?: {
    migratedAt: number;
    recordsMigrated: number;
    fallenCaneMigrated: number;
  } | null;
  authorizedEmails?: string[];
  onUpdateAuthorizedEmails?: (emails: string[]) => void;
  isAdmin?: boolean;
  isSyncing?: boolean;
  isRefreshing?: boolean;
  lastRefreshed?: string;
  googleUserEmail?: string | null;
}

export const StationSettings: React.FC<StationSettingsProps> = ({
  stations,
  groups,
  onUpdateConfig,
  onResetDefault,
  syncConfig,
  onSaveSyncConfig,
  onPushToCloud,
  onPullFromCloud,
  onMigrateFromSheet,
  isMigrating = false,
  migrationStatus = null,
  authorizedEmails = [],
  onUpdateAuthorizedEmails,
  isAdmin = false,
  isSyncing = false,
  isRefreshing = false,
  lastRefreshed = '',
  googleUserEmail,
}) => {
  const [newTeamEmail, setNewTeamEmail] = useState('');
  const [teamEmailError, setTeamEmailError] = useState<string | null>(null);
  // New Station Form State
  const [newStationName, setNewStationName] = useState('');
  const [newStationGroupId, setNewStationGroupId] = useState<string>('');
  const [stationError, setStationError] = useState<string | null>(null);

  // New Group Form State
  const [newGroupName, setNewGroupName] = useState('');
  const [groupError, setGroupError] = useState<string | null>(null);

  // Filter & Search
  const [searchTerm, setSearchTerm] = useState('');
  const [filterGroupId, setFilterGroupId] = useState<string>('all'); // 'all' | 'ungrouped' | group.id

  // Inline Edit Station
  const [editingStationId, setEditingStationId] = useState<string | null>(null);
  const [editingStationName, setEditingStationName] = useState('');
  const [updateHistoryOnRename, setUpdateHistoryOnRename] = useState(true);
  const [editStationError, setEditStationError] = useState<string | null>(null);

  // Inline Order Jump
  const [editingOrderId, setEditingOrderId] = useState<string | null>(null);
  const [editingOrderValue, setEditingOrderValue] = useState<string>('');

  // Inline Edit Group
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [editingGroupName, setEditingGroupName] = useState('');

  // Inline Delete Confirmations
  const [confirmDeleteStationId, setConfirmDeleteStationId] = useState<string | null>(null);
  const [confirmDeleteGroupId, setConfirmDeleteGroupId] = useState<string | null>(null);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [showAppsScriptPanel, setShowAppsScriptPanel] = useState(false);

  // Bulk Selection for Grouping
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkTargetGroupId, setBulkTargetGroupId] = useState<string>('');

  // Drag and Drop State (Stations & Groups)
  const [draggedStationId, setDraggedStationId] = useState<string | null>(null);
  const [dragOverStationId, setDragOverStationId] = useState<string | null>(null);
  const [draggedGroupId, setDraggedGroupId] = useState<string | null>(null);
  const [dragOverGroupId, setDragOverGroupId] = useState<string | null>(null);

  const sortedGroups = useMemo(
    () => [...groups].sort((a, b) => a.order - b.order),
    [groups]
  );

  const sortedStations = useMemo(
    () => [...stations].sort((a, b) => a.order - b.order),
    [stations]
  );

  const groupMap = useMemo(() => {
    const map = new Map<string, StationGroup>();
    groups.forEach((g) => map.set(g.id, g));
    return map;
  }, [groups]);

  // Station counts per group
  const groupCounts = useMemo(() => {
    const counts = new Map<string, number>();
    let ungrouped = 0;
    const validIds = new Set(groups.map((g) => g.id));
    stations.forEach((st) => {
      if (st.groupId && validIds.has(st.groupId)) {
        counts.set(st.groupId, (counts.get(st.groupId) || 0) + 1);
      } else {
        ungrouped++;
      }
    });
    return { counts, ungrouped };
  }, [stations, groups]);

  // Filtered Stations
  const filteredStations = useMemo(() => {
    const validIds = new Set(groups.map((g) => g.id));
    return sortedStations.filter((st) => {
      if (filterGroupId === 'ungrouped') {
        if (st.groupId && validIds.has(st.groupId)) return false;
      } else if (filterGroupId !== 'all') {
        if (st.groupId !== filterGroupId) return false;
      }
      if (searchTerm.trim()) {
        if (!st.name.toLowerCase().includes(searchTerm.trim().toLowerCase())) {
          return false;
        }
      }
      return true;
    });
  }, [sortedStations, groups, filterGroupId, searchTerm]);

  // --- Group Handlers ---
  const handleAddGroup = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newGroupName.trim();
    if (!trimmed) {
      setGroupError('กรุณาระบุชื่อกลุ่มสถานี');
      return;
    }
    if (groups.some((g) => g.name.trim().toLowerCase() === trimmed.toLowerCase())) {
      setGroupError('มีชื่อกลุ่มนี้อยู่แล้ว');
      return;
    }
    const newGrp: StationGroup = {
      id: `GRP-${Date.now()}-${Math.random().toString(36).substring(2, 5)}`,
      name: trimmed,
      order: sortedGroups.length,
    };
    const nextGroups = [...sortedGroups, newGrp].map((g, idx) => ({ ...g, order: idx }));
    onUpdateConfig(sortedStations, nextGroups);
    setNewGroupName('');
    setGroupError(null);
  };

  const handleSaveGroupEdit = (groupId: string) => {
    const trimmed = editingGroupName.trim();
    if (!trimmed) return;
    if (
      groups.some(
        (g) => g.id !== groupId && g.name.trim().toLowerCase() === trimmed.toLowerCase()
      )
    ) {
      setGroupError('มีชื่อกลุ่มนี้อยู่แล้ว');
      return;
    }
    const nextGroups = sortedGroups.map((g) =>
      g.id === groupId ? { ...g, name: trimmed } : g
    );
    onUpdateConfig(sortedStations, nextGroups);
    setEditingGroupId(null);
    setGroupError(null);
  };

  const handleDeleteGroup = (groupId: string) => {
    const nextGroups = sortedGroups
      .filter((g) => g.id !== groupId)
      .map((g, idx) => ({ ...g, order: idx }));
    const nextStations = sortedStations.map((st) =>
      st.groupId === groupId ? { ...st, groupId: null } : st
    );
    if (filterGroupId === groupId) {
      setFilterGroupId('all');
    }
    onUpdateConfig(nextStations, nextGroups);
    setConfirmDeleteGroupId(null);
  };

  const handleMoveGroup = (groupId: string, direction: -1 | 1) => {
    const idx = sortedGroups.findIndex((g) => g.id === groupId);
    if (idx < 0) return;
    const targetIdx = idx + direction;
    if (targetIdx < 0 || targetIdx >= sortedGroups.length) return;
    const next = [...sortedGroups];
    const [moved] = next.splice(idx, 1);
    next.splice(targetIdx, 0, moved);
    onUpdateConfig(
      sortedStations,
      next.map((g, i) => ({ ...g, order: i }))
    );
  };

  const handleGroupDrop = (targetGroupId: string) => {
    if (!draggedGroupId || draggedGroupId === targetGroupId) {
      setDraggedGroupId(null);
      setDragOverGroupId(null);
      return;
    }
    const fromIdx = sortedGroups.findIndex((g) => g.id === draggedGroupId);
    const toIdx = sortedGroups.findIndex((g) => g.id === targetGroupId);
    if (fromIdx < 0 || toIdx < 0) return;
    const next = [...sortedGroups];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    onUpdateConfig(
      sortedStations,
      next.map((g, i) => ({ ...g, order: i }))
    );
    setDraggedGroupId(null);
    setDragOverGroupId(null);
  };

  // --- Station Handlers ---
  const handleAddStation = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newStationName.trim();
    if (!trimmed) {
      setStationError('กรุณาระบุชื่อสถานีขนถ่าย');
      return;
    }
    if (stations.some((s) => s.name.trim().toLowerCase() === trimmed.toLowerCase())) {
      setStationError('มีชื่อสถานีขนถ่ายนี้อยู่ในระบบแล้ว');
      return;
    }
    const newSt: StationItem = {
      id: `ST-${Date.now()}-${Math.random().toString(36).substring(2, 5)}`,
      name: trimmed,
      groupId: newStationGroupId || null,
      order: sortedStations.length,
    };
    const nextStations = [...sortedStations, newSt].map((s, idx) => ({ ...s, order: idx }));
    onUpdateConfig(nextStations, sortedGroups);
    setNewStationName('');
    setStationError(null);
  };

  const startEditStation = (st: StationItem) => {
    setEditingStationId(st.id);
    setEditingStationName(st.name);
    setEditStationError(null);
    setConfirmDeleteStationId(null);
  };

  const handleSaveStationEdit = (stationId: string) => {
    const trimmed = editingStationName.trim();
    if (!trimmed) {
      setEditStationError('ชื่อสถานีห้ามว่างเปล่า');
      return;
    }
    if (
      stations.some(
        (s) => s.id !== stationId && s.name.trim().toLowerCase() === trimmed.toLowerCase()
      )
    ) {
      setEditStationError('มีชื่อสถานีนี้อยู่แล้ว');
      return;
    }
    const oldStation = stations.find((s) => s.id === stationId);
    const oldName = oldStation?.name || '';
    const nextStations = sortedStations.map((s) =>
      s.id === stationId ? { ...s, name: trimmed } : s
    );
    onUpdateConfig(
      nextStations,
      sortedGroups,
      oldName && oldName !== trimmed
        ? { oldName, newName: trimmed, updateRecords: updateHistoryOnRename }
        : undefined
    );
    setEditingStationId(null);
    setEditStationError(null);
  };

  const handleDeleteStation = (stationId: string) => {
    const nextStations = sortedStations
      .filter((s) => s.id !== stationId)
      .map((s, idx) => ({ ...s, order: idx }));
    const nextSelected = new Set(selectedIds);
    nextSelected.delete(stationId);
    setSelectedIds(nextSelected);
    onUpdateConfig(nextStations, sortedGroups);
    setConfirmDeleteStationId(null);
  };

  const handleChangeStationGroup = (stationId: string, groupId: string) => {
    const nextStations = sortedStations.map((s) =>
      s.id === stationId ? { ...s, groupId: groupId || null } : s
    );
    onUpdateConfig(nextStations, sortedGroups);
  };

  // Move station relative to current visible list (swapping positions in full list so filtered reordering works naturally!)
  const handleMoveStationVisible = (stationId: string, direction: -1 | 1) => {
    const visibleIdx = filteredStations.findIndex((s) => s.id === stationId);
    if (visibleIdx < 0) return;
    const neighborVisibleIdx = visibleIdx + direction;
    if (neighborVisibleIdx < 0 || neighborVisibleIdx >= filteredStations.length) return;

    const neighborId = filteredStations[neighborVisibleIdx].id;
    const fullFromIdx = sortedStations.findIndex((s) => s.id === stationId);
    const fullToIdx = sortedStations.findIndex((s) => s.id === neighborId);
    if (fullFromIdx < 0 || fullToIdx < 0) return;

    const next = [...sortedStations];
    const [moved] = next.splice(fullFromIdx, 1);
    next.splice(fullToIdx, 0, moved);
    onUpdateConfig(
      next.map((s, i) => ({ ...s, order: i })),
      sortedGroups
    );
  };

  const handleStationDrop = (targetStationId: string) => {
    if (!draggedStationId || draggedStationId === targetStationId) {
      setDraggedStationId(null);
      setDragOverStationId(null);
      return;
    }
    const fromIdx = sortedStations.findIndex((s) => s.id === draggedStationId);
    const toIdx = sortedStations.findIndex((s) => s.id === targetStationId);
    if (fromIdx < 0 || toIdx < 0) return;
    const next = [...sortedStations];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    onUpdateConfig(
      next.map((s, i) => ({ ...s, order: i })),
      sortedGroups
    );
    setDraggedStationId(null);
    setDragOverStationId(null);
  };

  const handleJumpOrder = (stationId: string) => {
    const num = parseInt(editingOrderValue, 10);
    if (isNaN(num)) {
      setEditingOrderId(null);
      return;
    }
    const clampedIndex = Math.max(0, Math.min(sortedStations.length - 1, num - 1));
    const currentIdx = sortedStations.findIndex((s) => s.id === stationId);
    if (currentIdx >= 0 && currentIdx !== clampedIndex) {
      const next = [...sortedStations];
      const [moved] = next.splice(currentIdx, 1);
      next.splice(clampedIndex, 0, moved);
      onUpdateConfig(
        next.map((s, i) => ({ ...s, order: i })),
        sortedGroups
      );
    }
    setEditingOrderId(null);
  };

  const handleSortByGroup = () => {
    const groupRank = new Map<string, number>();
    sortedGroups.forEach((g, idx) => groupRank.set(g.id, idx));
    const ungroupedRank = sortedGroups.length + 1;

    const next = [...sortedStations].sort((a, b) => {
      const rA = a.groupId && groupRank.has(a.groupId) ? groupRank.get(a.groupId)! : ungroupedRank;
      const rB = b.groupId && groupRank.has(b.groupId) ? groupRank.get(b.groupId)! : ungroupedRank;
      if (rA !== rB) return rA - rB;
      return a.order - b.order;
    });
    onUpdateConfig(
      next.map((s, i) => ({ ...s, order: i })),
      sortedGroups
    );
  };

  const handleSortAlphabetical = () => {
    const next = [...sortedStations].sort((a, b) =>
      a.name.localeCompare(b.name, 'th')
    );
    onUpdateConfig(
      next.map((s, i) => ({ ...s, order: i })),
      sortedGroups
    );
  };

  // Bulk selection handlers
  const toggleSelectStation = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const allVisibleSelected =
    filteredStations.length > 0 && filteredStations.every((s) => selectedIds.has(s.id));

  const toggleSelectAllVisible = () => {
    if (allVisibleSelected) {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        filteredStations.forEach((s) => next.delete(s.id));
        return next;
      });
    } else {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        filteredStations.forEach((s) => next.add(s.id));
        return next;
      });
    }
  };

  const handleBulkAssignGroup = () => {
    if (selectedIds.size === 0) return;
    const nextStations = sortedStations.map((s) =>
      selectedIds.has(s.id) ? { ...s, groupId: bulkTargetGroupId || null } : s
    );
    onUpdateConfig(nextStations, sortedGroups);
    setSelectedIds(new Set());
  };

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      {/* Top Page Header */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-xl font-bold text-slate-900 tracking-tight">
              ตั้งค่าสถานีขนถ่ายอ้อย
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 flex flex-wrap items-center gap-2 tabular-nums">
              <span>ทั้งหมด {stations.length} สถานี</span>
              <span aria-hidden="true">·</span>
              <span>{groups.length} กลุ่มสถานี</span>
              <span aria-hidden="true">·</span>
              <span>เพิ่ม ลบ แก้ไขชื่อ จัดกลุ่ม และจัดเรียงลำดับเพื่อใช้งานในทุกหน้า</span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {groups.length > 0 && (
              <button
                type="button"
                onClick={handleSortByGroup}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                title="จัดลำดับสถานีให้เรียงรวมกันตามลำดับกลุ่ม"
              >
                <Layers className="w-3.5 h-3.5 text-emerald-600" />
                <span>จัดเรียงตามกลุ่ม</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleSortAlphabetical}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              title="เรียงลำดับชื่อสถานีตามตัวอักษร ก-ฮ"
            >
              <ArrowUpDown className="w-3.5 h-3.5 text-slate-500" />
              <span>เรียง ก-ฮ</span>
            </button>

            {confirmResetOpen ? (
              <div className="inline-flex items-center gap-1.5 bg-rose-50 border border-rose-200 rounded-xl px-2.5 py-1">
                <span className="text-xs text-rose-800 font-medium whitespace-nowrap">
                  รีเซ็ตเป็น 43 สถานีเดิม?
                </span>
                <button
                  type="button"
                  onClick={() => {
                    onResetDefault();
                    setConfirmResetOpen(false);
                    setSelectedIds(new Set());
                    setFilterGroupId('all');
                  }}
                  className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                >
                  ยืนยัน
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmResetOpen(false)}
                  className="px-2 py-1 rounded-lg bg-white border border-slate-200 text-slate-600 hover:text-slate-900 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
                >
                  ยกเลิก
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmResetOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-rose-50 hover:text-rose-700 hover:border-rose-200 text-slate-600 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>คืนค่าเริ่มต้น</span>
              </button>
            )}
          </div>
        </div>

        {/* Cross-device Firebase Sync & Migration Bar */}
        <div className="mt-4 pt-4 border-t border-slate-100 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs text-slate-600">
              <Cloud className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>
                ซิงค์ข้อมูลสถานี กลุ่ม และรายงานทั้งหมดแบบเรียลไทม์ผ่าน Google Firebase Firestore
                {lastRefreshed ? ` (อัปเดตล่าสุด ${lastRefreshed})` : ''}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {onMigrateFromSheet && (
                <button
                  type="button"
                  onClick={onMigrateFromSheet}
                  disabled={isMigrating}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                >
                  <Database className={`w-3.5 h-3.5 text-amber-600 ${isMigrating ? 'animate-pulse' : ''}`} />
                  <span>
                    {isMigrating
                      ? 'กำลังย้ายข้อมูล...'
                      : migrationStatus
                      ? 'นำเข้าข้อมูลจาก Google Sheet ซ้ำ'
                      : 'ย้ายข้อมูลจาก Google Sheet เข้า Firebase'}
                  </span>
                </button>
              )}
              {onPushToCloud && (
                <button
                  type="button"
                  onClick={onPushToCloud}
                  disabled={isSyncing}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                >
                  <Cloud className="w-3.5 h-3.5" />
                  <span>{isSyncing ? 'กำลังบันทึก...' : 'ซิงค์ขึ้น Firebase ทุกเครื่อง'}</span>
                </button>
              )}
              {syncConfig && onSaveSyncConfig && (
                <button
                  type="button"
                  onClick={() => setShowAppsScriptPanel((v) => !v)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    showAppsScriptPanel
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700'
                  }`}
                >
                  <Code2 className="w-3.5 h-3.5" />
                  <span>{showAppsScriptPanel ? 'ซ่อนฐานข้อมูลเดิม (Sheet)' : 'ตั้งค่าฐานข้อมูลเดิม (Sheet)'}</span>
                </button>
              )}
            </div>
          </div>

          {migrationStatus && (
            <div className="text-[11px] text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2 flex flex-wrap items-center justify-between gap-2">
              <span>
                ย้ายข้อมูลจาก Google Sheet เข้าสู่ Firebase แล้ว: รายงานสถานการณ์{' '}
                <strong>{migrationStatus.recordsMigrated}</strong> รายการ, อ้อยตกหล่น{' '}
                <strong>{migrationStatus.fallenCaneMigrated}</strong> รายการ
              </span>
              <span className="text-emerald-700">
                {new Date(migrationStatus.migratedAt).toLocaleString('th-TH')}
              </span>
            </div>
          )}

          {isAdmin && onUpdateAuthorizedEmails && (
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                  <Users className="w-3.5 h-3.5 text-emerald-600" />
                  <span>อีเมลทีมงานที่อนุญาตให้ร่วมดูและบันทึกข้อมูล Firebase ({authorizedEmails.length}/20)</span>
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {authorizedEmails.map((em) => (
                  <span
                    key={em}
                    className="inline-flex items-center gap-1 bg-white border border-slate-200 text-slate-700 text-[11px] px-2.5 py-1 rounded-lg"
                  >
                    <span>{em}</span>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateAuthorizedEmails(authorizedEmails.filter((item) => item !== em))
                      }
                      className="text-slate-400 hover:text-rose-600 cursor-pointer"
                      title="ลบสิทธิ์อีเมลนี้"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
                {authorizedEmails.length === 0 && (
                  <span className="text-[11px] text-slate-400">
                    ยังไม่ได้เพิ่มอีเมลทีมงานอื่น (ผู้ดูแลระบบหลักสามารถใช้งานได้ทุกอุปกรณ์)
                  </span>
                )}
              </div>
              <div className="flex gap-2">
                <input
                  type="email"
                  value={newTeamEmail}
                  onChange={(e) => {
                    setNewTeamEmail(e.target.value);
                    if (teamEmailError) setTeamEmailError(null);
                  }}
                  placeholder="เพิ่มอีเมล Google ของเจ้าหน้าที่ เช่น staff@gmail.com..."
                  className="flex-1 min-w-0 bg-white border border-slate-200 rounded-lg px-3 py-1.5 text-xs text-slate-800 outline-hidden focus:border-emerald-500"
                />
                <button
                  type="button"
                  onClick={() => {
                    const cleaned = newTeamEmail.trim().toLowerCase();
                    if (!cleaned || !cleaned.includes('@')) {
                      setTeamEmailError('กรุณากรอกอีเมลให้ถูกต้อง');
                      return;
                    }
                    if (authorizedEmails.includes(cleaned)) {
                      setTeamEmailError('อีเมลนี้อยู่ในรายการแล้ว');
                      return;
                    }
                    if (authorizedEmails.length >= 20) {
                      setTeamEmailError('เพิ่มได้สูงสุด 20 อีเมล');
                      return;
                    }
                    onUpdateAuthorizedEmails([...authorizedEmails, cleaned]);
                    setNewTeamEmail('');
                    setTeamEmailError(null);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold whitespace-nowrap cursor-pointer"
                >
                  เพิ่มสิทธิ์
                </button>
              </div>
              {teamEmailError && (
                <p className="text-[11px] text-rose-600">{teamEmailError}</p>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Optional Legacy Google Sheet Configuration & Migration Reference */}
      {showAppsScriptPanel && syncConfig && onSaveSyncConfig && (
        <div className="bg-slate-50 rounded-2xl border border-slate-200 p-4 sm:p-5">
          <AppsScriptView
            syncConfig={syncConfig}
            onSaveSyncConfig={onSaveSyncConfig}
            googleUserEmail={googleUserEmail}
          />
        </div>
      )}

      {/* Main 2-Column Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: Groups Management */}
        <section className="lg:col-span-4 bg-white rounded-2xl border border-slate-200 overflow-hidden">
          <div className="p-4 sm:p-5 border-b border-slate-100">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Layers className="w-4 h-4 text-emerald-600" />
              <span>กลุ่มสถานีขนถ่าย</span>
            </h3>
            <p className="text-xs text-slate-500 mt-1">
              สร้างกลุ่มและจัดลำดับกลุ่ม เช่น โซนพื้นที่ หรือสายขนถ่าย
            </p>

            {/* Add Group Form */}
            <form onSubmit={handleAddGroup} className="mt-3.5 flex gap-2">
              <input
                type="text"
                value={newGroupName}
                onChange={(e) => {
                  setNewGroupName(e.target.value);
                  if (groupError) setGroupError(null);
                }}
                placeholder="ชื่อกลุ่มใหม่..."
                className="flex-1 min-w-0 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-800 focus:bg-white focus:border-emerald-500 focus:ring-2 focus:ring-emerald-200 outline-hidden"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <FolderPlus className="w-3.5 h-3.5" />
                <span>เพิ่มกลุ่ม</span>
              </button>
            </form>
            {groupError && (
              <p className="mt-1.5 text-xs text-rose-600 flex items-center gap-1">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span>{groupError}</span>
              </p>
            )}
          </div>

          {/* Quick View Filter List */}
          <div className="divide-y divide-slate-100">
            <button
              type="button"
              onClick={() => setFilterGroupId('all')}
              className={`w-full px-4 py-3 flex items-center justify-between text-left text-xs transition-colors cursor-pointer ${
                filterGroupId === 'all'
                  ? 'bg-emerald-50 text-emerald-900 font-semibold'
                  : 'text-slate-700 hover:bg-slate-50'
              }`}
            >
              <span>แสดงสถานีทั้งหมด</span>
              <span className="tabular-nums text-slate-500">{stations.length} สถานี</span>
            </button>

            <button
              type="button"
              onClick={() => setFilterGroupId('ungrouped')}
              className={`w-full px-4 py-3 flex items-center justify-between text-left text-xs transition-colors cursor-pointer ${
                filterGroupId === 'ungrouped'
                  ? 'bg-emerald-50 text-emerald-900 font-semibold'
                  : 'text-slate-700 hover:bg-slate-50'
              }`}
            >
              <span>สถานีทั่วไป (ยังไม่จัดกลุ่ม)</span>
              <span className="tabular-nums text-slate-500">{groupCounts.ungrouped} สถานี</span>
            </button>

            {sortedGroups.length > 0 ? (
              sortedGroups.map((grp, idx) => {
                const isEditing = editingGroupId === grp.id;
                const isConfirmDelete = confirmDeleteGroupId === grp.id;
                const count = groupCounts.counts.get(grp.id) || 0;
                const isSelectedFilter = filterGroupId === grp.id;

                return (
                  <div
                    key={grp.id}
                    draggable={!isEditing}
                    onDragStart={() => setDraggedGroupId(grp.id)}
                    onDragOver={(e) => {
                      e.preventDefault();
                      if (dragOverGroupId !== grp.id) setDragOverGroupId(grp.id);
                    }}
                    onDragLeave={() => {
                      if (dragOverGroupId === grp.id) setDragOverGroupId(null);
                    }}
                    onDrop={() => handleGroupDrop(grp.id)}
                    onDragEnd={() => {
                      setDraggedGroupId(null);
                      setDragOverGroupId(null);
                    }}
                    className={`px-3 py-2.5 flex items-center justify-between gap-2 transition-colors ${
                      isSelectedFilter ? 'bg-emerald-50/80' : 'hover:bg-slate-50'
                    } ${
                      dragOverGroupId === grp.id ? 'ring-2 ring-inset ring-emerald-400 bg-emerald-50/40' : ''
                    }`}
                  >
                    {isEditing ? (
                      <div className="flex-1 flex items-center gap-1.5 min-w-0">
                        <input
                          type="text"
                          value={editingGroupName}
                          onChange={(e) => setEditingGroupName(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              handleSaveGroupEdit(grp.id);
                            } else if (e.key === 'Escape') {
                              setEditingGroupId(null);
                            }
                          }}
                          autoFocus
                          className="flex-1 min-w-0 bg-white border border-emerald-400 rounded-lg px-2.5 py-1 text-xs text-slate-900 outline-hidden"
                        />
                        <button
                          type="button"
                          onClick={() => handleSaveGroupEdit(grp.id)}
                          title="บันทึก"
                          className="p-1.5 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingGroupId(null)}
                          title="ยกเลิก"
                          className="p-1.5 rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ) : (
                      <>
                        <div className="flex items-center gap-2 min-w-0 flex-1">
                          <span
                            className="text-slate-300 hover:text-slate-500 cursor-grab active:cursor-grabbing shrink-0"
                            title="ลากเพื่อเรียงลำดับกลุ่ม"
                          >
                            <GripVertical className="w-4 h-4" />
                          </span>
                          <button
                            type="button"
                            onClick={() => setFilterGroupId(grp.id)}
                            className="text-left min-w-0 flex-1 cursor-pointer"
                          >
                            <div
                              className={`text-xs truncate ${
                                isSelectedFilter
                                  ? 'font-bold text-emerald-900'
                                  : 'font-medium text-slate-800'
                              }`}
                              title={grp.name}
                            >
                              {idx + 1}. {grp.name}
                            </div>
                            <div className="text-[11px] text-slate-400 tabular-nums">
                              {count} สถานี
                            </div>
                          </button>
                        </div>

                        {isConfirmDelete ? (
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleDeleteGroup(grp.id)}
                              className="px-2 py-1 rounded-md bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-semibold whitespace-nowrap cursor-pointer"
                            >
                              ลบกลุ่ม
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteGroupId(null)}
                              className="px-2 py-1 rounded-md border border-slate-200 bg-white text-slate-600 text-[11px] whitespace-nowrap cursor-pointer"
                            >
                              ยกเลิก
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center gap-0.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleMoveGroup(grp.id, -1)}
                              disabled={idx === 0}
                              title="เลื่อนกลุ่มขึ้น"
                              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 disabled:opacity-30 cursor-pointer"
                            >
                              <ArrowUp className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleMoveGroup(grp.id, 1)}
                              disabled={idx === sortedGroups.length - 1}
                              title="เลื่อนกลุ่มลง"
                              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 disabled:opacity-30 cursor-pointer"
                            >
                              <ArrowDown className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingGroupId(grp.id);
                                setEditingGroupName(grp.name);
                                setConfirmDeleteGroupId(null);
                              }}
                              title="แก้ไขชื่อกลุ่ม"
                              className="p-1.5 rounded-lg text-slate-400 hover:text-emerald-700 hover:bg-emerald-50 cursor-pointer"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteGroupId(grp.id)}
                              title="ลบกลุ่ม"
                              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-700 hover:bg-rose-50 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                );
              })
            ) : (
              <div className="px-4 py-6 text-center text-xs text-slate-400">
                ยังไม่มีกลุ่มสถานี สามารถพิมพ์ชื่อกลุ่มด้านบนเพื่อเพิ่มกลุ่มได้
              </div>
            )}
          </div>
        </section>

        {/* Right Column: Stations CRUD + Grouping + Reordering */}
        <section className="lg:col-span-8 bg-white rounded-2xl border border-slate-200 overflow-hidden">
          {/* Add New Station Bar */}
          <div className="p-4 sm:p-5 border-b border-slate-100 bg-slate-50/50">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2 mb-3">
              <MapPin className="w-4 h-4 text-emerald-600" />
              <span>เพิ่มสถานีขนถ่ายใหม่</span>
            </h3>
            <form onSubmit={handleAddStation} className="flex flex-col sm:flex-row gap-2.5">
              <input
                type="text"
                value={newStationName}
                onChange={(e) => {
                  setNewStationName(e.target.value);
                  if (stationError) setStationError(null);
                }}
                placeholder="พิมพ์ชื่อสถานีขนถ่าย เช่น เครนบ้านใหม่..."
                className="flex-1 bg-white border border-slate-200 rounded-xl px-3.5 py-2.5 text-sm text-slate-800 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-200 outline-hidden"
              />
              <select
                value={newStationGroupId}
                onChange={(e) => setNewStationGroupId(e.target.value)}
                className="sm:w-48 bg-white border border-slate-200 rounded-xl px-3 py-2.5 text-xs text-slate-700 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-200 outline-hidden"
              >
                <option value="">-- ยังไม่จัดกลุ่ม --</option>
                {sortedGroups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>เพิ่มสถานี</span>
              </button>
            </form>
            {stationError && (
              <p className="mt-2 text-xs text-rose-600 flex items-center gap-1">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span>{stationError}</span>
              </p>
            )}
          </div>

          {/* Search, Group Filter & Bulk Toolbar */}
          <div className="p-4 border-b border-slate-100 space-y-3">
            <div className="flex flex-col sm:flex-row gap-2.5 items-stretch sm:items-center justify-between">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="ค้นหาชื่อสถานีขนถ่าย..."
                  className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 focus:bg-white focus:border-emerald-500 focus:ring-2 focus:ring-emerald-200 outline-hidden"
                />
              </div>

              <div className="flex items-center gap-2">
                <select
                  value={filterGroupId}
                  onChange={(e) => setFilterGroupId(e.target.value)}
                  className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-700 focus:bg-white outline-hidden"
                >
                  <option value="all">ทุกกลุ่ม ({stations.length})</option>
                  <option value="ungrouped">ยังไม่จัดกลุ่ม ({groupCounts.ungrouped})</option>
                  {sortedGroups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name} ({groupCounts.counts.get(g.id) || 0})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Bulk Action Bar when rows are selected */}
            {selectedIds.size > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-xs">
                <span className="font-semibold text-emerald-900 tabular-nums">
                  เลือกอยู่ {selectedIds.size} สถานี
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={bulkTargetGroupId}
                    onChange={(e) => setBulkTargetGroupId(e.target.value)}
                    className="bg-white border border-emerald-300 rounded-lg px-2.5 py-1.5 text-xs text-slate-800 outline-hidden"
                  >
                    <option value="">ย้ายไป: ยังไม่จัดกลุ่ม</option>
                    {sortedGroups.map((g) => (
                      <option key={g.id} value={g.id}>
                        ย้ายไปกลุ่ม: {g.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={handleBulkAssignGroup}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <FolderInput className="w-3.5 h-3.5" />
                    <span>จัดกลุ่มที่เลือก</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedIds(new Set())}
                    className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-slate-600 hover:text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    ล้างที่เลือก
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Stations Table */}
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-slate-700 divide-y divide-slate-100">
              <thead className="bg-slate-50 text-slate-600 font-semibold">
                <tr>
                  <th className="py-3 pl-4 pr-2 w-9">
                    <input
                      type="checkbox"
                      checked={allVisibleSelected}
                      onChange={toggleSelectAllVisible}
                      title="เลือกทั้งหมดในรายการนี้"
                      className="w-4 h-4 text-emerald-600 rounded-sm border-slate-300 focus:ring-emerald-500 cursor-pointer"
                    />
                  </th>
                  <th className="py-3 px-2 w-20 text-center">ลำดับ</th>
                  <th className="py-3 px-3 min-w-[200px]">ชื่อสถานีขนถ่าย</th>
                  <th className="py-3 px-3 min-w-[160px]">กลุ่มสถานี</th>
                  <th className="py-3 px-4 text-right w-44">จัดเรียง / จัดการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {filteredStations.length > 0 ? (
                  filteredStations.map((st, visibleIdx) => {
                    const globalIdx = sortedStations.findIndex((item) => item.id === st.id);
                    const isEditing = editingStationId === st.id;
                    const isConfirmDelete = confirmDeleteStationId === st.id;
                    const isJumpingOrder = editingOrderId === st.id;
                    const validGroupId =
                      st.groupId && groupMap.has(st.groupId) ? st.groupId : '';

                    return (
                      <tr
                        key={st.id}
                        draggable={!isEditing && !isJumpingOrder}
                        onDragStart={() => setDraggedStationId(st.id)}
                        onDragOver={(e) => {
                          e.preventDefault();
                          if (dragOverStationId !== st.id) setDragOverStationId(st.id);
                        }}
                        onDragLeave={() => {
                          if (dragOverStationId === st.id) setDragOverStationId(null);
                        }}
                        onDrop={() => handleStationDrop(st.id)}
                        onDragEnd={() => {
                          setDraggedStationId(null);
                          setDragOverStationId(null);
                        }}
                        className={`transition-colors ${
                          selectedIds.has(st.id)
                            ? 'bg-emerald-50/40'
                            : 'hover:bg-slate-50/80'
                        } ${
                          dragOverStationId === st.id
                            ? 'ring-2 ring-inset ring-emerald-400 bg-emerald-50/50'
                            : ''
                        }`}
                      >
                        {/* Checkbox */}
                        <td className="py-2.5 pl-4 pr-2">
                          <input
                            type="checkbox"
                            checked={selectedIds.has(st.id)}
                            onChange={() => toggleSelectStation(st.id)}
                            className="w-4 h-4 text-emerald-600 rounded-sm border-slate-300 focus:ring-emerald-500 cursor-pointer"
                          />
                        </td>

                        {/* Order Handle & Clickable Position */}
                        <td className="py-2.5 px-2 text-center">
                          <div className="inline-flex items-center justify-center gap-1">
                            <span
                              className="text-slate-300 hover:text-slate-500 cursor-grab active:cursor-grabbing"
                              title="ลากวางเพื่อสลับลำดับ"
                            >
                              <GripVertical className="w-4 h-4" />
                            </span>
                            {isJumpingOrder ? (
                              <input
                                type="number"
                                min={1}
                                max={sortedStations.length}
                                value={editingOrderValue}
                                onChange={(e) => setEditingOrderValue(e.target.value)}
                                onBlur={() => handleJumpOrder(st.id)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') handleJumpOrder(st.id);
                                  if (e.key === 'Escape') setEditingOrderId(null);
                                }}
                                autoFocus
                                className="w-12 text-center bg-white border border-emerald-500 rounded-md py-0.5 text-xs font-semibold tabular-nums outline-hidden"
                              />
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingOrderId(st.id);
                                  setEditingOrderValue(String(globalIdx + 1));
                                }}
                                title="คลิกเพื่อพิมพ์เลขลำดับที่ต้องการย้าย"
                                className="px-1.5 py-0.5 rounded-md hover:bg-slate-100 font-semibold text-slate-600 tabular-nums cursor-pointer"
                              >
                                {globalIdx + 1}
                              </button>
                            )}
                          </div>
                        </td>

                        {/* Station Name or Inline Edit */}
                        <td className="py-2.5 px-3">
                          {isEditing ? (
                            <div className="space-y-1.5">
                              <div className="flex items-center gap-1.5">
                                <input
                                  type="text"
                                  value={editingStationName}
                                  onChange={(e) => {
                                    setEditingStationName(e.target.value);
                                    if (editStationError) setEditStationError(null);
                                  }}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      handleSaveStationEdit(st.id);
                                    } else if (e.key === 'Escape') {
                                      setEditingStationId(null);
                                    }
                                  }}
                                  autoFocus
                                  className="flex-1 min-w-0 bg-white border border-emerald-500 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-900 outline-hidden"
                                />
                                <button
                                  type="button"
                                  onClick={() => handleSaveStationEdit(st.id)}
                                  title="บันทึกชื่อใหม่"
                                  className="p-1.5 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 cursor-pointer shrink-0"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingStationId(null);
                                    setEditStationError(null);
                                  }}
                                  title="ยกเลิก"
                                  className="p-1.5 rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 cursor-pointer shrink-0"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </div>
                              <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-500 cursor-pointer select-none">
                                <input
                                  type="checkbox"
                                  checked={updateHistoryOnRename}
                                  onChange={(e) => setUpdateHistoryOnRename(e.target.checked)}
                                  className="w-3.5 h-3.5 text-emerald-600 rounded-sm border-slate-300"
                                />
                                <span>อัปเดตชื่อสถานีนี้ในข้อมูลที่บันทึกไว้เดิมด้วย</span>
                              </label>
                              {editStationError && (
                                <p className="text-[11px] text-rose-600">{editStationError}</p>
                              )}
                            </div>
                          ) : (
                            <span className="font-semibold text-slate-900 text-[13px]">
                              {st.name}
                            </span>
                          )}
                        </td>

                        {/* Group Dropdown */}
                        <td className="py-2.5 px-3">
                          <select
                            value={validGroupId}
                            onChange={(e) => handleChangeStationGroup(st.id, e.target.value)}
                            className="w-full max-w-[180px] bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs text-slate-700 focus:bg-white focus:border-emerald-500 outline-hidden cursor-pointer"
                          >
                            <option value="">ยังไม่จัดกลุ่ม</option>
                            {sortedGroups.map((g) => (
                              <option key={g.id} value={g.id}>
                                {g.name}
                              </option>
                            ))}
                          </select>
                        </td>

                        {/* Actions: Move Up/Down, Edit, Delete */}
                        <td className="py-2.5 px-4 text-right">
                          {isConfirmDelete ? (
                            <div className="inline-flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleDeleteStation(st.id)}
                                className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-semibold whitespace-nowrap cursor-pointer"
                              >
                                ยืนยันลบ
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteStationId(null)}
                                className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-slate-600 hover:text-slate-900 text-[11px] whitespace-nowrap cursor-pointer"
                              >
                                ยกเลิก
                              </button>
                            </div>
                          ) : (
                            <div className="inline-flex items-center justify-end gap-1">
                              <button
                                type="button"
                                onClick={() => handleMoveStationVisible(st.id, -1)}
                                disabled={visibleIdx === 0}
                                title="เลื่อนขึ้น"
                                className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 disabled:opacity-30 transition-colors cursor-pointer"
                              >
                                <ArrowUp className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleMoveStationVisible(st.id, 1)}
                                disabled={visibleIdx === filteredStations.length - 1}
                                title="เลื่อนลง"
                                className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 disabled:opacity-30 transition-colors cursor-pointer"
                              >
                                <ArrowDown className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => startEditStation(st)}
                                title="แก้ไขชื่อสถานี"
                                className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-emerald-50 hover:text-emerald-700 hover:border-emerald-200 text-slate-600 transition-colors cursor-pointer"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setConfirmDeleteStationId(st.id);
                                  setEditingStationId(null);
                                }}
                                title="ลบสถานี"
                                className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-rose-50 hover:text-rose-700 hover:border-rose-200 text-slate-600 transition-colors cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })
                ) : (
                  <tr>
                    <td colSpan={5} className="py-12 text-center text-slate-400">
                      <MapPin className="w-7 h-7 mx-auto mb-2 text-slate-300" />
                      <p className="text-xs font-medium text-slate-600">
                        ไม่พบสถานีขนถ่ายในเงื่อนไขที่เลือก
                      </p>
                      {(searchTerm || filterGroupId !== 'all') && (
                        <button
                          type="button"
                          onClick={() => {
                            setSearchTerm('');
                            setFilterGroupId('all');
                          }}
                          className="mt-2 text-xs text-emerald-700 hover:underline font-medium cursor-pointer"
                        >
                          แสดงสถานีทั้งหมด
                        </button>
                      )}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
};
