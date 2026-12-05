import React from 'react';
import { ViewTab } from '../types';
import {
  ClipboardEdit,
  TableProperties,
  BarChart3,
  Sparkles,
  CheckCircle2,
  RefreshCw,
  AlertTriangle,
  Settings,
  FileSpreadsheet,
} from 'lucide-react';

interface HeaderProps {
  currentTab: ViewTab;
  onTabChange: (tab: ViewTab) => void;
  stationCount?: number;
  onRefreshFromGoogle?: () => void;
  isRefreshing?: boolean;
  lastRefreshed?: string;
  hasSyncError?: boolean;
}

export const Header: React.FC<HeaderProps> = ({
  currentTab,
  onTabChange,
  stationCount = 43,
  onRefreshFromGoogle,
  isRefreshing = false,
  lastRefreshed = '',
  hasSyncError = false,
}) => {
  return (
    <header className="bg-white border-b border-emerald-100 shadow-xs sticky top-0 z-30">
      {/* Top Utility Bar */}
      <div className="bg-emerald-800 text-emerald-50 px-4 py-1.5 text-xs">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1 bg-emerald-700/80 px-2 py-0.5 rounded-full font-medium">
              <Sparkles className="w-3 h-3 text-emerald-300" />
              ปีการผลิต 2569/70
            </span>
            <span className="hidden sm:inline text-emerald-200">|</span>
            <span className="hidden sm:inline">
              โรงงานน้ำตาลราชสีมา ({stationCount} สถานีขนถ่ายอ้อย)
            </span>
          </div>

          <div className="flex items-center gap-2">
            {onRefreshFromGoogle && (
              <button
                onClick={onRefreshFromGoogle}
                disabled={isRefreshing}
                title="ดึงข้อมูลล่าสุดของวันที่เลือกจาก Google Sheets"
                className="flex items-center gap-1.5 bg-emerald-700/80 hover:bg-emerald-600 text-emerald-100 hover:text-white px-2.5 py-0.5 rounded-full transition-colors font-medium border border-emerald-600/60 cursor-pointer text-xs disabled:opacity-60"
              >
                <RefreshCw
                  className={`w-3 h-3 text-emerald-300 ${isRefreshing ? 'animate-spin' : ''}`}
                />
                <span>{isRefreshing ? 'กำลังโหลด...' : 'รีเฟรช'}</span>
                {lastRefreshed && (
                  <span className="hidden md:inline text-[10px] text-emerald-300 ml-0.5">
                    ({lastRefreshed})
                  </span>
                )}
              </button>
            )}

            <button
              type="button"
              onClick={() => onTabChange('appsscript')}
              className={`flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border cursor-pointer transition-colors ${
                hasSyncError
                  ? 'bg-amber-600/90 border-amber-400 text-amber-50 hover:bg-amber-500'
                  : 'bg-emerald-900/60 border-emerald-700/50 hover:bg-emerald-700/80'
              }`}
              title="ตั้งค่า Google Sheets และคัดลอกโค้ด Apps Script"
            >
              {hasSyncError ? (
                <AlertTriangle className="w-3.5 h-3.5 text-amber-200 shrink-0" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              )}
              <span>{hasSyncError ? 'ตรวจสอบ Google Sheets' : 'Google Sheets • รายวัน'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Main Header Brand & Navigation */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex flex-col md:flex-row md:items-center justify-between py-3 gap-3">
          {/* Logo & Title */}
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-emerald-500 to-teal-600 flex items-center justify-center text-white shadow-md shadow-emerald-200/50 shrink-0">
              <svg
                className="w-6 h-6"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <path
                  d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"
                  strokeLinecap="round"
                />
              </svg>
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-lg sm:text-xl font-bold text-slate-900 tracking-tight">
                  สถานการณ์สถานีขนถ่ายอ้อย
                </h1>
                <span className="hidden sm:inline-block text-[11px] bg-emerald-100 text-emerald-800 font-semibold px-2 py-0.5 rounded-md border border-emerald-200 tabular-nums">
                  {stationCount} สถานี
                </span>
              </div>
              <p className="text-xs text-slate-500">
                โรงงานน้ำตาลราชสีมา • บันทึกรายวันครบ 24 ช่วงเวลาผ่าน Google Sheets
              </p>
            </div>
          </div>

          {/* Navigation Tabs */}
          <nav className="flex items-center flex-wrap gap-1.5 pb-1 md:pb-0">
            <button
              id="tab-record"
              onClick={() => onTabChange('record')}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm font-medium transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                currentTab === 'record'
                  ? 'bg-emerald-600 text-white shadow-sm shadow-emerald-600/30'
                  : 'text-slate-600 hover:bg-emerald-50 hover:text-emerald-800'
              }`}
            >
              <ClipboardEdit className="w-4 h-4" />
              <span>บันทึกข้อมูล</span>
            </button>

            <button
              id="tab-fallen-cane"
              onClick={() => onTabChange('fallen-cane')}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm font-medium transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                currentTab === 'fallen-cane'
                  ? 'bg-amber-600 text-white shadow-sm shadow-amber-600/30'
                  : 'text-slate-600 hover:bg-amber-50 hover:text-amber-800'
              }`}
            >
              <AlertTriangle
                className={`w-4 h-4 ${
                  currentTab === 'fallen-cane' ? 'text-white' : 'text-amber-500'
                }`}
              />
              <span>อ้อยตกหล่น</span>
            </button>

            <button
              id="tab-table"
              onClick={() => onTabChange('table')}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm font-medium transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                currentTab === 'table'
                  ? 'bg-emerald-600 text-white shadow-sm shadow-emerald-600/30'
                  : 'text-slate-600 hover:bg-emerald-50 hover:text-emerald-800'
              }`}
            >
              <TableProperties className="w-4 h-4" />
              <span>ตารางข้อมูล</span>
            </button>

            <button
              id="tab-dashboard"
              onClick={() => onTabChange('dashboard')}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm font-medium transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                currentTab === 'dashboard'
                  ? 'bg-emerald-600 text-white shadow-sm shadow-emerald-600/30'
                  : 'text-slate-600 hover:bg-emerald-50 hover:text-emerald-800'
              }`}
            >
              <BarChart3 className="w-4 h-4" />
              <span>แดชบอร์ด</span>
            </button>

            <button
              id="tab-settings"
              onClick={() => onTabChange('settings')}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm font-medium transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                currentTab === 'settings'
                  ? 'bg-emerald-600 text-white shadow-sm shadow-emerald-600/30'
                  : 'text-slate-600 hover:bg-emerald-50 hover:text-emerald-800'
              }`}
            >
              <Settings className="w-4 h-4" />
              <span>ตั้งค่าสถานี</span>
            </button>

            <button
              id="tab-appsscript"
              onClick={() => onTabChange('appsscript')}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm font-medium transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                currentTab === 'appsscript'
                  ? 'bg-teal-700 text-white shadow-sm shadow-teal-700/30'
                  : 'text-slate-600 hover:bg-teal-50 hover:text-teal-800'
              }`}
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span>ตั้งค่า Sheets</span>
            </button>
          </nav>
        </div>
      </div>
    </header>
  );
};
