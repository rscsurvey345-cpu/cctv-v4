import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  deleteDoc,
  query,
  where,
  onSnapshot,
  writeBatch,
  serverTimestamp,
  Unsubscribe,
} from 'firebase/firestore';
import { db, auth } from './firebase';
import {
  StationRecord,
  FallenCaneRecord,
  StationItem,
  StationGroup,
  StatusType,
} from '../types';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

function sanitizeId(rawId: string, fallbackPrefix: string): string {
  const cleaned = String(rawId || '')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 120);
  if (cleaned.length >= 1) return cleaned;
  return `${fallbackPrefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function clampStr(val: unknown, maxLen: number): string {
  if (val === undefined || val === null) return '';
  return String(val).slice(0, maxLen);
}

function sanitizeDateStr(val: unknown): string {
  const str = String(val || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}`;
}

function sanitizeBuddhistYear(val: unknown, dateStr: string): number {
  const num = Number(val);
  if (Number.isInteger(num) && num >= 2500 && num <= 2700) return num;
  const y = parseInt(dateStr.split('-')[0], 10);
  return isNaN(y) ? 2569 : y + 543;
}

function buildStationRecordPayload(
  rec: StationRecord,
  isCreate: boolean,
  existingServerCreatedAt?: any
) {
  const dateStr = sanitizeDateStr(rec.dateStr);
  const statuses = (Array.isArray(rec.statuses) ? rec.statuses : ['ปกติ'])
    .map((s) => clampStr(s, 60).trim())
    .filter(Boolean)
    .slice(0, 10);

  const safeId = sanitizeId(rec.id, 'REC');
  const scaleUrl = clampStr(rec.scaleImageUrl, 260000);
  const craneUrl = clampStr(rec.craneImageUrl, 260000);

  const payload: Record<string, any> = {
    id: safeId,
    stationName: clampStr(rec.stationName || 'ไม่ระบุสถานี', 160).trim() || 'ไม่ระบุสถานี',
    dateStr,
    thaiDateFormatted: clampStr(rec.thaiDateFormatted || dateStr, 80).trim() || dateStr,
    buddhistYear: sanitizeBuddhistYear(rec.buddhistYear, dateStr),
    timeSlot: clampStr(rec.timeSlot || '08:00 - 09:00 น.', 60).trim() || '08:00 - 09:00 น.',
    statuses: statuses.length > 0 ? statuses : ['ปกติ'],
    scaleImageUrl: scaleUrl,
    scaleImageName: clampStr(rec.scaleImageName, 200),
    craneImageUrl: craneUrl,
    craneImageName: clampStr(rec.craneImageName, 200),
    note: clampStr(rec.note, 1000),
    recordedBy: clampStr(rec.recordedBy || 'เจ้าหน้าที่หน้าลาน', 120),
    createdAt: Math.max(1, Math.round(Number(rec.createdAt) || Date.now())),
    updatedAt: Math.max(1, Math.round(Number(rec.updatedAt) || Date.now())),
    serverUpdatedAt: serverTimestamp(),
  };

  if (isCreate) {
    payload.serverCreatedAt = serverTimestamp();
  } else if (existingServerCreatedAt) {
    payload.serverCreatedAt = existingServerCreatedAt;
  }

  return payload;
}

function buildFallenCanePayload(
  rec: FallenCaneRecord,
  isCreate: boolean,
  existingServerCreatedAt?: any
) {
  const dateStr = sanitizeDateStr(rec.dateStr);
  const safeId = sanitizeId(rec.id, 'FALLEN');
  const imageUrl = clampStr(rec.imageUrl || rec.driveUrl, 260000) || '-';

  const payload: Record<string, any> = {
    id: safeId,
    stationName: clampStr(rec.stationName || 'ไม่ระบุสถานี', 160).trim() || 'ไม่ระบุสถานี',
    dateStr,
    thaiDateFormatted: clampStr(rec.thaiDateFormatted || dateStr, 80).trim() || dateStr,
    buddhistYear: sanitizeBuddhistYear(rec.buddhistYear, dateStr),
    imageUrl,
    imageName: clampStr(rec.imageName, 200),
    driveUrl: clampStr(rec.driveUrl || (imageUrl.startsWith('http') ? imageUrl : ''), 500),
    note: clampStr(rec.note, 1000),
    recordedBy: clampStr(rec.recordedBy || 'เจ้าหน้าที่หน้าลาน', 120),
    createdAt: Math.max(1, Math.round(Number(rec.createdAt) || Date.now())),
    updatedAt: Math.max(1, Math.round(Number(rec.updatedAt) || Date.now())),
    serverUpdatedAt: serverTimestamp(),
  };

  if (isCreate) {
    payload.serverCreatedAt = serverTimestamp();
  } else if (existingServerCreatedAt) {
    payload.serverCreatedAt = existingServerCreatedAt;
  }

  return payload;
}

function docToStationRecord(data: Record<string, any>): StationRecord {
  return {
    id: String(data.id || ''),
    stationName: String(data.stationName || ''),
    dateStr: String(data.dateStr || ''),
    thaiDateFormatted: String(data.thaiDateFormatted || ''),
    buddhistYear: Number(data.buddhistYear || 2569),
    timeSlot: String(data.timeSlot || ''),
    statuses: (Array.isArray(data.statuses) ? data.statuses : ['ปกติ']) as StatusType[],
    scaleImageUrl: data.scaleImageUrl || undefined,
    scaleImageName: data.scaleImageName || undefined,
    craneImageUrl: data.craneImageUrl || undefined,
    craneImageName: data.craneImageName || undefined,
    note: data.note || '',
    recordedBy: data.recordedBy || 'เจ้าหน้าที่หน้าลาน',
    createdAt: Number(data.createdAt || Date.now()),
    updatedAt: Number(data.updatedAt || Date.now()),
    syncedToGoogleSheet: true,
  };
}

function docToFallenCaneRecord(data: Record<string, any>): FallenCaneRecord {
  return {
    id: String(data.id || ''),
    stationName: String(data.stationName || ''),
    dateStr: String(data.dateStr || ''),
    thaiDateFormatted: String(data.thaiDateFormatted || ''),
    buddhistYear: Number(data.buddhistYear || 2569),
    imageUrl: String(data.imageUrl || ''),
    imageName: data.imageName || undefined,
    driveUrl: data.driveUrl || undefined,
    note: data.note || '',
    recordedBy: data.recordedBy || 'เจ้าหน้าที่หน้าลาน',
    createdAt: Number(data.createdAt || Date.now()),
    updatedAt: Number(data.updatedAt || Date.now()),
    syncedToGoogleSheet: true,
  };
}

// --- CRUD: Station Records ---
export async function createStationRecordInFirestore(rec: StationRecord): Promise<void> {
  const safeId = sanitizeId(rec.id, 'REC');
  const path = `station_records/${safeId}`;
  try {
    const payload = buildStationRecordPayload({ ...rec, id: safeId }, true);
    await setDoc(doc(db, 'station_records', safeId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateStationRecordInFirestore(rec: StationRecord): Promise<void> {
  const safeId = sanitizeId(rec.id, 'REC');
  const path = `station_records/${safeId}`;
  try {
    const docRef = doc(db, 'station_records', safeId);
    const snap = await getDoc(docRef);
    if (!snap.exists()) {
      const createPayload = buildStationRecordPayload({ ...rec, id: safeId }, true);
      await setDoc(docRef, createPayload);
      return;
    }
    const existingData = snap.data();
    const payload = buildStationRecordPayload(
      { ...rec, id: safeId },
      false,
      existingData.serverCreatedAt
    );
    await setDoc(docRef, payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteStationRecordInFirestore(recordId: string): Promise<void> {
  const safeId = sanitizeId(recordId, 'REC');
  const path = `station_records/${safeId}`;
  try {
    await deleteDoc(doc(db, 'station_records', safeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// --- CRUD: Fallen Cane Records ---
export async function createFallenCaneRecordInFirestore(rec: FallenCaneRecord): Promise<void> {
  const safeId = sanitizeId(rec.id, 'FALLEN');
  const path = `fallen_cane_records/${safeId}`;
  try {
    const payload = buildFallenCanePayload({ ...rec, id: safeId }, true);
    await setDoc(doc(db, 'fallen_cane_records', safeId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function deleteFallenCaneRecordInFirestore(recordId: string): Promise<void> {
  const safeId = sanitizeId(recordId, 'FALLEN');
  const path = `fallen_cane_records/${safeId}`;
  try {
    await deleteDoc(doc(db, 'fallen_cane_records', safeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// --- Shared Station Config ---
export interface FirestoreStationConfigData {
  stations: StationItem[];
  groups: StationGroup[];
  updatedAt: number;
}

export async function saveStationConfigInFirestore(config: {
  stations: StationItem[];
  groups: StationGroup[];
  updatedAt: number;
}): Promise<void> {
  const path = 'station_config/default';
  try {
    const docRef = doc(db, 'station_config', 'default');
    const normalizedStations = config.stations.slice(0, 200).map((s, idx) => ({
      id: clampStr(s.id || `ST-${idx + 1}`, 80),
      name: clampStr(s.name, 160).trim(),
      groupId: s.groupId ? clampStr(s.groupId, 80) : null,
      order: idx,
    }));
    const normalizedGroups = config.groups.slice(0, 50).map((g, idx) => ({
      id: clampStr(g.id || `GRP-${idx + 1}`, 80),
      name: clampStr(g.name, 120).trim(),
      order: idx,
    }));

    await setDoc(docRef, {
      stations: normalizedStations,
      groups: normalizedGroups,
      updatedAt: Math.max(1, Math.round(config.updatedAt || Date.now())),
      serverUpdatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

// --- Realtime Listeners (Direct Operational Sync) ---
export function subscribeStationRecordsScope(
  scope: { dateStr?: string; loadAll?: boolean },
  onData: (records: StationRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const colRef = collection(db, 'station_records');
  const q = scope.loadAll
    ? colRef
    : query(colRef, where('dateStr', '==', scope.dateStr || sanitizeDateStr('')));

  return onSnapshot(
    q,
    (snapshot) => {
      const list = snapshot.docs
        .map((d) => docToStationRecord(d.data()))
        .sort((a, b) => b.createdAt - a.createdAt);
      onData(list);
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, 'station_records');
      } catch (wrapped: any) {
        if (onError) onError(wrapped);
      }
    }
  );
}

export function subscribeFallenCaneRecords(
  onData: (records: FallenCaneRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const colRef = collection(db, 'fallen_cane_records');

  return onSnapshot(
    colRef,
    (snapshot) => {
      const list = snapshot.docs
        .map((d) => docToFallenCaneRecord(d.data()))
        .sort((a, b) => b.createdAt - a.createdAt);
      onData(list);
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, 'fallen_cane_records');
      } catch (wrapped: any) {
        if (onError) onError(wrapped);
      }
    }
  );
}

export function subscribeStationConfig(
  onData: (config: FirestoreStationConfigData | null) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const docRef = doc(db, 'station_config', 'default');
  return onSnapshot(
    docRef,
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      const data = snap.data();
      onData({
        stations: Array.isArray(data.stations) ? data.stations : [],
        groups: Array.isArray(data.groups) ? data.groups : [],
        updatedAt: Number(data.updatedAt || 0),
      });
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.GET, 'station_config/default');
      } catch (wrapped: any) {
        if (onError) onError(wrapped);
      }
    }
  );
}

// --- Batch helpers for migration (preserves serverCreatedAt on existing documents) ---
export async function batchUpsertRecordsToFirestore(
  records: StationRecord[],
  fallenRecords: FallenCaneRecord[]
): Promise<{ recordsCount: number; fallenCount: number }> {
  const CHUNK_SIZE = 350;
  let recordsCount = 0;
  let fallenCount = 0;

  const existingRecSnap = await getDocs(collection(db, 'station_records'));
  const existingRecMap = new Map<string, any>();
  existingRecSnap.docs.forEach((d) => {
    existingRecMap.set(d.id, d.data().serverCreatedAt);
  });

  for (let i = 0; i < records.length; i += CHUNK_SIZE) {
    const chunk = records.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const rec of chunk) {
      const safeId = sanitizeId(rec.id, 'REC');
      const hasExisting = existingRecMap.has(safeId);
      const existingCreated = existingRecMap.get(safeId);
      const payload = buildStationRecordPayload(
        { ...rec, id: safeId },
        !hasExisting || !existingCreated,
        existingCreated
      );
      batch.set(doc(db, 'station_records', safeId), payload);
      recordsCount++;
    }
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'station_records');
    }
  }

  const existingFallenSnap = await getDocs(collection(db, 'fallen_cane_records'));
  const existingFallenMap = new Map<string, any>();
  existingFallenSnap.docs.forEach((d) => {
    existingFallenMap.set(d.id, d.data().serverCreatedAt);
  });

  for (let i = 0; i < fallenRecords.length; i += CHUNK_SIZE) {
    const chunk = fallenRecords.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const rec of chunk) {
      const safeId = sanitizeId(rec.id, 'FALLEN');
      const hasExisting = existingFallenMap.has(safeId);
      const existingCreated = existingFallenMap.get(safeId);
      const payload = buildFallenCanePayload(
        { ...rec, id: safeId },
        !hasExisting || !existingCreated,
        existingCreated
      );
      batch.set(doc(db, 'fallen_cane_records', safeId), payload);
      fallenCount++;
    }
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'fallen_cane_records');
    }
  }

  return { recordsCount, fallenCount };
}

export async function getMigrationMeta(): Promise<{
  migratedAt: number;
  recordsMigrated: number;
  fallenCaneMigrated: number;
  stationConfigMigrated: boolean;
} | null> {
  try {
    const snap = await getDoc(doc(db, 'app_meta', 'migration_v1'));
    if (!snap.exists()) return null;
    const d = snap.data();
    return {
      migratedAt: Number(d.migratedAt || 0),
      recordsMigrated: Number(d.recordsMigrated || 0),
      fallenCaneMigrated: Number(d.fallenCaneMigrated || 0),
      stationConfigMigrated: Boolean(d.stationConfigMigrated),
    };
  } catch (err) {
    console.warn('Could not read migration metadata:', err);
    return null;
  }
}

export async function saveMigrationMeta(summary: {
  recordsMigrated: number;
  fallenCaneMigrated: number;
  stationConfigMigrated: boolean;
  sourceSpreadsheetId: string;
}): Promise<void> {
  const path = 'app_meta/migration_v1';
  try {
    const docRef = doc(db, 'app_meta', 'migration_v1');
    const payload = {
      migratedAt: Date.now(),
      recordsMigrated: Math.max(0, Math.round(summary.recordsMigrated)),
      fallenCaneMigrated: Math.max(0, Math.round(summary.fallenCaneMigrated)),
      stationConfigMigrated: Boolean(summary.stationConfigMigrated),
      sourceSpreadsheetId: clampStr(summary.sourceSpreadsheetId, 128),
      serverUpdatedAt: serverTimestamp(),
    };
    await setDoc(docRef, payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}
