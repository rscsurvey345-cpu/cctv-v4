import * as XLSX from 'xlsx';
import {
  StationRecord,
  FallenCaneRecord,
  StationItem,
  StationGroup,
} from '../types';
import {
  TIME_SLOTS,
  normalizeTimeSlot,
  toFullThaiDate,
  toThaiDateFormatted,
} from '../constants/stations';

/**
 * Exports a clean, multi-sheet Excel (.xlsx) workbook for the selected date,
 * including all 24 time slots (even empty slots) in both Matrix and Hourly Summary views,
 * plus detailed row-by-row records and optional fallen-cane reports.
 */
export function exportDailyReportToExcel(params: {
  dateStr: string;
  records: StationRecord[];
  stations: StationItem[];
  stationGroups: StationGroup[];
  fallenCaneRecords?: FallenCaneRecord[];
}): { fileName: string; recordCount: number } {
  const { dateStr, records, stations, stationGroups, fallenCaneRecords = [] } = params;
  const fullThaiDate = toFullThaiDate(dateStr);
  const shortThaiDate = toThaiDateFormatted(dateStr);

  const dayRecords = records.filter((r) => r.dateStr === dateStr);
  const dayFallen = fallenCaneRecords.filter((r) => r.dateStr === dateStr);

  const sortedStations = [...stations].sort((a, b) => a.order - b.order);
  const groupNameById = new Map(stationGroups.map((g) => [g.id, g.name]));
  const groupByStation = new Map<string, string>();
  sortedStations.forEach((s) => {
    groupByStation.set(s.name, s.groupId ? groupNameById.get(s.groupId) || '-' : '-');
  });

  // Include any station names appearing in dayRecords that may have been renamed/deleted
  const knownNames = new Set(sortedStations.map((s) => s.name));
  const extraStationNames: string[] = [];
  dayRecords.forEach((r) => {
    if (!knownNames.has(r.stationName) && !extraStationNames.includes(r.stationName)) {
      extraStationNames.push(r.stationName);
    }
  });
  const allStationNames = [...sortedStations.map((s) => s.name), ...extraStationNames];

  const slotIndexMap = new Map<string, number>();
  TIME_SLOTS.forEach((slot, idx) => slotIndexMap.set(normalizeTimeSlot(slot), idx));

  const wb = XLSX.utils.book_new();

  // =========================================================================
  // Sheet 1: ตาราง Matrix 24 ช่วงเวลา (สถานี x 24 ช่วงเวลา)
  // =========================================================================
  const shortSlotLabels = TIME_SLOTS.map((s) => s.replace(/\s*น\./, '').replace(/\s+/g, ''));
  const matrixLookup = new Map<string, StationRecord>();
  dayRecords.forEach((r) => {
    const key = `${r.stationName}|${normalizeTimeSlot(r.timeSlot)}`;
    const existing = matrixLookup.get(key);
    if (!existing || r.updatedAt >= existing.updatedAt) {
      matrixLookup.set(key, r);
    }
  });

  const matrixAoa: (string | number)[][] = [
    [`รายงานสถานการณ์สถานีขนถ่ายอ้อย (ครบ 24 ช่วงเวลา) — โรงงานน้ำตาลราชสีมา ปีการผลิต 2569/70`],
    [`ประจำ${fullThaiDate} (${dateStr}) • จำนวนรายงานที่บันทึก: ${dayRecords.length} รายการ`],
    [],
    ['ลำดับ', 'กลุ่มสถานี', 'ชื่อสถานีขนถ่าย', ...shortSlotLabels, 'รายงาน(ชม.)', 'ปกติ', 'หยุดรอ/ขัดข้อง'],
  ];

  allStationNames.forEach((stationName, idx) => {
    let reported = 0;
    let normal = 0;
    let issues = 0;
    const slotCells = TIME_SLOTS.map((slot) => {
      const rec = matrixLookup.get(`${stationName}|${normalizeTimeSlot(slot)}`);
      if (!rec) return '';
      reported++;
      if (rec.statuses.includes('ปกติ')) normal++;
      if (rec.statuses.some((s) => ['หยุดรอรถ', 'หยุดรออ้อย', 'หยุดไม่ทราบสาเหตุ'].includes(s))) {
        issues++;
      }
      return rec.statuses.join(', ');
    });
    matrixAoa.push([
      idx + 1,
      groupByStation.get(stationName) || '-',
      stationName,
      ...slotCells,
      reported,
      normal,
      issues,
    ]);
  });

  const wsMatrix = XLSX.utils.aoa_to_sheet(matrixAoa);
  const totalMatrixCols = 3 + TIME_SLOTS.length + 3;
  wsMatrix['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: totalMatrixCols - 1 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: totalMatrixCols - 1 } },
  ];
  wsMatrix['!cols'] = [
    { wch: 7 },
    { wch: 18 },
    { wch: 26 },
    ...TIME_SLOTS.map(() => ({ wch: 13 })),
    { wch: 11 },
    { wch: 8 },
    { wch: 13 },
  ];
  XLSX.utils.book_append_sheet(wb, wsMatrix, 'ตาราง24ช่วงเวลา');

  // =========================================================================
  // Sheet 2: สรุปรายชั่วโมง (ครบทั้ง 24 ช่วงเวลา)
  // =========================================================================
  const hourlyAoa: (string | number)[][] = [
    [`สรุปสถานการณ์รายชั่วโมง (ครบ 24 ช่วงเวลา) — ${fullThaiDate}`],
    [`โรงงานน้ำตาลราชสีมา ปีการผลิต 2569/70`],
    [],
    [
      'ลำดับ',
      'ช่วงเวลา',
      'รายงานทั้งหมด',
      'ปกติ',
      'หยุดรอรถ',
      'หยุดรออ้อย',
      'หยุดไม่ทราบสาเหตุ',
      'offline',
      'ปิดเครน',
      'จำนวนรูปแนบ',
    ],
  ];

  let sumTotal = 0;
  let sumNormal = 0;
  let sumWaitTruck = 0;
  let sumWaitCane = 0;
  let sumUnknown = 0;
  let sumOffline = 0;
  let sumClosed = 0;
  let sumPhotos = 0;

  TIME_SLOTS.forEach((slot, idx) => {
    const slotRecs = dayRecords.filter(
      (r) => normalizeTimeSlot(r.timeSlot) === normalizeTimeSlot(slot)
    );
    const cNormal = slotRecs.filter((r) => r.statuses.includes('ปกติ')).length;
    const cTruck = slotRecs.filter((r) => r.statuses.includes('หยุดรอรถ')).length;
    const cCane = slotRecs.filter((r) => r.statuses.includes('หยุดรออ้อย')).length;
    const cUnknown = slotRecs.filter((r) => r.statuses.includes('หยุดไม่ทราบสาเหตุ')).length;
    const cOffline = slotRecs.filter((r) => r.statuses.includes('offline')).length;
    const cClosed = slotRecs.filter((r) => r.statuses.includes('ปิดเครน')).length;
    const cPhotos = slotRecs.reduce(
      (acc, r) => acc + (r.scaleImageUrl ? 1 : 0) + (r.craneImageUrl ? 1 : 0),
      0
    );

    sumTotal += slotRecs.length;
    sumNormal += cNormal;
    sumWaitTruck += cTruck;
    sumWaitCane += cCane;
    sumUnknown += cUnknown;
    sumOffline += cOffline;
    sumClosed += cClosed;
    sumPhotos += cPhotos;

    hourlyAoa.push([
      idx + 1,
      slot,
      slotRecs.length,
      cNormal,
      cTruck,
      cCane,
      cUnknown,
      cOffline,
      cClosed,
      cPhotos,
    ]);
  });

  hourlyAoa.push([
    '',
    'รวมทั้งหมดตลอด 24 ชม.',
    sumTotal,
    sumNormal,
    sumWaitTruck,
    sumWaitCane,
    sumUnknown,
    sumOffline,
    sumClosed,
    sumPhotos,
  ]);

  const wsHourly = XLSX.utils.aoa_to_sheet(hourlyAoa);
  wsHourly['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 9 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: 9 } },
  ];
  wsHourly['!cols'] = [
    { wch: 8 },
    { wch: 20 },
    { wch: 15 },
    { wch: 10 },
    { wch: 12 },
    { wch: 12 },
    { wch: 18 },
    { wch: 10 },
    { wch: 10 },
    { wch: 13 },
  ];
  XLSX.utils.book_append_sheet(wb, wsHourly, 'สรุปรายชั่วโมง');

  // =========================================================================
  // Sheet 3: รายละเอียดรายรายการ
  // =========================================================================
  const sortedDayRecords = [...dayRecords].sort((a, b) => {
    const slotDiff =
      (slotIndexMap.get(normalizeTimeSlot(a.timeSlot)) ?? 99) -
      (slotIndexMap.get(normalizeTimeSlot(b.timeSlot)) ?? 99);
    if (slotDiff !== 0) return slotDiff;
    return a.stationName.localeCompare(b.stationName, 'th');
  });

  const detailAoa: (string | number)[][] = [
    [`รายละเอียดบันทึกสถานการณ์สถานีขนถ่ายอ้อย — ${fullThaiDate}`],
    [`ส่งออกเมื่อ: ${new Date().toLocaleString('th-TH')} • ทั้งหมด ${sortedDayRecords.length} รายการ`],
    [],
    [
      'ลำดับ',
      'วันที่ (พ.ศ.)',
      'ช่วงเวลา',
      'กลุ่มสถานี',
      'ชื่อสถานีขนถ่าย',
      'สถานการณ์ / สถานะ',
      'หมายเหตุ',
      'ลิงก์รูปตาชั่ง',
      'ลิงก์รูปเครน',
      'ผู้บันทึก',
      'เวลาบันทึก',
    ],
  ];

  sortedDayRecords.forEach((r, idx) => {
    detailAoa.push([
      idx + 1,
      r.thaiDateFormatted || shortThaiDate,
      r.timeSlot,
      groupByStation.get(r.stationName) || '-',
      r.stationName,
      r.statuses.join(', '),
      r.note || '-',
      r.scaleImageUrl?.startsWith('http')
        ? r.scaleImageUrl
        : r.scaleImageUrl
        ? 'มีรูปภาพ (ในระบบ)'
        : '-',
      r.craneImageUrl?.startsWith('http')
        ? r.craneImageUrl
        : r.craneImageUrl
        ? 'มีรูปภาพ (ในระบบ)'
        : '-',
      r.recordedBy || '-',
      new Date(r.createdAt).toLocaleString('th-TH'),
    ]);
  });

  const wsDetail = XLSX.utils.aoa_to_sheet(detailAoa);
  wsDetail['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 10 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: 10 } },
  ];
  wsDetail['!cols'] = [
    { wch: 7 },
    { wch: 15 },
    { wch: 18 },
    { wch: 18 },
    { wch: 26 },
    { wch: 24 },
    { wch: 30 },
    { wch: 34 },
    { wch: 34 },
    { wch: 16 },
    { wch: 20 },
  ];
  XLSX.utils.book_append_sheet(wb, wsDetail, 'รายละเอียดทั้งหมด');

  // =========================================================================
  // Sheet 4 (Optional): รายงานอ้อยตกหล่นประจำวัน
  // =========================================================================
  if (dayFallen.length > 0) {
    const fallenAoa: (string | number)[][] = [
      [`รายงานอ้อยตกหล่นประจำสถานีขนถ่าย — ${fullThaiDate}`],
      [`จำนวนทั้งหมด ${dayFallen.length} รายการ`],
      [],
      ['ลำดับ', 'วันที่ (พ.ศ.)', 'ชื่อสถานีขนถ่าย', 'หมายเหตุ / จุดที่พบ', 'ลิงก์รูปภาพ', 'ผู้บันทึก', 'เวลาบันทึก'],
    ];
    dayFallen.forEach((f, idx) => {
      fallenAoa.push([
        idx + 1,
        f.thaiDateFormatted || shortThaiDate,
        f.stationName,
        f.note || '-',
        (f.driveUrl || f.imageUrl)?.startsWith('http')
          ? f.driveUrl || f.imageUrl
          : 'มีรูปภาพ (ในระบบ)',
        f.recordedBy || '-',
        new Date(f.createdAt).toLocaleString('th-TH'),
      ]);
    });
    const wsFallen = XLSX.utils.aoa_to_sheet(fallenAoa);
    wsFallen['!merges'] = [
      { s: { r: 0, c: 0 }, e: { r: 0, c: 6 } },
      { s: { r: 1, c: 0 }, e: { r: 1, c: 6 } },
    ];
    wsFallen['!cols'] = [
      { wch: 7 },
      { wch: 15 },
      { wch: 26 },
      { wch: 34 },
      { wch: 38 },
      { wch: 16 },
      { wch: 20 },
    ];
    XLSX.utils.book_append_sheet(wb, wsFallen, 'อ้อยตกหล่น');
  }

  const fileName = `รายงานสถานีขนถ่ายอ้อย_${dateStr}.xlsx`;
  XLSX.writeFile(wb, fileName);
  return { fileName, recordCount: dayRecords.length };
}
