import { StationRecord, FallenCaneRecord, StationItem, StationGroup } from '../types';
import { TARGET_SPREADSHEET_ID } from './storage';
import { formatSheetDate, extractGoogleDriveFileId } from './syncSheet';

interface SheetCreationResult {
  spreadsheetId: string;
  spreadsheetUrl: string;
}

interface DriveFolderResult {
  folderId: string;
  folderUrl: string;
}

export async function createSugarcaneSheet(
  accessToken: string,
  title = 'รายงานสถานการณ์สถานีขนถ่ายอ้อย_2569-70'
): Promise<SheetCreationResult> {
  const response = await fetch('https://sheets.googleapis.com/v4/spreadsheets', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      properties: {
        title,
      },
      sheets: [
        {
          properties: {
            title: 'ข้อมูลสถานการณ์ขนถ่าย',
            gridProperties: {
              frozenRowCount: 1,
            },
          },
          data: [
            {
              startRow: 0,
              startColumn: 0,
              rowData: [
                {
                  values: [
                    { userEnteredValue: { stringValue: 'ลำดับ' } },
                    { userEnteredValue: { stringValue: 'วันที่ (พ.ศ.)' } },
                    { userEnteredValue: { stringValue: 'ช่วงเวลา' } },
                    { userEnteredValue: { stringValue: 'ชื่อสถานีขนถ่าย' } },
                    { userEnteredValue: { stringValue: 'สถานการณ์ / สถานะ' } },
                    { userEnteredValue: { stringValue: 'หมายเหตุ' } },
                    { userEnteredValue: { stringValue: 'ลิงก์รูปตาชั่ง' } },
                    { userEnteredValue: { stringValue: 'ลิงก์รูปเครน' } },
                    { userEnteredValue: { stringValue: 'ผู้บันทึก' } },
                    { userEnteredValue: { stringValue: 'เวลาบันทึกระบบ' } },
                  ],
                },
              ],
            },
          ],
        },
      ],
    }),
  });

  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(err.error?.message || 'ไม่สามารถสร้าง Google Sheet ได้');
  }

  const data = await response.json();
  return {
    spreadsheetId: data.spreadsheetId,
    spreadsheetUrl: data.spreadsheetUrl,
  };
}

export async function appendRecordToSheet(
  accessToken: string,
  spreadsheetId: string,
  record: StationRecord,
  _indexNumber: number,
  scaleDriveLink = '',
  craneDriveLink = ''
): Promise<boolean> {
  const range = 'ข้อมูลสถานการณ์ขนถ่าย!A:J';
  const rowValues = [
    record.id,
    record.thaiDateFormatted,
    record.timeSlot,
    record.stationName,
    record.statuses.join(', '),
    record.note || '-',
    scaleDriveLink || (record.scaleImageUrl ? 'มีรูปภาพในระบบ' : '-'),
    craneDriveLink || (record.craneImageUrl ? 'มีรูปภาพในระบบ' : '-'),
    record.recordedBy || 'ผู้ปฏิบัติงาน',
    new Date(record.createdAt).toLocaleString('th-TH'),
  ];

  const response = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${encodeURIComponent(
      range
    )}:append?valueInputOption=USER_ENTERED`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        values: [rowValues],
      }),
    }
  );

  return response.ok;
}

export async function createDriveFolder(
  accessToken: string,
  folderName = 'สถานีขนถ่ายอ้อย_โรงงานน้ำตาลราชสีมา_2569-70'
): Promise<DriveFolderResult> {
  // Check if exists
  const searchRes = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=name='${encodeURIComponent(
      folderName
    )}' and mimeType='application/vnd.google-apps.folder' and trashed=false&fields=files(id,webViewLink)`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );

  if (searchRes.ok) {
    const searchData = await searchRes.json();
    if (searchData.files && searchData.files.length > 0) {
      return {
        folderId: searchData.files[0].id,
        folderUrl: searchData.files[0].webViewLink,
      };
    }
  }

  const response = await fetch('https://www.googleapis.com/drive/v3/files', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name: folderName,
      mimeType: 'application/vnd.google-apps.folder',
    }),
  });

  if (!response.ok) {
    throw new Error('ไม่สามารถสร้างโฟลเดอร์ Google Drive ได้');
  }

  const data = await response.json();
  return {
    folderId: data.id,
    folderUrl: `https://drive.google.com/drive/folders/${data.id}`,
  };
}

export async function createDailyDriveFolder(
  accessToken: string,
  parentFolderId: string,
  dailyFolderName: string
): Promise<DriveFolderResult> {
  // Check if subfolder exists under parent
  const query = `name='${encodeURIComponent(
    dailyFolderName
  )}' and '${parentFolderId}' in parents and mimeType='application/vnd.google-apps.folder' and trashed=false`;

  const searchRes = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
      `name='${dailyFolderName}' and '${parentFolderId}' in parents and mimeType='application/vnd.google-apps.folder' and trashed=false`
    )}&fields=files(id,webViewLink)`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );

  if (searchRes.ok) {
    const searchData = await searchRes.json();
    if (searchData.files && searchData.files.length > 0) {
      return {
        folderId: searchData.files[0].id,
        folderUrl: searchData.files[0].webViewLink,
      };
    }
  }

  // Create subfolder under parent
  const response = await fetch('https://www.googleapis.com/drive/v3/files', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name: dailyFolderName,
      mimeType: 'application/vnd.google-apps.folder',
      parents: [parentFolderId],
    }),
  });

  if (!response.ok) {
    throw new Error('ไม่สามารถสร้างโฟลเดอร์รายวันใน Google Drive ได้');
  }

  const data = await response.json();
  return {
    folderId: data.id,
    folderUrl: `https://drive.google.com/drive/folders/${data.id}`,
  };
}

export async function uploadBase64ImageToDrive(
  accessToken: string,
  folderId: string,
  fileName: string,
  base64DataUrl: string
): Promise<{ fileId: string; webViewLink: string }> {
  // Extract mime and base64 parts
  const matches = base64DataUrl.match(/^data:(.+);base64,(.+)$/);
  const mimeType = matches ? matches[1] : 'image/jpeg';
  const base64Data = matches ? matches[2] : base64DataUrl;

  const boundary = '-------314159265358979323846';
  const delimiter = `\r\n--${boundary}\r\n`;
  const closeDelimiter = `\r\n--${boundary}--`;

  const metadata = {
    name: fileName,
    mimeType,
    parents: folderId ? [folderId] : undefined,
  };

  const multipartRequestBody =
    delimiter +
    'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
    JSON.stringify(metadata) +
    delimiter +
    `Content-Type: ${mimeType}\r\n` +
    'Content-Transfer-Encoding: base64\r\n\r\n' +
    base64Data +
    closeDelimiter;

  const response = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,webViewLink',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: multipartRequestBody,
    }
  );

  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(err.error?.message || 'ไม่สามารถอัพโหลดไฟล์รูปขึ้น Google Drive ได้');
  }

  const data = await response.json();
  return {
    fileId: data.id,
    webViewLink: data.webViewLink || `https://drive.google.com/file/d/${data.id}/view`,
  };
}

export async function createOrGetFallenCaneFolder(
  accessToken: string,
  parentFolderId: string
): Promise<DriveFolderResult> {
  const folderName = 'อ้อยตกหล่น2569/70';

  // Check if exists under parent
  const searchRes = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
      `name='${folderName}' and '${parentFolderId}' in parents and mimeType='application/vnd.google-apps.folder' and trashed=false`
    )}&fields=files(id,webViewLink)`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );

  if (searchRes.ok) {
    const searchData = await searchRes.json();
    if (searchData.files && searchData.files.length > 0) {
      return {
        folderId: searchData.files[0].id,
        folderUrl: searchData.files[0].webViewLink,
      };
    }
  }

  // Create folder under parent
  const response = await fetch('https://www.googleapis.com/drive/v3/files', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name: folderName,
      mimeType: 'application/vnd.google-apps.folder',
      parents: [parentFolderId],
    }),
  });

  if (!response.ok) {
    throw new Error('ไม่สามารถสร้างโฟลเดอร์ อ้อยตกหล่น2569/70 ใน Google Drive ได้');
  }

  const data = await response.json();
  return {
    folderId: data.id,
    folderUrl: `https://drive.google.com/drive/folders/${data.id}`,
  };
}

export async function createFallenCaneDailyDriveFolder(
  accessToken: string,
  rootFolderId: string,
  dailyFolderName: string
): Promise<DriveFolderResult> {
  // First ensure "อ้อยตกหล่น2569/70" exists inside root folder
  const fallenCaneFolder = await createOrGetFallenCaneFolder(accessToken, rootFolderId);

  // Then create or get daily subfolder inside "อ้อยตกหล่น2569/70"
  return createDailyDriveFolder(accessToken, fallenCaneFolder.folderId, dailyFolderName);
}

/**
 * Gets parent folder ID of the target Google Sheet so photos are stored in the exact same location
 */
export async function getSpreadsheetParentFolderId(
  accessToken: string,
  spreadsheetId = TARGET_SPREADSHEET_ID
): Promise<string> {
  try {
    const res = await fetch(
      `https://www.googleapis.com/drive/v3/files/${spreadsheetId}?fields=parents`,
      {
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    );
    if (res.ok) {
      const data = await res.json();
      if (data.parents && data.parents.length > 0) {
        return data.parents[0];
      }
    }
  } catch (e) {
    console.warn('Could not determine spreadsheet parent folder', e);
  }
  return 'root';
}

/**
 * Ensures that the tab "รายงานอ้อยตกหล่น" exists in the target Google Sheet
 */
export async function ensureFallenCaneSheetTab(
  accessToken: string,
  spreadsheetId = TARGET_SPREADSHEET_ID
): Promise<boolean> {
  try {
    // 1. Get spreadsheet metadata to check if sheet already exists
    const metaRes = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}?fields=sheets.properties.title`,
      {
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    );

    if (metaRes.ok) {
      const meta = await metaRes.json();
      const existingSheet = meta.sheets?.some(
        (s: any) => s.properties?.title === 'รายงานอ้อยตกหล่น'
      );
      if (existingSheet) return true;
    }

    // 2. Tab does not exist yet -> Create it with Amber header
    const addSheetRes = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}:batchUpdate`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          requests: [
            {
              addSheet: {
                properties: {
                  title: 'รายงานอ้อยตกหล่น',
                  gridProperties: {
                    frozenRowCount: 1,
                  },
                },
              },
            },
          ],
        }),
      }
    );

    // 3. Append headers to the newly created tab
    if (addSheetRes.ok) {
      const headers = [
        'รหัสบันทึก (ID)',
        'วันที่ (พ.ศ.)',
        'ชื่อสถานีขนถ่าย',
        'หมายเหตุ',
        'ลิงก์รูปอ้อยตกหล่น (Google Drive)',
        'ผู้บันทึก',
        'เวลาที่บันทึกลงระบบ',
      ];
      await fetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${encodeURIComponent(
          'รายงานอ้อยตกหล่น!A1:G1'
        )}?valueInputOption=USER_ENTERED`,
        {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            values: [headers],
          }),
        }
      );
      return true;
    }
  } catch (err) {
    console.warn('ensureFallenCaneSheetTab warning:', err);
  }
  return false;
}

/**
 * Appends a fallen cane record directly to Google Sheet (tab "รายงานอ้อยตกหล่น")
 */
export async function appendFallenCaneRecordToGoogleSheetDirect(
  accessToken: string,
  spreadsheetId = TARGET_SPREADSHEET_ID,
  record: FallenCaneRecord,
  photoDriveLink = ''
): Promise<boolean> {
  await ensureFallenCaneSheetTab(accessToken, spreadsheetId);

  const range = 'รายงานอ้อยตกหล่น!A:G';
  const rowValues = [
    record.id,
    record.thaiDateFormatted,
    record.stationName,
    record.note || '-',
    photoDriveLink || record.driveUrl || (record.imageUrl ? 'มีรูปภาพในระบบ' : '-'),
    record.recordedBy || 'ผู้ปฏิบัติงาน',
    new Date(record.createdAt).toLocaleString('th-TH'),
  ];

  const response = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${encodeURIComponent(
      range
    )}:append?valueInputOption=USER_ENTERED`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        values: [rowValues],
      }),
    }
  );

  return response.ok;
}

/**
 * Directly fetches fallen cane records from Google Sheet API if signed in
 */
export async function fetchFallenCaneRecordsFromGoogleSheetApi(
  accessToken: string,
  spreadsheetId = TARGET_SPREADSHEET_ID
): Promise<FallenCaneRecord[]> {
  try {
    const range = 'รายงานอ้อยตกหล่น!A2:G500';
    const res = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${encodeURIComponent(
        range
      )}`,
      {
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    );

    if (!res.ok) return [];

    const json = await res.json();
    if (!json.values || !Array.isArray(json.values)) return [];

    return json.values
      .map((row: any[], i: number) => {
        const id = row[0] || `FALLEN-${i}`;
        const thaiDate = row[1] || '';
        const station = row[2] || '';
        const note = row[3] || '';
        const driveUrl = row[4] || '';
        const recorder = row[5] || 'ผู้บันทึก';
        const timestamp = row[6] ? Date.parse(row[6]) : Date.now();
        const parsedDate = formatSheetDate(thaiDate);

        return {
          id,
          stationName: station,
          dateStr: parsedDate.dateStr,
          thaiDateFormatted: parsedDate.thaiFormatted || thaiDate,
          buddhistYear: parsedDate.buddhistYear,
          imageUrl: driveUrl !== '-' ? driveUrl : '',
          driveUrl: driveUrl !== '-' ? driveUrl : undefined,
          note: note !== '-' ? note : '',
          recordedBy: recorder,
          createdAt: isNaN(timestamp) ? Date.now() : timestamp,
          updatedAt: isNaN(timestamp) ? Date.now() : timestamp,
          syncedToGoogleSheet: true,
        };
      })
      .filter((r: FallenCaneRecord) => Boolean(extractGoogleDriveFileId(r.driveUrl || r.imageUrl)))
      .reverse();
  } catch (err) {
    console.warn('fetchFallenCaneRecordsFromGoogleSheetApi warning:', err);
    return [];
  }
}

/**
 * Moves a Google Drive file to trash using its URL or file ID
 */
export async function trashGoogleDriveFileByUrl(
  accessToken: string,
  url?: string
): Promise<boolean> {
  if (!accessToken || !url) return false;
  const fileId = extractGoogleDriveFileId(url);
  if (!fileId) return false;
  try {
    const res = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ trashed: true }),
      }
    );
    return res.ok;
  } catch (e) {
    console.warn('trashGoogleDriveFileByUrl warning:', e);
    return false;
  }
}

/**
 * Direct deletion of a row from a Google Sheet tab by Record ID AND trashes linked Google Drive files
 */
export async function deleteRecordFromGoogleSheetDirect(
  accessToken: string,
  spreadsheetId: string,
  recordId: string,
  tabTitle: string,
  extraDriveUrls: Array<string | undefined> = []
): Promise<boolean> {
  if (!accessToken || !spreadsheetId || !recordId) return false;
  try {
    // Also attempt to trash any Drive URLs known locally first
    for (const u of extraDriveUrls) {
      if (u) await trashGoogleDriveFileByUrl(accessToken, u);
    }

    // 1. Get spreadsheet metadata to find sheetId (numeric gid)
    const metaRes = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}?fields=sheets.properties`,
      {
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    );
    if (!metaRes.ok) return false;
    const metaJson = await metaRes.json();
    const sheetObj = metaJson.sheets?.find((s: any) => s.properties?.title === tabTitle);
    if (!sheetObj || sheetObj.properties?.sheetId === undefined) return false;
    const sheetNumericId = sheetObj.properties.sheetId;

    // 2. Fetch rows A:H to find matching row and extract any Drive URLs in the row
    const valuesRes = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${encodeURIComponent(
        tabTitle + '!A:H'
      )}`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    if (!valuesRes.ok) return false;
    const valuesJson = await valuesRes.json();
    const rows = valuesJson.values;
    if (!rows || !Array.isArray(rows)) return false;

    let rowIndex = -1;
    for (let i = 0; i < rows.length; i++) {
      if (rows[i] && String(rows[i][0]).trim() === String(recordId).trim()) {
        rowIndex = i; // 0-based index
        // Trash any Google Drive URLs stored in columns of this row
        for (const cell of rows[i]) {
          if (typeof cell === 'string' && extractGoogleDriveFileId(cell)) {
            await trashGoogleDriveFileByUrl(accessToken, cell);
          }
        }
        break;
      }
    }
    if (rowIndex <= 0) return false; // Don't delete header row (index 0) or unfound

    // 3. Send batchUpdate to delete dimension
    const delRes = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}:batchUpdate`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          requests: [
            {
              deleteDimension: {
                range: {
                  sheetId: sheetNumericId,
                  dimension: 'ROWS',
                  startIndex: rowIndex,
                  endIndex: rowIndex + 1,
                },
              },
            },
          ],
        }),
      }
    );
    return delRes.ok;
  } catch (e) {
    console.warn('deleteRecordFromGoogleSheetDirect error:', e);
    return false;
  }
}

/**
 * Ensures that the tab "ตั้งค่าสถานีขนถ่าย" exists in the target Google Sheet
 */
export async function ensureStationConfigSheetTab(
  accessToken: string,
  spreadsheetId = TARGET_SPREADSHEET_ID
): Promise<boolean> {
  try {
    const metaRes = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}?fields=sheets.properties.title`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    if (metaRes.ok) {
      const meta = await metaRes.json();
      if (meta.sheets?.some((s: any) => s.properties?.title === 'ตั้งค่าสถานีขนถ่าย')) {
        return true;
      }
    }

    const addSheetRes = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}:batchUpdate`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          requests: [
            {
              addSheet: {
                properties: {
                  title: 'ตั้งค่าสถานีขนถ่าย',
                  gridProperties: { frozenRowCount: 1 },
                },
              },
            },
          ],
        }),
      }
    );

    if (addSheetRes.ok) {
      await fetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${encodeURIComponent(
          'ตั้งค่าสถานีขนถ่าย!A1:C1'
        )}?valueInputOption=USER_ENTERED`,
        {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            values: [['คีย์ตั้งค่า', 'ข้อมูล JSON', 'อัปเดตล่าสุด']],
          }),
        }
      );
      return true;
    }
  } catch (err) {
    console.warn('ensureStationConfigSheetTab warning:', err);
  }
  return false;
}

/**
 * Saves stations & groups directly into Google Sheet tab "ตั้งค่าสถานีขนถ่าย"
 */
export async function saveStationConfigToGoogleSheetDirect(
  accessToken: string,
  spreadsheetId = TARGET_SPREADSHEET_ID,
  config: { stations: StationItem[]; groups: StationGroup[]; updatedAt: number }
): Promise<boolean> {
  if (!accessToken) return false;
  try {
    await ensureStationConfigSheetTab(accessToken, spreadsheetId);
    const jsonStr = JSON.stringify(config);
    const nowStr = new Date().toLocaleString('th-TH');
    const res = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${encodeURIComponent(
        'ตั้งค่าสถานีขนถ่าย!A2:C2'
      )}?valueInputOption=RAW`,
      {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          values: [['station_config_v1', jsonStr, nowStr]],
        }),
      }
    );
    return res.ok;
  } catch (err) {
    console.warn('saveStationConfigToGoogleSheetDirect warning:', err);
    return false;
  }
}

/**
 * Fetches stations & groups directly from Google Sheet tab "ตั้งค่าสถานีขนถ่าย"
 */
export async function fetchStationConfigFromGoogleSheetDirect(
  accessToken: string,
  spreadsheetId = TARGET_SPREADSHEET_ID
): Promise<{ stations: StationItem[]; groups: StationGroup[]; updatedAt?: number } | null> {
  if (!accessToken) return null;
  try {
    const res = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${encodeURIComponent(
        'ตั้งค่าสถานีขนถ่าย!A2:C10'
      )}`,
      {
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    );
    if (!res.ok) return null;
    const json = await res.json();
    const rows = json.values;
    if (!Array.isArray(rows)) return null;
    for (const row of rows) {
      if (row && String(row[0]).trim() === 'station_config_v1' && row[1]) {
        const parsed = JSON.parse(row[1]);
        if (parsed && Array.isArray(parsed.stations) && parsed.stations.length > 0) {
          return {
            stations: parsed.stations,
            groups: Array.isArray(parsed.groups) ? parsed.groups : [],
            updatedAt: parsed.updatedAt,
          };
        }
      }
    }
  } catch (err) {
    console.warn('fetchStationConfigFromGoogleSheetDirect warning:', err);
  }
  return null;
}
