import React from 'react';
import { AlertCircle, RefreshCw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    let friendly = error.message || 'เกิดข้อผิดพลาดในการเชื่อมต่อระบบฐานข้อมูล';
    const isQuota = (msg: string) => {
      const lower = msg.toLowerCase();
      return (
        lower.includes('quota') ||
        lower.includes('resource-exhausted') ||
        lower.includes('free daily read units')
      );
    };
    try {
      const parsed = JSON.parse(error.message);
      if (parsed && parsed.error) {
        const errStr = String(parsed.error);
        if (isQuota(errStr)) {
          friendly =
            'โควต้าอ่านข้อมูลฟรีประจำวันของ Google Firebase เต็มชั่วคราว ระบบจะรีเซ็ตใหม่อัตโนมัติในวันถัดไป กรุณากดโหลดหน้าใหม่เพื่อใช้งานข้อมูลที่เก็บไว้ในเครื่อง';
        } else if (errStr.includes('Missing or insufficient permissions')) {
          friendly = `ไม่สามารถเข้าถึงข้อมูล (${parsed.operationType || 'read'}: ${parsed.path || 'Firestore'}) ได้ กรุณาตรวจสอบกฎความปลอดภัย (Firestore Rules) ของโปรเจกต์ Firebase`;
        } else {
          friendly = errStr;
        }
      }
    } catch {
      if (isQuota(friendly)) {
        friendly =
          'โควต้าอ่านข้อมูลฟรีประจำวันของ Google Firebase เต็มชั่วคราว ระบบจะรีเซ็ตใหม่อัตโนมัติในวันถัดไป กรุณากดโหลดหน้าใหม่เพื่อใช้งานข้อมูลที่เก็บไว้ในเครื่อง';
      }
    }
    return { hasError: true, message: friendly };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-white rounded-2xl border border-rose-200 shadow-lg p-6 text-center space-y-4">
            <div className="w-12 h-12 rounded-full bg-rose-100 text-rose-600 flex items-center justify-center mx-auto">
              <AlertCircle className="w-6 h-6" />
            </div>
            <h2 className="text-lg font-bold text-slate-900">พบปัญหาการเชื่อมต่อฐานข้อมูล</h2>
            <p className="text-xs text-slate-600 leading-relaxed break-words">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
              <span>โหลดหน้าใหม่</span>
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
