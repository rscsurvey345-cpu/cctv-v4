import React, { useState, useMemo, useEffect } from 'react';
import {
  TIME_SLOTS,
  STATUS_LIST,
  normalizeTimeSlot,
  toFullThaiDate,
  toThaiDateFormatted,
  getCurrentThaiDate,
  getCurrentTimeSlot,
  buildGroupedStationSections,
} from '../constants/stations';
import { StationRecord, StatusType, StationItem, StationGroup } from '../types';
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  Clock,
  MapPin,
  Save,
  Check,
  CheckCircle2,
  RotateCcw,
  RefreshCw,
  FileSpreadsheet,
  Trash2,
  Layers,
  Search,
  Camera,
  Sparkles,
  AlertCircle,
} from 'lucide-react';

interface DailyBatchFormProps {
  selectedDate: string;
  onSelectDate: (dateStr: string) => void;
  records: StationRecord[];
  stations: StationItem[];
  stationGroups: StationGroup[];
  isLoadingDate: boolean;
  isSyncing: boolean;
  resetVersion: number;
  onBatchSave: (recordsToSave: StationRecord[], dateStr: string) => Promise<void>;
  onRefreshDate: () => void;
  onExportExcel: () => void;
  onRequestDeleteDate: () => void;
}

type BatchMode = 'by-station' | 'by-slot';

interface DraftEntry {
  statuses: StatusType[];
  note: string;
}

function shiftIsoDate(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split('-').map((n) => parseInt(n, 10));
  if (!y || !m || !d) return getCurrentThaiDate().dateStr;
  const dt = new Date(y, m - 1, d + deltaDays);
  const yr = dt.getFullYear();
  const mo = String(dt.getMonth() + 1).padStart(2, '0');
  const dy = String(dt.getDate()).padStart(2, '0');
  return `${yr}-${mo}-${dy}`;
}

function makeKey(stationName: string, timeSlot: string): string {
  return `${stationName}|${normalizeTimeSlot(timeSlot)}`;
}

function sameStatusList(a: StatusType[], b: StatusType[]): boolean {
  if (a.length !== b.length) return false;
  const sa = [...a].sort();
  const sb = [...b].sort();
  return sa.every((v, i) => v === sb[i]);
}

function nextToggledStatuses(current: StatusType[], clicked: StatusType): StatusType[] {
  if (clicked === 'ปกติ') {
    if (current.includes('ปกติ') && current.length === 1) return [];
    return ['ปกติ'];
  }
  const withoutNormal = current.filter((s) => s !== 'ปกติ');
  if (withoutNormal.includes(clicked)) {
    return withoutNormal.filter((s) => s !== clicked);
  }
  return [...withoutNormal, clicked];
}

export const DailyBatchForm: React.FC<DailyBatchFormProps> = ({
  selectedDate,
  onSelectDate,
  records,
  stations,
  stationGroups,
  isLoadingDate,
  isSyncing,
  resetVersion,
  onBatchSave,
  onRefreshDate,
  onExportExcel,
  onRequestDeleteDate,
}) => {
  const todayStr = getCurrentThaiDate().dateStr;

  const sortedStations = useMemo(
    () => [...stations].sort((a, b) => a.order - b.order),
    [stations]
  );

  const sortedGroups = useMemo(
    () => [...stationGroups].sort((a, b) => a.order - b.order),
    [stationGroups]
  );

  const groupedSections = useMemo(
    () => buildGroupedStationSections(sortedStations, sortedGroups),
    [sortedStations, sortedGroups]
  );

  const [mode, setMode] = useState<BatchMode>('by-station');
  const [selectedStation, setSelectedStation] = useState<string>(sortedStations[0]?.name || '');
  const [selectedSlot, setSelectedSlot] = useState<string>(getCurrentTimeSlot());
  const [filterGroupId, setFilterGroupId] = useState<string>('all');
  const [stationSearch, setStationSearch] = useState<string>('');
  const [recordedBy, setRecordedBy] = useState<string>('เจ้าหน้าที่ขนถ่าย');
  const [drafts, setDrafts] = useState<Record<string, DraftEntry>>({});
  const [statusMessage, setStatusMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Ensure selectedStation remains valid if station list changes
  useEffect(() => {
    if (sortedStations.length > 0 && !sortedStations.some((s) => s.name === selectedStation)) {
      setSelectedStation(sortedStations[0].name);
    }
  }, [sortedStations, selectedStation]);

  // Clear pending drafts whenever date changes or date records are wiped/reset
  useEffect(() => {
    setDrafts({});
    setStatusMessage(null);
  }, [selectedDate, resetVersion]);

  // Map existing records for selectedDate by stationName|normalizedTimeSlot
  const dayRecords = useMemo(
    () => records.filter((r) => r.dateStr === selectedDate),
    [records, selectedDate]
  );

  const existingByKey = useMemo(() => {
    const map = new Map<string, StationRecord>();
    dayRecords.forEach((rec) => {
      const k = makeKey(rec.stationName, rec.timeSlot);
      const prev = map.get(k);
      if (!prev || rec.updatedAt >= prev.updatedAt) {
        map.set(k, rec);
      }
    });
    return map;
  }, [dayRecords]);

  // Count filled slots for each station (shown in dropdown)
  const stationFilledCount = useMemo(() => {
    const counts = new Map<string, number>();
    existingByKey.forEach((rec) => {
      counts.set(rec.stationName, (counts.get(rec.stationName) || 0) + 1);
    });
    return counts;
  }, [existingByKey]);

  // Count filled stations for each time slot (shown in dropdown)
  const slotFilledCount = useMemo(() => {
    const counts = new Map<string, number>();
    existingByKey.forEach((rec) => {
      const norm = normalizeTimeSlot(rec.timeSlot);
      counts.set(norm, (counts.get(norm) || 0) + 1);
    });
    return counts;
  }, [existingByKey]);

  const getEffectiveValue = (stationName: string, timeSlot: string): DraftEntry => {
    const key = makeKey(stationName, timeSlot);
    if (drafts[key]) return drafts[key];
    const existing = existingByKey.get(key);
    if (existing) {
      return { statuses: existing.statuses, note: existing.note || '' };
    }
    return { statuses: [], note: '' };
  };

  const isKeyDirty = (key: string): boolean => {
    const draft = drafts[key];
    if (!draft) return false;
    const existing = existingByKey.get(key);
    if (!existing) {
      return draft.statuses.length > 0;
    }
    if (draft.statuses.length === 0) return false;
    return (
      !sameStatusList(draft.statuses, existing.statuses) ||
      draft.note.trim() !== (existing.note || '').trim()
    );
  };

  const dirtyKeys = useMemo(
    () => Object.keys(drafts).filter((k) => isKeyDirty(k)),
    [drafts, existingByKey]
  );

  const updateDraft = (stationName: string, timeSlot: string, updater: (prev: DraftEntry) => DraftEntry) => {
    const key = makeKey(stationName, timeSlot);
    setDrafts((prev) => {
      const existing = existingByKey.get(key);
      const base: DraftEntry = prev[key]
        ? prev[key]
        : existing
        ? { statuses: existing.statuses, note: existing.note || '' }
        : { statuses: [], note: '' };
      const updated = updater(base);
      // Drop draft entry if it matches original saved state (or is empty for a new slot)
      if (!existing && updated.statuses.length === 0 && !updated.note.trim()) {
        const next = { ...prev };
        delete next[key];
        return next;
      }
      if (
        existing &&
        sameStatusList(updated.statuses, existing.statuses) &&
        updated.note.trim() === (existing.note || '').trim()
      ) {
        const next = { ...prev };
        delete next[key];
        return next;
      }
      return { ...prev, [key]: updated };
    });
  };

  const visibleStationsForSlot = useMemo(() => {
    const validGroupIds = new Set(sortedGroups.map((g) => g.id));
    return sortedStations.filter((st) => {
      if (filterGroupId === 'ungrouped') {
        if (st.groupId && validGroupIds.has(st.groupId)) return false;
      } else if (filterGroupId !== 'all') {
        if (st.groupId !== filterGroupId) return false;
      }
      if (stationSearch.trim()) {
        if (!st.name.toLowerCase().includes(stationSearch.trim().toLowerCase())) return false;
      }
      return true;
    });
  }, [sortedStations, sortedGroups, filterGroupId, stationSearch]);

  const handleFillEmptyNormal = () => {
    if (mode === 'by-station') {
      if (!selectedStation) return;
      setDrafts((prev) => {
        const next = { ...prev };
        TIME_SLOTS.forEach((slot) => {
          const key = makeKey(selectedStation, slot);
          const existing = existingByKey.get(key);
          const current = next[key] || (existing ? { statuses: existing.statuses, note: existing.note || '' } : null);
          if (!current || current.statuses.length === 0) {
            next[key] = { statuses: ['ปกติ'], note: current?.note || '' };
          }
        });
        return next;
      });
    } else {
      setDrafts((prev) => {
        const next = { ...prev };
        visibleStationsForSlot.forEach((st) => {
          const key = makeKey(st.name, selectedSlot);
          const existing = existingByKey.get(key);
          const current = next[key] || (existing ? { statuses: existing.statuses, note: existing.note || '' } : null);
          if (!current || current.statuses.length === 0) {
            next[key] = { statuses: ['ปกติ'], note: current?.note || '' };
          }
        });
        return next;
      });
    }
  };

  const handleSaveAll = async () => {
    if (dirtyKeys.length === 0) return;
    setStatusMessage(null);

    const [yStr] = selectedDate.split('-');
    const buddhistYear = parseInt(yStr, 10) + 543;
    const thaiFormatted = toThaiDateFormatted(selectedDate);
    const now = Date.now();

    const toSave: StationRecord[] = [];
    dirtyKeys.forEach((key, idx) => {
      const draft = drafts[key];
      if (!draft || draft.statuses.length === 0) return;
      const sepIdx = key.lastIndexOf('|');
      const stationName = key.slice(0, sepIdx);
      const normSlot = key.slice(sepIdx + 1);
      const canonicalSlot =
        TIME_SLOTS.find((s) => normalizeTimeSlot(s) === normSlot) || normSlot;
      const existing = existingByKey.get(key);

      if (existing) {
        toSave.push({
          ...existing,
          statuses: draft.statuses,
          note: draft.note.trim(),
          recordedBy: recordedBy.trim() || existing.recordedBy || 'เจ้าหน้าที่ขนถ่าย',
          updatedAt: now + idx,
        });
      } else {
        toSave.push({
          id: `REC-${now + idx}-${Math.random().toString(36).substring(2, 6)}`,
          stationName,
          dateStr: selectedDate,
          thaiDateFormatted: thaiFormatted,
          buddhistYear,
          timeSlot: canonicalSlot,
          statuses: draft.statuses,
          note: draft.note.trim(),
          recordedBy: recordedBy.trim() || 'เจ้าหน้าที่ขนถ่าย',
          createdAt: now + idx,
          updatedAt: now + idx,
          syncedToGoogleSheet: false,
        });
      }
    });

    if (toSave.length === 0) return;

    try {
      await onBatchSave(toSave, selectedDate);
      setDrafts({});
      setStatusMessage({
        type: 'success',
        text: `บันทึกแบบรวมชุดสำเร็จ ${toSave.length} รายการ (วันที่ ${thaiFormatted}) ในคำขอเดียวเรียบร้อยแล้ว`,
      });
    } catch (err: any) {
      setStatusMessage({
        type: 'error',
        text: err?.message || 'เกิดข้อผิดพลาดในการบันทึกแบบรวมชุด กรุณาลองใหม่อีกครั้ง',
      });
    }
  };

  const currentStationSavedCount = stationFilledCount.get(selectedStation) || 0;
  const currentSlotSavedCount = slotFilledCount.get(normalizeTimeSlot(selectedSlot)) || 0;

  return (
    <div className="max-w-7xl mx-auto space-y-5">
      {/* Header & Daily Date Controls */}
      <div className="bg-gradient-to-r from-emerald-700 via-teal-700 to-emerald-800 rounded-2xl p-5 sm:p-6 text-white shadow-md space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-1.5 bg-white/15 px-3 py-1 rounded-full text-xs font-medium mb-2">
              <Sparkles className="w-3.5 h-3.5 text-emerald-200" />
              <span>บันทึกแบบรวมชุด (Batch Write) • ประหยัดโควต้า Google Sheets</span>
            </div>
            <h2 className="text-xl sm:text-2xl font-bold tracking-tight">
              บันทึกสถานการณ์รายวัน ครบ 24 ช่วงเวลา
            </h2>
            <p className="text-emerald-100 text-xs sm:text-sm mt-1">
              แก้ไขได้หลายช่วงเวลาหรือหลายสถานีพร้อมกัน แล้วกดบันทึกส่งขึ้น Google Sheets ในคำขอเดียว (ไม่ติด Quota limit)
            </p>
          </div>

          <div className="bg-white/10 border border-white/20 rounded-xl px-4 py-3 text-left lg:text-right shrink-0">
            <div className="text-[11px] text-emerald-100">กำลังจัดการข้อมูลประจำวัน</div>
            <div className="text-base sm:text-lg font-bold">{toFullThaiDate(selectedDate)}</div>
            <div className="text-xs text-emerald-200 tabular-nums mt-0.5">
              บันทึกแล้วในวันนี้ทั้งหมด <strong>{dayRecords.length}</strong> รายการ
            </div>
          </div>
        </div>

        {/* Date Picker + Daily Actions Row */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pt-3 border-t border-white/15">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center bg-white rounded-xl p-1 text-slate-800 shadow-xs">
              <button
                type="button"
                onClick={() => onSelectDate(shiftIsoDate(selectedDate, -1))}
                title="วันก่อนหน้า"
                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-600 cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <div className="flex items-center gap-1.5 px-2">
                <Calendar className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <input
                  type="date"
                  value={selectedDate}
                  onChange={(e) => onSelectDate(e.target.value || todayStr)}
                  className="text-xs font-semibold text-slate-800 bg-transparent border-0 outline-hidden cursor-pointer"
                />
              </div>
              <button
                type="button"
                onClick={() => onSelectDate(shiftIsoDate(selectedDate, 1))}
                title="วันถัดไป"
                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-600 cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            {selectedDate !== todayStr && (
              <button
                type="button"
                onClick={() => onSelectDate(todayStr)}
                className="px-3 py-2 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-semibold border border-white/25 cursor-pointer"
              >
                กลับไปวันนี้
              </button>
            )}

            <button
              type="button"
              onClick={onRefreshDate}
              disabled={isLoadingDate}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-semibold border border-white/25 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoadingDate ? 'animate-spin' : ''}`} />
              <span>{isLoadingDate ? 'กำลังโหลด...' : 'รีเฟรช'}</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onExportExcel}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white hover:bg-emerald-50 text-emerald-900 text-xs font-bold shadow-xs cursor-pointer"
            >
              <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
              <span>ดาวน์โหลด Excel (.xlsx)</span>
            </button>
            <button
              type="button"
              onClick={onRequestDeleteDate}
              disabled={isSyncing}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold shadow-xs border border-rose-500 cursor-pointer disabled:opacity-60"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>ลบข้อมูลวันที่เลือก</span>
            </button>
          </div>
        </div>
      </div>

      {/* Feedback Banner */}
      {statusMessage && (
        <div
          className={`p-4 rounded-xl border text-xs sm:text-sm flex items-center justify-between gap-3 ${
            statusMessage.type === 'success'
              ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
              : 'bg-rose-50 border-rose-300 text-rose-900'
          }`}
        >
          <div className="flex items-center gap-2 font-medium">
            {statusMessage.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            )}
            <span>{statusMessage.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setStatusMessage(null)}
            className="text-xs font-bold opacity-70 hover:opacity-100 cursor-pointer"
          >
            ปิด
          </button>
        </div>
      )}

      {/* Mode Switcher & Filter Toolbar */}
      <div className="bg-white rounded-2xl border border-emerald-100 shadow-xs p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div className="inline-flex p-1 bg-slate-100 rounded-xl gap-1 self-start">
            <button
              type="button"
              onClick={() => setMode('by-station')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                mode === 'by-station'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Clock className="w-3.5 h-3.5" />
              <span>1 สถานี × 24 ช่วงเวลา</span>
            </button>
            <button
              type="button"
              onClick={() => setMode('by-slot')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                mode === 'by-slot'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>ทุกสถานี × 1 ช่วงเวลา</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleFillEmptyNormal}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-semibold cursor-pointer"
            >
              <Check className="w-3.5 h-3.5" />
              <span>
                {mode === 'by-station'
                  ? 'ตั้งเป็น "ปกติ" ทุกช่วงที่ว่าง'
                  : 'ตั้งเป็น "ปกติ" ทุกสถานีที่ว่าง'}
              </span>
            </button>
            {dirtyKeys.length > 0 && (
              <>
                <button
                  type="button"
                  disabled={isSyncing}
                  onClick={() => setDrafts({})}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 text-xs font-medium cursor-pointer disabled:opacity-50"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>ล้างที่แก้ไข ({dirtyKeys.length})</span>
                </button>
                <button
                  type="button"
                  disabled={isSyncing}
                  onClick={handleSaveAll}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs cursor-pointer disabled:opacity-50"
                >
                  {isSyncing ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Save className="w-3.5 h-3.5" />
                  )}
                  <span>{isSyncing ? 'กำลังบันทึก...' : `บันทึก (${dirtyKeys.length})`}</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* Context Selector */}
        {mode === 'by-station' ? (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
            <div className="md:col-span-2 space-y-1.5">
              <label className="block text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5 text-emerald-600" />
                <span>เลือกสถานีขนถ่าย (แสดงครบ 24 ช่วงเวลา)</span>
              </label>
              <select
                value={selectedStation}
                onChange={(e) => setSelectedStation(e.target.value)}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-sm font-medium text-slate-800 focus:bg-white focus:border-emerald-500 focus:ring-2 focus:ring-emerald-200 outline-hidden"
              >
                {sortedGroups.length > 0
                  ? groupedSections.map((sec) => (
                      <optgroup key={sec.groupId || 'ungrouped'} label={sec.groupName}>
                        {sec.stations.map((st) => {
                          const cnt = stationFilledCount.get(st.name) || 0;
                          return (
                            <option key={st.id} value={st.name}>
                              {st.order + 1}. {st.name} ({cnt}/24 ชม.)
                            </option>
                          );
                        })}
                      </optgroup>
                    ))
                  : sortedStations.map((st, idx) => {
                      const cnt = stationFilledCount.get(st.name) || 0;
                      return (
                        <option key={st.id} value={st.name}>
                          {idx + 1}. {st.name} ({cnt}/24 ชม.)
                        </option>
                      );
                    })}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-700">ผู้บันทึกข้อมูล</label>
              <input
                type="text"
                value={recordedBy}
                onChange={(e) => setRecordedBy(e.target.value)}
                placeholder="ชื่อผู้บันทึก"
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-sm text-slate-800 focus:bg-white focus:border-emerald-500 focus:ring-2 focus:ring-emerald-200 outline-hidden"
              />
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-emerald-600" />
                <span>เลือกช่วงเวลา</span>
              </label>
              <select
                value={selectedSlot}
                onChange={(e) => setSelectedSlot(e.target.value)}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-800 focus:bg-white focus:border-emerald-500 outline-hidden"
              >
                {TIME_SLOTS.map((slot) => {
                  const cnt = slotFilledCount.get(normalizeTimeSlot(slot)) || 0;
                  return (
                    <option key={slot} value={slot}>
                      {slot} ({cnt}/{sortedStations.length} สถานี)
                    </option>
                  );
                })}
              </select>
            </div>

            {sortedGroups.length > 0 && (
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700">กรองตามกลุ่ม</label>
                <select
                  value={filterGroupId}
                  onChange={(e) => setFilterGroupId(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-800 focus:bg-white outline-hidden"
                >
                  <option value="all">ทุกกลุ่ม ({sortedStations.length})</option>
                  {sortedGroups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                  <option value="ungrouped">ยังไม่จัดกลุ่ม</option>
                </select>
              </div>
            )}

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-700">ค้นหาสถานี</label>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={stationSearch}
                  onChange={(e) => setStationSearch(e.target.value)}
                  placeholder="พิมพ์ชื่อสถานี..."
                  className="w-full pl-8 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 focus:bg-white outline-hidden"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-700">ผู้บันทึกข้อมูล</label>
              <input
                type="text"
                value={recordedBy}
                onChange={(e) => setRecordedBy(e.target.value)}
                placeholder="ชื่อผู้บันทึก"
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-800 focus:bg-white outline-hidden"
              />
            </div>
          </div>
        )}

        {/* Progress Summary */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 pt-1">
          <div className="flex items-center gap-3 tabular-nums">
            {mode === 'by-station' ? (
              <span>
                ความคืบหน้า <strong>{selectedStation}</strong>:{' '}
                <strong className="text-emerald-700">{currentStationSavedCount} / 24</strong> ช่วงเวลา
              </span>
            ) : (
              <span>
                ความคืบหน้ารอบ <strong>{selectedSlot}</strong>:{' '}
                <strong className="text-emerald-700">
                  {currentSlotSavedCount} / {sortedStations.length}
                </strong>{' '}
                สถานี
              </span>
            )}
            {isLoadingDate && (
              <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                <RefreshCw className="w-3 h-3 animate-spin" /> กำลังโหลดข้อมูลจาก Sheets...
              </span>
            )}
          </div>

          <span
            className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold tabular-nums border ${
              dirtyKeys.length > 0
                ? 'bg-amber-50 text-amber-800 border-amber-300'
                : 'bg-slate-50 text-slate-500 border-slate-200'
            }`}
          >
            {dirtyKeys.length > 0
              ? `รอการบันทึก ${dirtyKeys.length} รายการ (ส่งใน 1 คำขอ)`
              : 'ไม่มีรายการแก้ไขค้างอยู่'}
          </span>
        </div>
      </div>

      {/* Main Editable Grid */}
      <div className="bg-white rounded-2xl border border-emerald-100 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-slate-700 divide-y divide-slate-100">
            <thead className="bg-emerald-50/80 text-emerald-900 font-semibold text-[11px] uppercase tracking-wider">
              <tr>
                <th className="py-3 px-3 w-11 text-center">#</th>
                <th className="py-3 px-3 min-w-[165px]">
                  {mode === 'by-station' ? 'ช่วงเวลา (24 ช่วง)' : 'ชื่อสถานีขนถ่าย'}
                </th>
                <th className="py-3 px-3 min-w-[380px]">สถานการณ์ / สถานะ (เลือกได้หลายอย่าง)</th>
                <th className="py-3 px-3 min-w-[200px]">หมายเหตุ</th>
                <th className="py-3 px-3 w-28 text-center">สถานะข้อมูล</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {mode === 'by-station'
                ? TIME_SLOTS.map((slot, idx) => {
                    const key = makeKey(selectedStation, slot);
                    const existing = existingByKey.get(key);
                    const val = getEffectiveValue(selectedStation, slot);
                    const dirty = isKeyDirty(key);
                    const photoCount =
                      (existing?.scaleImageUrl ? 1 : 0) + (existing?.craneImageUrl ? 1 : 0);

                    return (
                      <tr
                        key={slot}
                        className={`transition-colors ${
                          dirty
                            ? 'bg-amber-50/50'
                            : existing
                            ? 'bg-emerald-50/15 hover:bg-slate-50'
                            : 'hover:bg-slate-50'
                        }`}
                      >
                        <td className="py-2.5 px-3 text-center text-slate-400 font-medium tabular-nums">
                          {idx + 1}
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="font-mono font-semibold text-slate-800 flex items-center gap-1.5">
                            <Clock className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                            <span>{slot}</span>
                          </div>
                          {photoCount > 0 && (
                            <div className="text-[10px] text-slate-500 flex items-center gap-1 mt-0.5 pl-5">
                              <Camera className="w-3 h-3 text-teal-600" />
                              <span>แนบรูปแล้ว {photoCount} รูป</span>
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="flex flex-wrap gap-1.5">
                            {STATUS_LIST.map((st) => {
                              const active = val.statuses.includes(st.value);
                              return (
                                <button
                                  type="button"
                                  key={st.value}
                                  onClick={() =>
                                    updateDraft(selectedStation, slot, (prev) => ({
                                      ...prev,
                                      statuses: nextToggledStatuses(prev.statuses, st.value),
                                    }))
                                  }
                                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-all cursor-pointer ${
                                    active
                                      ? `${st.badgeBg} ring-1 ring-inset ring-current font-semibold shadow-2xs`
                                      : 'bg-white border-slate-200 text-slate-500 hover:border-slate-300 hover:text-slate-700'
                                  }`}
                                >
                                  <span
                                    className={`w-1.5 h-1.5 rounded-full ${
                                      active ? st.dotColor : 'bg-slate-300'
                                    }`}
                                  />
                                  <span>{st.label}</span>
                                </button>
                              );
                            })}
                          </div>
                        </td>
                        <td className="py-2.5 px-3">
                          <input
                            type="text"
                            value={val.note}
                            onChange={(e) =>
                              updateDraft(selectedStation, slot, (prev) => ({
                                ...prev,
                                note: e.target.value,
                              }))
                            }
                            placeholder="หมายเหตุ..."
                            className="w-full bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs text-slate-800 focus:border-emerald-500 focus:ring-1 focus:ring-emerald-200 outline-hidden"
                          />
                        </td>
                        <td className="py-2.5 px-3 text-center">
                          {dirty ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-100 text-amber-800 border border-amber-300 text-[10px] font-bold whitespace-nowrap">
                              รอการบันทึก
                            </span>
                          ) : existing ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 border border-emerald-200 text-[10px] font-semibold whitespace-nowrap">
                              <Check className="w-3 h-3" /> บันทึกแล้ว
                            </span>
                          ) : (
                            <span className="text-[10px] text-slate-400">ยังไม่บันทึก</span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                : visibleStationsForSlot.map((station, idx) => {
                    const key = makeKey(station.name, selectedSlot);
                    const existing = existingByKey.get(key);
                    const val = getEffectiveValue(station.name, selectedSlot);
                    const dirty = isKeyDirty(key);
                    const photoCount =
                      (existing?.scaleImageUrl ? 1 : 0) + (existing?.craneImageUrl ? 1 : 0);

                    return (
                      <tr
                        key={station.id}
                        className={`transition-colors ${
                          dirty
                            ? 'bg-amber-50/50'
                            : existing
                            ? 'bg-emerald-50/15 hover:bg-slate-50'
                            : 'hover:bg-slate-50'
                        }`}
                      >
                        <td className="py-2.5 px-3 text-center text-slate-400 font-medium tabular-nums">
                          {idx + 1}
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="font-semibold text-slate-800 flex items-center gap-1.5">
                            <MapPin className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                            <span>{station.name}</span>
                          </div>
                          {photoCount > 0 && (
                            <div className="text-[10px] text-slate-500 flex items-center gap-1 mt-0.5 pl-5">
                              <Camera className="w-3 h-3 text-teal-600" />
                              <span>แนบรูปแล้ว {photoCount} รูป</span>
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="flex flex-wrap gap-1.5">
                            {STATUS_LIST.map((st) => {
                              const active = val.statuses.includes(st.value);
                              return (
                                <button
                                  type="button"
                                  key={st.value}
                                  onClick={() =>
                                    updateDraft(station.name, selectedSlot, (prev) => ({
                                      ...prev,
                                      statuses: nextToggledStatuses(prev.statuses, st.value),
                                    }))
                                  }
                                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-all cursor-pointer ${
                                    active
                                      ? `${st.badgeBg} ring-1 ring-inset ring-current font-semibold shadow-2xs`
                                      : 'bg-white border-slate-200 text-slate-500 hover:border-slate-300 hover:text-slate-700'
                                  }`}
                                >
                                  <span
                                    className={`w-1.5 h-1.5 rounded-full ${
                                      active ? st.dotColor : 'bg-slate-300'
                                    }`}
                                  />
                                  <span>{st.label}</span>
                                </button>
                              );
                            })}
                          </div>
                        </td>
                        <td className="py-2.5 px-3">
                          <input
                            type="text"
                            value={val.note}
                            onChange={(e) =>
                              updateDraft(station.name, selectedSlot, (prev) => ({
                                ...prev,
                                note: e.target.value,
                              }))
                            }
                            placeholder="หมายเหตุ..."
                            className="w-full bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs text-slate-800 focus:border-emerald-500 focus:ring-1 focus:ring-emerald-200 outline-hidden"
                          />
                        </td>
                        <td className="py-2.5 px-3 text-center">
                          {dirty ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-100 text-amber-800 border border-amber-300 text-[10px] font-bold whitespace-nowrap">
                              รอการบันทึก
                            </span>
                          ) : existing ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 border border-emerald-200 text-[10px] font-semibold whitespace-nowrap">
                              <Check className="w-3 h-3" /> บันทึกแล้ว
                            </span>
                          ) : (
                            <span className="text-[10px] text-slate-400">ยังไม่บันทึก</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Sticky Bottom Batch Save Bar */}
      <div className="sticky bottom-3 z-20 bg-slate-900 text-white rounded-2xl px-4 sm:px-5 py-3.5 shadow-xl border border-slate-700 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="text-xs space-y-0.5">
          <div className="font-bold text-white tabular-nums">
            {dirtyKeys.length > 0
              ? `พร้อมบันทึก ${dirtyKeys.length} รายการ (วันที่ ${toThaiDateFormatted(selectedDate)})`
              : `เลือกสถานะในตารางด้านบนเพื่อเริ่มแก้ไข (${toThaiDateFormatted(selectedDate)})`}
          </div>
          <div className="text-[11px] text-slate-300">
            รวมทุกช่องที่แก้ไขส่งขึ้น Google Sheets ใน 1 คำขอ (Batch Update) • หากต้องการแนบรูปถ่าย ให้สลับไปโหมด "บันทึกทีละรายการ"
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {dirtyKeys.length > 0 && (
            <button
              type="button"
              disabled={isSyncing}
              onClick={() => setDrafts({})}
              className="px-3.5 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              ยกเลิกที่แก้
            </button>
          )}
          <button
            type="button"
            disabled={dirtyKeys.length === 0 || isSyncing}
            onClick={handleSaveAll}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs sm:text-sm shadow-md transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {isSyncing ? (
              <RefreshCw className="w-4 h-4 animate-spin" />
            ) : (
              <Save className="w-4 h-4" />
            )}
            <span>
              {isSyncing
                ? 'กำลังบันทึกขึ้น Google Sheets...'
                : `บันทึกทั้งหมดในครั้งเดียว (${dirtyKeys.length})`}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
