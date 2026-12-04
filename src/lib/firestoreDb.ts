import {
  collection,
  doc,
  getDoc,
  getDocFromCache,
  getDocs,
  getDocsFromCache,
  setDoc,
  deleteDoc,
  query,
  where,
  writeBatch,
  serverTimestamp,
} from 'firebase/firestore';
import { db, auth } from './firebase';
import {
  StationRecord,
  FallenCaneRecord,
  StationItem,
  StationGroup,
  StatusType,
} from '../types';
import { getCurrentThaiDate } from '../constants/stations';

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

export function isQuotaExceededError(error: unknown): boolean {
  if (!error) return false;
  const raw = (error instanceof Error ? error.message : String(error)).toLowerCase();
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as any).code || '').toLowerCase()
      : '';
  return (
    code.includes('resource-exhausted') ||
    raw.includes('resource-exhausted') ||
    raw.includes('quota limit exceeded') ||
    raw.includes('quota exceeded') ||
    raw.includes('free daily read units') ||
    raw.includes('free daily write units') ||
    raw.includes('free quota limits')
  );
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

// --- Low-Read Cache & Quota Cooldown Controls (Free-Tier Optimization) ---
const CONFIG_FETCHED_AT_KEY = 'sugar_mill_fs_config_fetched_at_v1';
const MIGRATION_META_CACHE_KEY = 'sugar_mill_fs_migration_meta_v1';
const QUOTA_COOLDOWN_KEY = 'sugar_mill_fs_quota_cooldown_until_v1';

const CONFIG_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const TODAY_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const PAST_DATE_CACHE_TTL_MS = 60 * 60 * 1000; // 60 minutes
const RANGE_CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes
const QUOTA_COOLDOWN_MS = 5 * 60 * 1000; // 5 minutes backoff after quota exceeded

interface CacheEntry<T> {
  data: T;
  fetchedAt: number;
}

const stationScopeCache = new Map<string, CacheEntry<StationRecord[]>>();
const stationInFlight = new Map<
  string,
  Promise<{ records: StationRecord[]; fromCache: boolean; quotaExceeded: boolean }>
>();

const fallenScopeCache = new Map<string, CacheEntry<FallenCaneRecord[]>>();
const fallenInFlight = new Map<
  string,
  Promise<{ records: FallenCaneRecord[]; fromCache: boolean; quotaExceeded: boolean }>
>();

// Cache serverCreatedAt so updates cost 0 Firestore reads when the doc was already read in session
const serverCreatedAtCache = new Map<string, any>();

export function markQuotaExceeded(): void {
  try {
    localStorage.setItem(QUOTA_COOLDOWN_KEY, String(Date.now() + QUOTA_COOLDOWN_MS));
  } catch {
    // ignore storage errors
  }
}

export function clearQuotaCooldown(): void {
  try {
    localStorage.removeItem(QUOTA_COOLDOWN_KEY);
  } catch {
    // ignore storage errors
  }
}

export function isInQuotaCooldown(): boolean {
  try {
    const raw = localStorage.getItem(QUOTA_COOLDOWN_KEY);
    if (!raw) return false;
    const until = parseInt(raw, 10);
    if (isNaN(until)) return false;
    if (Date.now() < until) return true;
    localStorage.removeItem(QUOTA_COOLDOWN_KEY);
    return false;
  } catch {
    return false;
  }
}

function getLocalStorageNumber(key: string): number {
  try {
    const raw = localStorage.getItem(key);
    const n = raw ? parseInt(raw, 10) : 0;
    return isNaN(n) ? 0 : n;
  } catch {
    return 0;
  }
}

function setLocalStorageNumber(key: string, value: number): void {
  try {
    localStorage.setItem(key, String(value));
  } catch {
    // ignore
  }
}

export interface StationRecordScope {
  dateStr?: string;
  monthPrefix?: string; // YYYY-MM
  loadAll?: boolean;
}

export interface FallenCaneScope {
  dateStr?: string;
  loadAll?: boolean;
}

export function getStationScopeKey(scope: StationRecordScope): string {
  if (scope.loadAll) return 'all';
  if (scope.monthPrefix && /^\d{4}-\d{2}$/.test(scope.monthPrefix)) {
    return `month:${scope.monthPrefix}`;
  }
  return `date:${sanitizeDateStr(scope.dateStr)}`;
}

export function getFallenScopeKey(scope: FallenCaneScope): string {
  if (scope.loadAll) return 'all';
  return `date:${sanitizeDateStr(scope.dateStr)}`;
}

function getTtlForDate(dateStr?: string, isRange = false): number {
  if (isRange) return RANGE_CACHE_TTL_MS;
  const todayStr = getCurrentThaiDate().dateStr;
  return dateStr && dateStr < todayStr ? PAST_DATE_CACHE_TTL_MS : TODAY_CACHE_TTL_MS;
}

// Keep in-memory caches synced after create/update/delete so 0 extra reads are required
function upsertStationRecordInCache(rec: StationRecord): void {
  const recMonth = rec.dateStr.slice(0, 7);
  stationScopeCache.forEach((entry, key) => {
    const matches =
      key === 'all' ||
      key === `date:${rec.dateStr}` ||
      key === `month:${recMonth}`;
    const filtered = entry.data.filter((r) => r.id !== rec.id);
    if (matches) {
      filtered.push(rec);
      filtered.sort((a, b) => b.createdAt - a.createdAt);
      entry.data = filtered;
    } else if (filtered.length !== entry.data.length) {
      entry.data = filtered;
    }
  });
}

function removeStationRecordFromCache(recordId: string): void {
  stationScopeCache.forEach((entry) => {
    const next = entry.data.filter((r) => r.id !== recordId);
    if (next.length !== entry.data.length) {
      entry.data = next;
    }
  });
  serverCreatedAtCache.delete(`station_records/${recordId}`);
}

function upsertFallenCaneInCache(rec: FallenCaneRecord): void {
  fallenScopeCache.forEach((entry, key) => {
    const matches = key === 'all' || key === `date:${rec.dateStr}`;
    const filtered = entry.data.filter((r) => r.id !== rec.id);
    if (matches) {
      filtered.push(rec);
      filtered.sort((a, b) => b.createdAt - a.createdAt);
      entry.data = filtered;
    } else if (filtered.length !== entry.data.length) {
      entry.data = filtered;
    }
  });
}

function removeFallenCaneFromCache(recordId: string): void {
  fallenScopeCache.forEach((entry) => {
    const next = entry.data.filter((r) => r.id !== recordId);
    if (next.length !== entry.data.length) {
      entry.data = next;
    }
  });
  serverCreatedAtCache.delete(`fallen_cane_records/${recordId}`);
}

export function seedStationDateCache(dateStr: string, records: StationRecord[]): void {
  if (!records.length) return;
  const key = `date:${sanitizeDateStr(dateStr)}`;
  if (!stationScopeCache.has(key)) {
    stationScopeCache.set(key, {
      data: [...records].sort((a, b) => b.createdAt - a.createdAt),
      fetchedAt: 0, // stale so first explicit tab view can still refresh once if quota allows
    });
  }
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
  const id = String(data.id || '');
  if (id && data.serverCreatedAt) {
    serverCreatedAtCache.set(`station_records/${id}`, data.serverCreatedAt);
  }
  return {
    id,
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
  const id = String(data.id || '');
  if (id && data.serverCreatedAt) {
    serverCreatedAtCache.set(`fallen_cane_records/${id}`, data.serverCreatedAt);
  }
  return {
    id,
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

// --- CRUD: Station Records (Zero unnecessary reads) ---
export async function createStationRecordInFirestore(rec: StationRecord): Promise<void> {
  const safeId = sanitizeId(rec.id, 'REC');
  const path = `station_records/${safeId}`;
  try {
    const payload = buildStationRecordPayload({ ...rec, id: safeId }, true);
    await setDoc(doc(db, 'station_records', safeId), payload);
    upsertStationRecordInCache({ ...rec, id: safeId, syncedToGoogleSheet: true });
  } catch (err) {
    if (isQuotaExceededError(err)) markQuotaExceeded();
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateStationRecordInFirestore(rec: StationRecord): Promise<void> {
  const safeId = sanitizeId(rec.id, 'REC');
  const path = `station_records/${safeId}`;
  try {
    const docRef = doc(db, 'station_records', safeId);
    let existingCreatedAt = serverCreatedAtCache.get(path);

    // 1. Try local IndexedDB cache first (0 server reads)
    if (!existingCreatedAt) {
      try {
        const cachedSnap = await getDocFromCache(docRef);
        if (cachedSnap.exists()) {
          existingCreatedAt = cachedSnap.data().serverCreatedAt;
          if (existingCreatedAt) serverCreatedAtCache.set(path, existingCreatedAt);
        }
      } catch {
        // Not in local cache yet
      }
    }

    // 2. Fall back to single getDoc only when serverCreatedAt is missing
    if (!existingCreatedAt) {
      const snap = await getDoc(docRef);
      if (!snap.exists()) {
        const createPayload = buildStationRecordPayload({ ...rec, id: safeId }, true);
        await setDoc(docRef, createPayload);
        upsertStationRecordInCache({ ...rec, id: safeId, syncedToGoogleSheet: true });
        return;
      }
      existingCreatedAt = snap.data().serverCreatedAt;
      if (existingCreatedAt) serverCreatedAtCache.set(path, existingCreatedAt);
    }

    const payload = buildStationRecordPayload(
      { ...rec, id: safeId },
      !existingCreatedAt,
      existingCreatedAt
    );
    await setDoc(docRef, payload);
    upsertStationRecordInCache({ ...rec, id: safeId, syncedToGoogleSheet: true });
  } catch (err) {
    if (isQuotaExceededError(err)) markQuotaExceeded();
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteStationRecordInFirestore(recordId: string): Promise<void> {
  const safeId = sanitizeId(recordId, 'REC');
  const path = `station_records/${safeId}`;
  try {
    await deleteDoc(doc(db, 'station_records', safeId));
    removeStationRecordFromCache(safeId);
  } catch (err) {
    if (isQuotaExceededError(err)) markQuotaExceeded();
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
    upsertFallenCaneInCache({ ...rec, id: safeId, syncedToGoogleSheet: true });
  } catch (err) {
    if (isQuotaExceededError(err)) markQuotaExceeded();
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function deleteFallenCaneRecordInFirestore(recordId: string): Promise<void> {
  const safeId = sanitizeId(recordId, 'FALLEN');
  const path = `fallen_cane_records/${safeId}`;
  try {
    await deleteDoc(doc(db, 'fallen_cane_records', safeId));
    removeFallenCaneFromCache(safeId);
  } catch (err) {
    if (isQuotaExceededError(err)) markQuotaExceeded();
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// --- Shared Station Config (6-hour local cache to keep startup at 0 reads) ---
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
    setLocalStorageNumber(CONFIG_FETCHED_AT_KEY, Date.now());
  } catch (err) {
    if (isQuotaExceededError(err)) markQuotaExceeded();
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function fetchStationConfigFromFirestore(options?: {
  forceServer?: boolean;
}): Promise<{
  config: FirestoreStationConfigData | null;
  fromCache: boolean;
  quotaExceeded: boolean;
}> {
  const forceServer = Boolean(options?.forceServer);
  const lastFetched = getLocalStorageNumber(CONFIG_FETCHED_AT_KEY);
  const isFresh = lastFetched > 0 && Date.now() - lastFetched < CONFIG_CACHE_TTL_MS;

  if (!forceServer && (isFresh || isInQuotaCooldown())) {
    return {
      config: null,
      fromCache: true,
      quotaExceeded: isInQuotaCooldown(),
    };
  }

  const docRef = doc(db, 'station_config', 'default');
  try {
    if (forceServer) clearQuotaCooldown();
    const snap = await getDoc(docRef);
    setLocalStorageNumber(CONFIG_FETCHED_AT_KEY, Date.now());
    if (!snap.exists()) {
      return { config: null, fromCache: false, quotaExceeded: false };
    }
    const data = snap.data();
    return {
      config: {
        stations: Array.isArray(data.stations) ? data.stations : [],
        groups: Array.isArray(data.groups) ? data.groups : [],
        updatedAt: Number(data.updatedAt || 0),
      },
      fromCache: snap.metadata.fromCache,
      quotaExceeded: false,
    };
  } catch (err) {
    if (isQuotaExceededError(err)) {
      markQuotaExceeded();
      try {
        const cached = await getDocFromCache(docRef);
        if (cached.exists()) {
          const data = cached.data();
          return {
            config: {
              stations: Array.isArray(data.stations) ? data.stations : [],
              groups: Array.isArray(data.groups) ? data.groups : [],
              updatedAt: Number(data.updatedAt || 0),
            },
            fromCache: true,
            quotaExceeded: true,
          };
        }
      } catch {
        // No cached doc
      }
      return { config: null, fromCache: true, quotaExceeded: true };
    }
    handleFirestoreError(err, OperationType.GET, 'station_config/default');
  }
}

// --- On-Demand Cached Queries (Replaces continuous onSnapshot listeners) ---
export async function fetchStationRecordsScope(
  scope: StationRecordScope,
  options?: { forceServer?: boolean }
): Promise<{
  records: StationRecord[];
  fromCache: boolean;
  quotaExceeded: boolean;
}> {
  const forceServer = Boolean(options?.forceServer);
  const key = getStationScopeKey(scope);
  const isRange = Boolean(scope.loadAll || scope.monthPrefix);
  const ttl = getTtlForDate(scope.dateStr, isRange);

  // 1. Return fresh in-memory cache immediately (0 reads)
  const mem = stationScopeCache.get(key);
  if (!forceServer && mem && mem.fetchedAt > 0 && Date.now() - mem.fetchedAt < ttl) {
    return { records: mem.data, fromCache: true, quotaExceeded: false };
  }

  // 2. Derive single-day view from already-cached month or full-season cache (0 reads!)
  if (!forceServer && !isRange && scope.dateStr) {
    const safeDate = sanitizeDateStr(scope.dateStr);
    const monthEntry = stationScopeCache.get(`month:${safeDate.slice(0, 7)}`);
    if (monthEntry && monthEntry.fetchedAt > 0 && Date.now() - monthEntry.fetchedAt < RANGE_CACHE_TTL_MS) {
      const subset = monthEntry.data.filter((r) => r.dateStr === safeDate);
      stationScopeCache.set(key, { data: subset, fetchedAt: monthEntry.fetchedAt });
      return { records: subset, fromCache: true, quotaExceeded: false };
    }
    const allEntry = stationScopeCache.get('all');
    if (allEntry && allEntry.fetchedAt > 0 && Date.now() - allEntry.fetchedAt < RANGE_CACHE_TTL_MS) {
      const subset = allEntry.data.filter((r) => r.dateStr === safeDate);
      stationScopeCache.set(key, { data: subset, fetchedAt: allEntry.fetchedAt });
      return { records: subset, fromCache: true, quotaExceeded: false };
    }
  }

  // 3. Deduplicate identical in-flight fetches
  if (!forceServer && stationInFlight.has(key)) {
    return stationInFlight.get(key)!;
  }

  const colRef = collection(db, 'station_records');
  const q = scope.loadAll
    ? colRef
    : scope.monthPrefix && /^\d{4}-\d{2}$/.test(scope.monthPrefix)
    ? query(
        colRef,
        where('dateStr', '>=', `${scope.monthPrefix}-01`),
        where('dateStr', '<=', `${scope.monthPrefix}-31`)
      )
    : query(colRef, where('dateStr', '==', sanitizeDateStr(scope.dateStr)));

  const readFromLocalCache = async (): Promise<StationRecord[]> => {
    try {
      const cachedSnap = await getDocsFromCache(q);
      if (cachedSnap.docs.length > 0) {
        return cachedSnap.docs
          .map((d) => docToStationRecord(d.data()))
          .sort((a, b) => b.createdAt - a.createdAt);
      }
    } catch {
      // ignore IndexedDB cache miss
    }
    return mem?.data || [];
  };

  // 4. During quota cooldown, serve directly from local cache without hitting server
  if (!forceServer && isInQuotaCooldown()) {
    const cachedList = await readFromLocalCache();
    return { records: cachedList, fromCache: true, quotaExceeded: true };
  }

  const task = (async () => {
    try {
      if (forceServer) clearQuotaCooldown();
      const snapshot = await getDocs(q);
      const list = snapshot.docs
        .map((d) => docToStationRecord(d.data()))
        .sort((a, b) => b.createdAt - a.createdAt);
      stationScopeCache.set(key, { data: list, fetchedAt: Date.now() });
      return {
        records: list,
        fromCache: snapshot.metadata.fromCache,
        quotaExceeded: false,
      };
    } catch (err) {
      if (isQuotaExceededError(err)) {
        markQuotaExceeded();
        const cachedList = await readFromLocalCache();
        return {
          records: cachedList,
          fromCache: true,
          quotaExceeded: true,
        };
      }
      handleFirestoreError(err, OperationType.LIST, 'station_records');
    } finally {
      stationInFlight.delete(key);
    }
  })();

  stationInFlight.set(key, task);
  return task;
}

export async function fetchFallenCaneScope(
  scope: FallenCaneScope,
  options?: { forceServer?: boolean }
): Promise<{
  records: FallenCaneRecord[];
  fromCache: boolean;
  quotaExceeded: boolean;
}> {
  const forceServer = Boolean(options?.forceServer);
  const key = getFallenScopeKey(scope);
  const isRange = Boolean(scope.loadAll);
  const ttl = getTtlForDate(scope.dateStr, isRange);

  const mem = fallenScopeCache.get(key);
  if (!forceServer && mem && mem.fetchedAt > 0 && Date.now() - mem.fetchedAt < ttl) {
    return { records: mem.data, fromCache: true, quotaExceeded: false };
  }

  if (!forceServer && !isRange && scope.dateStr) {
    const safeDate = sanitizeDateStr(scope.dateStr);
    const allEntry = fallenScopeCache.get('all');
    if (allEntry && allEntry.fetchedAt > 0 && Date.now() - allEntry.fetchedAt < RANGE_CACHE_TTL_MS) {
      const subset = allEntry.data.filter((r) => r.dateStr === safeDate);
      fallenScopeCache.set(key, { data: subset, fetchedAt: allEntry.fetchedAt });
      return { records: subset, fromCache: true, quotaExceeded: false };
    }
  }

  if (!forceServer && fallenInFlight.has(key)) {
    return fallenInFlight.get(key)!;
  }

  const colRef = collection(db, 'fallen_cane_records');
  const q = scope.loadAll
    ? colRef
    : query(colRef, where('dateStr', '==', sanitizeDateStr(scope.dateStr)));

  const readFromLocalCache = async (): Promise<FallenCaneRecord[]> => {
    try {
      const cachedSnap = await getDocsFromCache(q);
      if (cachedSnap.docs.length > 0) {
        return cachedSnap.docs
          .map((d) => docToFallenCaneRecord(d.data()))
          .sort((a, b) => b.createdAt - a.createdAt);
      }
    } catch {
      // ignore IndexedDB cache miss
    }
    return mem?.data || [];
  };

  if (!forceServer && isInQuotaCooldown()) {
    const cachedList = await readFromLocalCache();
    return { records: cachedList, fromCache: true, quotaExceeded: true };
  }

  const task = (async () => {
    try {
      if (forceServer) clearQuotaCooldown();
      const snapshot = await getDocs(q);
      const list = snapshot.docs
        .map((d) => docToFallenCaneRecord(d.data()))
        .sort((a, b) => b.createdAt - a.createdAt);
      fallenScopeCache.set(key, { data: list, fetchedAt: Date.now() });
      return {
        records: list,
        fromCache: snapshot.metadata.fromCache,
        quotaExceeded: false,
      };
    } catch (err) {
      if (isQuotaExceededError(err)) {
        markQuotaExceeded();
        const cachedList = await readFromLocalCache();
        return {
          records: cachedList,
          fromCache: true,
          quotaExceeded: true,
        };
      }
      handleFirestoreError(err, OperationType.LIST, 'fallen_cane_records');
    } finally {
      fallenInFlight.delete(key);
    }
  })();

  fallenInFlight.set(key, task);
  return task;
}

// --- Batch helpers for manual migration (only run when user explicitly clicks migrate) ---
export async function batchUpsertRecordsToFirestore(
  records: StationRecord[],
  fallenRecords: FallenCaneRecord[]
): Promise<{ recordsCount: number; fallenCount: number }> {
  const CHUNK_SIZE = 350;
  let recordsCount = 0;
  let fallenCount = 0;

  let existingRecMap = new Map<string, any>();
  try {
    const existingRecSnap = await getDocs(collection(db, 'station_records'));
    existingRecSnap.docs.forEach((d) => {
      existingRecMap.set(d.id, d.data().serverCreatedAt);
    });
  } catch (err) {
    if (isQuotaExceededError(err)) markQuotaExceeded();
    handleFirestoreError(err, OperationType.LIST, 'station_records');
  }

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
      if (isQuotaExceededError(err)) markQuotaExceeded();
      handleFirestoreError(err, OperationType.WRITE, 'station_records');
    }
  }

  let existingFallenMap = new Map<string, any>();
  try {
    const existingFallenSnap = await getDocs(collection(db, 'fallen_cane_records'));
    existingFallenSnap.docs.forEach((d) => {
      existingFallenMap.set(d.id, d.data().serverCreatedAt);
    });
  } catch (err) {
    if (isQuotaExceededError(err)) markQuotaExceeded();
    handleFirestoreError(err, OperationType.LIST, 'fallen_cane_records');
  }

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
      if (isQuotaExceededError(err)) markQuotaExceeded();
      handleFirestoreError(err, OperationType.WRITE, 'fallen_cane_records');
    }
  }

  // Clear caches so next tab load shows newly migrated data
  stationScopeCache.clear();
  fallenScopeCache.clear();

  return { recordsCount, fallenCount };
}

export interface MigrationMeta {
  migratedAt: number;
  recordsMigrated: number;
  fallenCaneMigrated: number;
  stationConfigMigrated: boolean;
}

export function loadCachedMigrationMeta(): MigrationMeta | null {
  try {
    const raw = localStorage.getItem(MIGRATION_META_CACHE_KEY);
    if (!raw) return null;
    const d = JSON.parse(raw);
    if (d && Number(d.migratedAt) > 0) {
      return {
        migratedAt: Number(d.migratedAt),
        recordsMigrated: Number(d.recordsMigrated || 0),
        fallenCaneMigrated: Number(d.fallenCaneMigrated || 0),
        stationConfigMigrated: Boolean(d.stationConfigMigrated),
      };
    }
  } catch {
    // ignore
  }
  return null;
}

function saveCachedMigrationMeta(meta: MigrationMeta): void {
  try {
    localStorage.setItem(MIGRATION_META_CACHE_KEY, JSON.stringify(meta));
  } catch {
    // ignore
  }
}

export async function getMigrationMeta(options?: {
  forceServer?: boolean;
}): Promise<MigrationMeta | null> {
  const cached = loadCachedMigrationMeta();
  if (!options?.forceServer && cached) {
    return cached;
  }
  if (!options?.forceServer && isInQuotaCooldown()) {
    return cached;
  }
  try {
    const snap = await getDoc(doc(db, 'app_meta', 'migration_v1'));
    if (!snap.exists()) return null;
    const d = snap.data();
    const meta: MigrationMeta = {
      migratedAt: Number(d.migratedAt || 0),
      recordsMigrated: Number(d.recordsMigrated || 0),
      fallenCaneMigrated: Number(d.fallenCaneMigrated || 0),
      stationConfigMigrated: Boolean(d.stationConfigMigrated),
    };
    if (meta.migratedAt > 0) {
      saveCachedMigrationMeta(meta);
    }
    return meta;
  } catch (err) {
    if (isQuotaExceededError(err)) markQuotaExceeded();
    console.warn('Could not read migration metadata:', err);
    return cached;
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
    const migratedAt = Date.now();
    const payload = {
      migratedAt,
      recordsMigrated: Math.max(0, Math.round(summary.recordsMigrated)),
      fallenCaneMigrated: Math.max(0, Math.round(summary.fallenCaneMigrated)),
      stationConfigMigrated: Boolean(summary.stationConfigMigrated),
      sourceSpreadsheetId: clampStr(summary.sourceSpreadsheetId, 128),
      serverUpdatedAt: serverTimestamp(),
    };
    await setDoc(docRef, payload);
    saveCachedMigrationMeta({
      migratedAt,
      recordsMigrated: payload.recordsMigrated,
      fallenCaneMigrated: payload.fallenCaneMigrated,
      stationConfigMigrated: payload.stationConfigMigrated,
    });
  } catch (err) {
    if (isQuotaExceededError(err)) markQuotaExceeded();
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}
