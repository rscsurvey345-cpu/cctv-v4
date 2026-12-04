import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  onSnapshot,
  writeBatch,
  serverTimestamp,
  Unsubscribe,
} from 'firebase/firestore';
import { User } from 'firebase/auth';
import { db, auth } from './firebase';
import {
  StationRecord,
  FallenCaneRecord,
  StationItem,
  StationGroup,
  StatusType,
} from '../types';

export const ADMIN_EMAIL = 'rscsurvey345@gmail.com';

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

function sanitizeAuthorizedEmails(emails?: string[]): string[] {
  if (!Array.isArray(emails)) return [];
  const unique = Array.from(
    new Set(
      emails
        .map((e) => String(e || '').trim().toLowerCase())
        .filter((e) => e.includes('@') && e.length <= 160)
    )
  );
  return unique.slice(0, 20);
}

export function isAdminUser(user: User | null): boolean {
  return Boolean(user && user.emailVerified && user.email === ADMIN_EMAIL);
}

function buildStationRecordPayload(
  rec: StationRecord,
  user: User,
  authorizedEmails: string[],
  isCreate: boolean,
  existingOwnerUid?: string,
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
    recordedBy: clampStr(rec.recordedBy || user.displayName || user.email?.split('@')[0] || 'ผู้บันทึก', 120),
    createdAt: Math.max(1, Math.round(Number(rec.createdAt) || Date.now())),
    updatedAt: Math.max(1, Math.round(Number(rec.updatedAt) || Date.now())),
    ownerUid: isCreate ? user.uid : existingOwnerUid || user.uid,
    ownerEmail: clampStr(user.email || '', 160),
    authorizedEmails: sanitizeAuthorizedEmails(authorizedEmails),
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
  user: User,
  authorizedEmails: string[],
  isCreate: boolean
) {
  const dateStr = sanitizeDateStr(rec.dateStr);
  const safeId = sanitizeId(rec.id, 'FALLEN');
  const imageUrl = clampStr(rec.imageUrl || rec.driveUrl, 260000) || '-';

  return {
    id: safeId,
    stationName: clampStr(rec.stationName || 'ไม่ระบุสถานี', 160).trim() || 'ไม่ระบุสถานี',
    dateStr,
    thaiDateFormatted: clampStr(rec.thaiDateFormatted || dateStr, 80).trim() || dateStr,
    buddhistYear: sanitizeBuddhistYear(rec.buddhistYear, dateStr),
    imageUrl,
    imageName: clampStr(rec.imageName, 200),
    driveUrl: clampStr(rec.driveUrl || (imageUrl.startsWith('http') ? imageUrl : ''), 500),
    note: clampStr(rec.note, 1000),
    recordedBy: clampStr(rec.recordedBy || user.displayName || user.email?.split('@')[0] || 'ผู้บันทึก', 120),
    createdAt: Math.max(1, Math.round(Number(rec.createdAt) || Date.now())),
    updatedAt: Math.max(1, Math.round(Number(rec.updatedAt) || Date.now())),
    ownerUid: user.uid,
    ownerEmail: clampStr(user.email || '', 160),
    authorizedEmails: sanitizeAuthorizedEmails(authorizedEmails),
    ...(isCreate ? { serverCreatedAt: serverTimestamp() } : {}),
    serverUpdatedAt: serverTimestamp(),
  };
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
    recordedBy: data.recordedBy || 'ผู้บันทึก',
    createdAt: Number(data.createdAt || Date.now()),
    updatedAt: Number(data.updatedAt || Date.now()),
    syncedToGoogleSheet: true,
    ownerUid: data.ownerUid,
  } as StationRecord;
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
    recordedBy: data.recordedBy || 'ผู้บันทึก',
    createdAt: Number(data.createdAt || Date.now()),
    updatedAt: Number(data.updatedAt || Date.now()),
    syncedToGoogleSheet: true,
  };
}

// --- CRUD: Station Records ---
export async function createStationRecordInFirestore(
  rec: StationRecord,
  user: User,
  authorizedEmails: string[] = []
): Promise<void> {
  const safeId = sanitizeId(rec.id, 'REC');
  const path = `station_records/${safeId}`;
  try {
    const payload = buildStationRecordPayload({ ...rec, id: safeId }, user, authorizedEmails, true);
    await setDoc(doc(db, 'station_records', safeId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateStationRecordInFirestore(
  rec: StationRecord,
  user: User,
  authorizedEmails: string[] = []
): Promise<void> {
  const safeId = sanitizeId(rec.id, 'REC');
  const path = `station_records/${safeId}`;
  try {
    const docRef = doc(db, 'station_records', safeId);
    const snap = await getDoc(docRef);
    if (!snap.exists()) {
      const createPayload = buildStationRecordPayload(
        { ...rec, id: safeId },
        user,
        authorizedEmails,
        true
      );
      await setDoc(docRef, createPayload);
      return;
    }
    const existingData = snap.data();
    const payload = buildStationRecordPayload(
      { ...rec, id: safeId },
      user,
      authorizedEmails,
      false,
      existingData.ownerUid,
      existingData.serverCreatedAt
    );
    await updateDoc(docRef, payload);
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
export async function createFallenCaneRecordInFirestore(
  rec: FallenCaneRecord,
  user: User,
  authorizedEmails: string[] = []
): Promise<void> {
  const safeId = sanitizeId(rec.id, 'FALLEN');
  const path = `fallen_cane_records/${safeId}`;
  try {
    const payload = buildFallenCanePayload({ ...rec, id: safeId }, user, authorizedEmails, true);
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
  authorizedEmails: string[];
}

export async function saveStationConfigInFirestore(
  config: {
    stations: StationItem[];
    groups: StationGroup[];
    updatedAt: number;
    authorizedEmails?: string[];
  },
  user: User
): Promise<void> {
  const path = 'station_config/default';
  try {
    const docRef = doc(db, 'station_config', 'default');
    const snap = await getDoc(docRef);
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
    const safeEmails = sanitizeAuthorizedEmails(config.authorizedEmails);

    if (snap.exists()) {
      await updateDoc(docRef, {
        stations: normalizedStations,
        groups: normalizedGroups,
        updatedAt: Math.max(1, Math.round(config.updatedAt || Date.now())),
        serverUpdatedAt: serverTimestamp(),
        updatedByEmail: clampStr(user.email || '', 160),
        authorizedEmails: safeEmails,
      });
    } else {
      await setDoc(docRef, {
        stations: normalizedStations,
        groups: normalizedGroups,
        updatedAt: Math.max(1, Math.round(config.updatedAt || Date.now())),
        serverUpdatedAt: serverTimestamp(),
        ownerUid: user.uid,
        updatedByEmail: clampStr(user.email || '', 160),
        authorizedEmails: safeEmails,
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

// --- Realtime Listeners ---
export function subscribeStationRecordsScope(
  user: User,
  scope: { dateStr?: string; loadAll?: boolean },
  onData: (records: StationRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const colRef = collection(db, 'station_records');
  const admin = isAdminUser(user);

  const handleError = (err: unknown) => {
    try {
      handleFirestoreError(err, OperationType.LIST, 'station_records');
    } catch (wrapped: any) {
      if (onError) onError(wrapped);
    }
  };

  if (admin) {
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
      handleError
    );
  }

  // Non-admin verified operator: single-field queries merged client-side (zero composite index required)
  const ownedMap = new Map<string, StationRecord>();
  const sharedMap = new Map<string, StationRecord>();

  const emitMerged = () => {
    const combined = new Map<string, StationRecord>([...sharedMap, ...ownedMap]);
    const list = Array.from(combined.values())
      .filter((r) => scope.loadAll || !scope.dateStr || r.dateStr === scope.dateStr)
      .sort((a, b) => b.createdAt - a.createdAt);
    onData(list);
  };

  const unsubOwned = onSnapshot(
    query(colRef, where('ownerUid', '==', user.uid)),
    (snap) => {
      ownedMap.clear();
      snap.docs.forEach((d) => {
        const rec = docToStationRecord(d.data());
        ownedMap.set(rec.id, rec);
      });
      emitMerged();
    },
    handleError
  );

  let unsubShared: Unsubscribe = () => {};
  if (user.email) {
    unsubShared = onSnapshot(
      query(colRef, where('authorizedEmails', 'array-contains', user.email.toLowerCase())),
      (snap) => {
        sharedMap.clear();
        snap.docs.forEach((d) => {
          const rec = docToStationRecord(d.data());
          sharedMap.set(rec.id, rec);
        });
        emitMerged();
      },
      () => {
        // If no shared records match yet, keep owned records active
      }
    );
  }

  return () => {
    unsubOwned();
    unsubShared();
  };
}

export function subscribeFallenCaneRecords(
  user: User,
  onData: (records: FallenCaneRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const colRef = collection(db, 'fallen_cane_records');
  const admin = isAdminUser(user);

  const handleError = (err: unknown) => {
    try {
      handleFirestoreError(err, OperationType.LIST, 'fallen_cane_records');
    } catch (wrapped: any) {
      if (onError) onError(wrapped);
    }
  };

  if (admin) {
    return onSnapshot(
      colRef,
      (snapshot) => {
        const list = snapshot.docs
          .map((d) => docToFallenCaneRecord(d.data()))
          .sort((a, b) => b.createdAt - a.createdAt);
        onData(list);
      },
      handleError
    );
  }

  const ownedMap = new Map<string, FallenCaneRecord>();
  const sharedMap = new Map<string, FallenCaneRecord>();

  const emitMerged = () => {
    const combined = new Map<string, FallenCaneRecord>([...sharedMap, ...ownedMap]);
    onData(Array.from(combined.values()).sort((a, b) => b.createdAt - a.createdAt));
  };

  const unsubOwned = onSnapshot(
    query(colRef, where('ownerUid', '==', user.uid)),
    (snap) => {
      ownedMap.clear();
      snap.docs.forEach((d) => {
        const rec = docToFallenCaneRecord(d.data());
        ownedMap.set(rec.id, rec);
      });
      emitMerged();
    },
    handleError
  );

  let unsubShared: Unsubscribe = () => {};
  if (user.email) {
    unsubShared = onSnapshot(
      query(colRef, where('authorizedEmails', 'array-contains', user.email.toLowerCase())),
      (snap) => {
        sharedMap.clear();
        snap.docs.forEach((d) => {
          const rec = docToFallenCaneRecord(d.data());
          sharedMap.set(rec.id, rec);
        });
        emitMerged();
      },
      () => {}
    );
  }

  return () => {
    unsubOwned();
    unsubShared();
  };
}

export function subscribeStationConfig(
  user: User,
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
        authorizedEmails: Array.isArray(data.authorizedEmails) ? data.authorizedEmails : [],
      });
    },
    (err) => {
      // Non-admins without team share fall back cleanly unless permission diagnostic needed
      if (isAdminUser(user)) {
        try {
          handleFirestoreError(err, OperationType.GET, 'station_config/default');
        } catch (wrapped: any) {
          if (onError) onError(wrapped);
        }
      } else {
        onData(null);
      }
    }
  );
}

// --- Batch helpers for migration ---
export async function batchUpsertRecordsToFirestore(
  records: StationRecord[],
  fallenRecords: FallenCaneRecord[],
  user: User,
  authorizedEmails: string[] = []
): Promise<{ recordsCount: number; fallenCount: number }> {
  const CHUNK_SIZE = 350;
  let recordsCount = 0;
  let fallenCount = 0;

  for (let i = 0; i < records.length; i += CHUNK_SIZE) {
    const chunk = records.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const rec of chunk) {
      const safeId = sanitizeId(rec.id, 'REC');
      const payload = buildStationRecordPayload(
        { ...rec, id: safeId },
        user,
        authorizedEmails,
        true
      );
      batch.set(doc(db, 'station_records', safeId), payload, { merge: true });
      recordsCount++;
    }
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'station_records');
    }
  }

  for (let i = 0; i < fallenRecords.length; i += CHUNK_SIZE) {
    const chunk = fallenRecords.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const rec of chunk) {
      const safeId = sanitizeId(rec.id, 'FALLEN');
      const payload = buildFallenCanePayload(
        { ...rec, id: safeId },
        user,
        authorizedEmails,
        true
      );
      batch.set(doc(db, 'fallen_cane_records', safeId), payload, { merge: true });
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
  const path = 'app_meta/migration_v1';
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

export async function saveMigrationMeta(
  summary: {
    recordsMigrated: number;
    fallenCaneMigrated: number;
    stationConfigMigrated: boolean;
    sourceSpreadsheetId: string;
  },
  user: User
): Promise<void> {
  const path = 'app_meta/migration_v1';
  try {
    await setDoc(doc(db, 'app_meta', 'migration_v1'), {
      migratedAt: Date.now(),
      recordsMigrated: Math.max(0, Math.round(summary.recordsMigrated)),
      fallenCaneMigrated: Math.max(0, Math.round(summary.fallenCaneMigrated)),
      stationConfigMigrated: Boolean(summary.stationConfigMigrated),
      sourceSpreadsheetId: clampStr(summary.sourceSpreadsheetId, 128),
      ownerUid: user.uid,
      migratedByEmail: clampStr(user.email || '', 160),
      serverUpdatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function countFirestoreRecords(): Promise<number> {
  try {
    const snap = await getDocs(collection(db, 'station_records'));
    return snap.size;
  } catch {
    return 0;
  }
}
