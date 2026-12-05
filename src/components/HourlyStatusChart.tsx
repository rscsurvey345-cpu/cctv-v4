import React, { useMemo, useRef, useState } from 'react';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from 'recharts';
import {
  ChevronLeft,
  ChevronRight,
  Calendar,
  TrendingUp,
  BarChart3,
  Clock,
  RefreshCw,
} from 'lucide-react';
import { StationRecord } from '../types';
import { getCurrentThaiDate, toThaiDateFormatted } from '../constants/stations';

type ChartKind = 'line' | 'bar';

type SeriesKey =
  | 'normal'
  | 'waitCane'
  | 'waitTruck'
  | 'offline'
  | 'unknownStop'
  | 'other';

interface SeriesConfig {
  key: SeriesKey;
  label: string;
  color: string;
  swatchClass: string;
  dashClass?: string;
  dash?: string;
}

// โทนสีพาสเทลตามที่กำหนด:
// ปกติ = เขียว, รออ้อย = ส้ม, รอรถ = ฟ้า, offline = ดำ, หยุดไม่ทราบสาเหตุ = ม่วง, อื่น ๆ = เทา
const SERIES_CONFIG: SeriesConfig[] = [
  {
    key: 'normal',
    label: 'ปกติ',
    color: '#6FD49B',
    swatchClass: 'bg-[#6FD49B] border border-[#4BBD7E]',
  },
  {
    key: 'waitCane',
    label: 'หยุดรออ้อย',
    color: '#FDB46B',
    swatchClass: 'bg-[#FDB46B] border border-[#F59B42]',
  },
  {
    key: 'waitTruck',
    label: 'หยุดรอรถ',
    color: '#76C9F5',
    swatchClass: 'bg-[#76C9F5] border border-[#48B2EB]',
  },
  {
    key: 'offline',
    label: 'offline',
    color: '#3B4252',
    swatchClass: 'bg-[#3B4252] border border-[#2E3440]',
  },
  {
    key: 'unknownStop',
    label: 'หยุดไม่ทราบสาเหตุ',
    color: '#B79CED',
    swatchClass: 'bg-[#B79CED] border border-[#9B7CE3]',
  },
  {
    key: 'other',
    label: 'อื่น ๆ',
    color: '#B8C2CC',
    swatchClass: 'bg-[#B8C2CC] border border-[#94A3B8]',
  },
];

// 24 ช่วงเวลาเรียงตั้งแต่ 00:00 - 01:00 ถึง 23:00 - 00:00
const MIDNIGHT_TO_MIDNIGHT_HOURS = Array.from({ length: 24 }, (_, hour) => {
  const start = String(hour).padStart(2, '0');
  const end = String((hour + 1) % 24).padStart(2, '0');
  return {
    hour,
    label: `${start}:00 - ${end}:00`,
    shortLabel: `${start}:00-${end}:00`,
  };
});

function extractStartHour(timeSlot?: string): number | null {
  if (!timeSlot) return null;
  const cleaned = String(timeSlot).trim();
  const match = cleaned.match(/^(\d{1,2})\s*[:.]/);
  if (!match) return null;
  const h = parseInt(match[1], 10);
  if (isNaN(h)) return null;
  if (h === 24) return 0;
  if (h < 0 || h > 23) return null;
  return h;
}

function formatSlashDate(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  const [y, m, d] = parts;
  return `${d.padStart(2, '0')}/${m.padStart(2, '0')}/${y}`;
}

function shiftIsoDate(isoDate: string, deltaDays: number): string {
  const [y, m, d] = isoDate.split('-').map((n) => parseInt(n, 10));
  if (!y || !m || !d) return getCurrentThaiDate().dateStr;
  const dt = new Date(y, m - 1, d + deltaDays);
  const yr = dt.getFullYear();
  const mo = String(dt.getMonth() + 1).padStart(2, '0');
  const dy = String(dt.getDate()).padStart(2, '0');
  return `${yr}-${mo}-${dy}`;
}

interface HourlyDatum {
  hour: number;
  label: string;
  shortLabel: string;
  normal: number;
  waitCane: number;
  waitTruck: number;
  offline: number;
  unknownStop: number;
  other: number;
  recordCount: number;
}

interface HourlyStatusChartProps {
  records: StationRecord[];
  selectedDate: string;
  onChangeDate: (dateStr: string) => void;
  isLoading?: boolean;
  groupLabel?: string;
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{ dataKey?: string; value?: number; payload?: HourlyDatum }>;
}

const CustomHourlyTooltip: React.FC<CustomTooltipProps> = ({ active, payload }) => {
  if (!active || !payload || payload.length === 0) return null;
  const datum = payload[0]?.payload;
  if (!datum) return null;

  const visibleKeys = new Set(payload.map((p) => p.dataKey));

  return (
    <div className="bg-white/95 backdrop-blur-xs border border-slate-200 rounded-xl shadow-lg px-3.5 py-2.5 text-xs min-w-[205px]">
      <div className="flex items-center justify-between gap-3 border-b border-slate-100 pb-1.5 mb-2">
        <span className="font-bold text-slate-900 font-mono">{datum.label} น.</span>
        <span className="text-[11px] font-semibold text-slate-500 tabular-nums">
          {datum.recordCount} รายการ
        </span>
      </div>
      <div className="space-y-1">
        {SERIES_CONFIG.filter((s) => visibleKeys.has(s.key)).map((series) => {
          const val = datum[series.key];
          return (
            <div
              key={series.key}
              className={`flex items-center justify-between gap-4 ${
                val > 0 ? 'text-slate-800 font-semibold' : 'text-slate-400'
              }`}
            >
              <span className="inline-flex items-center gap-2">
                <span className={`w-2.5 h-2.5 rounded-xs shrink-0 ${series.swatchClass}`} />
                <span>{series.label}</span>
              </span>
              <span className="tabular-nums font-mono">{val}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export const HourlyStatusChart: React.FC<HourlyStatusChartProps> = ({
  records,
  selectedDate,
  onChangeDate,
  isLoading = false,
  groupLabel,
}) => {
  const todayStr = getCurrentThaiDate().dateStr;
  const dateInputRef = useRef<HTMLInputElement>(null);

  const [chartKind, setChartKind] = useState<ChartKind>('bar');
  const [hiddenSeries, setHiddenSeries] = useState<Set<SeriesKey>>(new Set());

  const dayRecords = useMemo(
    () => records.filter((r) => r.dateStr === selectedDate),
    [records, selectedDate]
  );

  const { hourlyData, totals, maxSingleCount, maxStackedCount } = useMemo(() => {
    const buckets: HourlyDatum[] = MIDNIGHT_TO_MIDNIGHT_HOURS.map((h) => ({
      hour: h.hour,
      label: h.label,
      shortLabel: h.shortLabel,
      normal: 0,
      waitCane: 0,
      waitTruck: 0,
      offline: 0,
      unknownStop: 0,
      other: 0,
      recordCount: 0,
    }));

    const sumTotals: Record<SeriesKey, number> = {
      normal: 0,
      waitCane: 0,
      waitTruck: 0,
      offline: 0,
      unknownStop: 0,
      other: 0,
    };

    dayRecords.forEach((rec) => {
      const hour = extractStartHour(rec.timeSlot);
      if (hour === null) return;
      const bucket = buckets[hour];
      bucket.recordCount += 1;

      const list = Array.isArray(rec.statuses) && rec.statuses.length > 0 ? rec.statuses : ['ปกติ'];
      list.forEach((rawStatus) => {
        const st = String(rawStatus || '').trim();
        if (st === 'ปกติ') {
          bucket.normal += 1;
          sumTotals.normal += 1;
        } else if (st === 'หยุดรออ้อย') {
          bucket.waitCane += 1;
          sumTotals.waitCane += 1;
        } else if (st === 'หยุดรอรถ') {
          bucket.waitTruck += 1;
          sumTotals.waitTruck += 1;
        } else if (st.toLowerCase() === 'offline') {
          bucket.offline += 1;
          sumTotals.offline += 1;
        } else if (st === 'หยุดไม่ทราบสาเหตุ') {
          bucket.unknownStop += 1;
          sumTotals.unknownStop += 1;
        } else {
          // รวม 'ปิดเครน' และสถานะอื่น ๆ
          bucket.other += 1;
          sumTotals.other += 1;
        }
      });
    });

    let maxSingle = 0;
    let maxStacked = 0;
    buckets.forEach((b) => {
      const vals = [b.normal, b.waitCane, b.waitTruck, b.offline, b.unknownStop, b.other];
      const localMax = Math.max(...vals);
      const localSum = vals.reduce((a, c) => a + c, 0);
      if (localMax > maxSingle) maxSingle = localMax;
      if (localSum > maxStacked) maxStacked = localSum;
    });

    return {
      hourlyData: buckets,
      totals: sumTotals,
      maxSingleCount: maxSingle,
      maxStackedCount: maxStacked,
    };
  }, [dayRecords]);

  const toggleSeries = (key: SeriesKey) => {
    setHiddenSeries((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else if (next.size < SERIES_CONFIG.length - 1) {
        next.add(key);
      }
      return next;
    });
  };

  const openDatePicker = () => {
    const input = dateInputRef.current;
    if (!input) return;
    if (typeof input.showPicker === 'function') {
      try {
        input.showPicker();
        return;
      } catch {
        // fallback below
      }
    }
    input.focus();
    input.click();
  };

  const isToday = selectedDate === todayStr;
  const visibleSeries = SERIES_CONFIG.filter((s) => !hiddenSeries.has(s.key));
  const yAxisMax =
    chartKind === 'bar'
      ? Math.max(4, Math.ceil((maxStackedCount || 1) * 1.15))
      : Math.max(4, Math.ceil((maxSingleCount || 1) * 1.15));

  return (
    <div className="bg-white rounded-2xl p-5 sm:p-6 border border-emerald-100 shadow-xs space-y-4">
      {/* Header + Date Stepper + Chart Type Switch */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3.5 border-b border-slate-100 pb-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
            <Clock className="w-5 h-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm sm:text-base font-bold text-slate-900 tracking-tight">
                กราฟสถานะรายชั่วโมง (00:00 - 01:00 ถึง 23:00 - 00:00 น.)
              </h3>
              {isLoading && (
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700">
                  <RefreshCw className="w-3 h-3 animate-spin" />
                  กำลังโหลด...
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              เฉพาะข้อมูลวันที่{' '}
              <strong className="text-slate-700">{toThaiDateFormatted(selectedDate)}</strong>
              {groupLabel ? ` • กลุ่ม: ${groupLabel}` : ''} • รวม{' '}
              <strong className="text-emerald-700">{dayRecords.length}</strong> รายการ
            </p>
          </div>
        </div>

        {/* Controls: < 05/12/2026 > + วันนี้ + กราฟเส้น/กราฟแท่ง */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Date Stepper Tab (< DD/MM/YYYY >) */}
          <div className="inline-flex items-center bg-slate-50 border border-slate-200 rounded-xl p-0.5 shadow-2xs">
            <button
              type="button"
              onClick={() => onChangeDate(shiftIsoDate(selectedDate, -1))}
              title="วันก่อนหน้า"
              aria-label="วันก่อนหน้า"
              className="p-1.5 rounded-lg text-slate-600 hover:bg-white hover:text-slate-900 transition-colors cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            <div className="relative">
              <button
                type="button"
                onClick={openDatePicker}
                title="คลิกเพื่อเลือกวันที่จากปฏิทิน"
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold text-slate-800 hover:bg-white transition-colors font-mono tabular-nums cursor-pointer"
              >
                <Calendar className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span>{formatSlashDate(selectedDate)}</span>
              </button>
              <input
                ref={dateInputRef}
                type="date"
                value={selectedDate}
                onChange={(e) => {
                  if (e.target.value) onChangeDate(e.target.value);
                }}
                aria-label="เลือกวันที่สำหรับกราฟรายชั่วโมง"
                className="sr-only"
                tabIndex={-1}
              />
            </div>

            <button
              type="button"
              onClick={() => onChangeDate(shiftIsoDate(selectedDate, 1))}
              title="วันถัดไป"
              aria-label="วันถัดไป"
              className="p-1.5 rounded-lg text-slate-600 hover:bg-white hover:text-slate-900 transition-colors cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          {/* "วันนี้" Button */}
          <button
            type="button"
            onClick={() => onChangeDate(todayStr)}
            disabled={isToday}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors ${
              isToday
                ? 'bg-emerald-50 border-emerald-200 text-emerald-700 cursor-default'
                : 'bg-white border-slate-200 text-slate-700 hover:border-emerald-400 hover:text-emerald-800 hover:bg-emerald-50/50 cursor-pointer'
            }`}
          >
            วันนี้
          </button>

          {/* Toggle: กราฟเส้น / กราฟแท่ง */}
          <div className="inline-flex items-center bg-slate-100 p-0.5 rounded-xl border border-slate-200">
            <button
              type="button"
              onClick={() => setChartKind('line')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                chartKind === 'line'
                  ? 'bg-white text-emerald-800 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <TrendingUp className="w-3.5 h-3.5" />
              <span>กราฟเส้น</span>
            </button>
            <button
              type="button"
              onClick={() => setChartKind('bar')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                chartKind === 'bar'
                  ? 'bg-white text-emerald-800 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <BarChart3 className="w-3.5 h-3.5" />
              <span>กราฟแท่ง</span>
            </button>
          </div>
        </div>
      </div>

      {/* Interactive Pastel Status Legend */}
      <div className="flex flex-wrap items-center gap-2">
        {SERIES_CONFIG.map((series) => {
          const isHidden = hiddenSeries.has(series.key);
          return (
            <button
              key={series.key}
              type="button"
              onClick={() => toggleSeries(series.key)}
              title={isHidden ? `แสดง "${series.label}"` : `ซ่อน "${series.label}"`}
              className={`inline-flex items-center gap-2 px-2.5 py-1 rounded-lg border text-xs transition-all cursor-pointer ${
                isHidden
                  ? 'bg-slate-50 border-slate-200 text-slate-400 opacity-55 line-through'
                  : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300 shadow-2xs'
              }`}
            >
              {chartKind === 'line' && series.dash ? (
                <span
                  className={`w-4 h-0 border-t-2 border-dashed shrink-0 ${series.dashClass || ''}`}
                />
              ) : (
                <span className={`w-3 h-3 rounded-xs shrink-0 ${series.swatchClass}`} />
              )}
              <span className="font-medium">{series.label}</span>
              <span className="text-[11px] font-bold font-mono tabular-nums text-slate-500">
                {totals[series.key]}
              </span>
            </button>
          );
        })}
      </div>

      {/* Responsive Scrollable 24-Hour Chart Canvas */}
      <div className="relative">
        <div className="overflow-x-auto pb-1">
          <div className="min-w-[820px] h-[340px]">
            <ResponsiveContainer width="100%" height="100%">
              {chartKind === 'line' ? (
                <LineChart
                  data={hourlyData}
                  margin={{ top: 12, right: 16, left: -12, bottom: 48 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis
                    dataKey="shortLabel"
                    interval={0}
                    angle={-40}
                    textAnchor="end"
                    height={56}
                    tick={{ fontSize: 10, fill: '#475569' }}
                    tickLine={{ stroke: '#cbd5e1' }}
                    axisLine={{ stroke: '#cbd5e1' }}
                  />
                  <YAxis
                    allowDecimals={false}
                    domain={[0, yAxisMax]}
                    tick={{ fontSize: 11, fill: '#475569' }}
                    tickLine={false}
                    axisLine={{ stroke: '#cbd5e1' }}
                  />
                  <Tooltip content={<CustomHourlyTooltip />} />
                  {visibleSeries.map((series) => (
                    <Line
                      key={series.key}
                      type="monotone"
                      dataKey={series.key}
                      name={series.label}
                      stroke={series.color}
                      strokeWidth={series.key === 'normal' ? 2.8 : 2.3}
                      strokeDasharray={series.dash}
                      dot={{ r: 3, fill: series.color, strokeWidth: 1, stroke: '#ffffff' }}
                      activeDot={{ r: 5.5, fill: series.color, stroke: '#ffffff', strokeWidth: 2 }}
                      isAnimationActive={false}
                    />
                  ))}
                </LineChart>
              ) : (
                <BarChart
                  data={hourlyData}
                  margin={{ top: 12, right: 16, left: -12, bottom: 48 }}
                  barCategoryGap="22%"
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis
                    dataKey="shortLabel"
                    interval={0}
                    angle={-40}
                    textAnchor="end"
                    height={56}
                    tick={{ fontSize: 10, fill: '#475569' }}
                    tickLine={{ stroke: '#cbd5e1' }}
                    axisLine={{ stroke: '#cbd5e1' }}
                  />
                  <YAxis
                    allowDecimals={false}
                    domain={[0, yAxisMax]}
                    tick={{ fontSize: 11, fill: '#475569' }}
                    tickLine={false}
                    axisLine={{ stroke: '#cbd5e1' }}
                  />
                  <Tooltip
                    content={<CustomHourlyTooltip />}
                    cursor={{ fill: 'rgba(148, 163, 184, 0.12)' }}
                  />
                  {visibleSeries.map((series, idx) => {
                    const isTop = idx === visibleSeries.length - 1;
                    return (
                      <Bar
                        key={series.key}
                        dataKey={series.key}
                        name={series.label}
                        stackId="hourly-status"
                        fill={series.color}
                        stroke="#ffffff"
                        strokeWidth={0.75}
                        radius={isTop ? [4, 4, 0, 0] : [0, 0, 0, 0]}
                        isAnimationActive={false}
                      />
                    );
                  })}
                </BarChart>
              )}
            </ResponsiveContainer>
          </div>
        </div>

        {/* Empty-state overlay when the selected date has no records */}
        {!isLoading && dayRecords.length === 0 && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none pb-10">
            <div className="bg-white/92 backdrop-blur-xs border border-slate-200 rounded-xl px-5 py-3 text-center shadow-xs">
              <p className="text-xs font-semibold text-slate-700">
                ยังไม่มีข้อมูลรายงานของวันที่ {formatSlashDate(selectedDate)} ({toThaiDateFormatted(selectedDate)})
              </p>
              <p className="text-[11px] text-slate-400 mt-0.5">
                กดปุ่ม &lt; ด้านบนเพื่อดูข้อมูลวันก่อนหน้า หรือเลือกวันที่จากปฏิทิน
              </p>
            </div>
          </div>
        )}
      </div>

      <p className="text-[11px] text-slate-400 flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100">
        <span>* คลิกที่ชื่อสถานะด้านบนเพื่อซ่อนหรือแสดงเส้น/แท่งเฉพาะรายการที่ต้องการ</span>
        <span>หมายเหตุ: "อื่น ๆ" รวมสถานะปิดเครนและสถานะเพิ่มเติม</span>
      </p>
    </div>
  );
};
