import { InspectionReport } from '../types';

export interface CachedReportsPayload {
  reports: InspectionReport[];
  lastSyncedAt: string | null;
  serverCount: number | null;
}

const DB_NAME = 'nfl_oql_report_cache_v1';
const DB_VERSION = 1;
const STORE_NAME = 'reports_snapshot';
const SNAPSHOT_KEY = 'active_reports';

export const REPORTS_SYNC_META_KEY = 'gqa_qms_reports_sync_meta_v1';

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openCacheDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || typeof window.indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });

  return dbPromise;
}

export function readSyncMeta(): { lastSyncedAt: string | null; serverCount: number | null } {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { lastSyncedAt: null, serverCount: null };
    }
    const raw = window.localStorage.getItem(REPORTS_SYNC_META_KEY);
    if (!raw) return { lastSyncedAt: null, serverCount: null };
    const parsed = JSON.parse(raw) as { lastSyncedAt?: unknown; serverCount?: unknown };
    return {
      lastSyncedAt: typeof parsed?.lastSyncedAt === 'string' && parsed.lastSyncedAt ? parsed.lastSyncedAt : null,
      serverCount:
        typeof parsed?.serverCount === 'number' && Number.isFinite(parsed.serverCount)
          ? parsed.serverCount
          : null,
    };
  } catch {
    return { lastSyncedAt: null, serverCount: null };
  }
}

export function writeSyncMeta(meta: { lastSyncedAt: string | null; serverCount: number | null }): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(REPORTS_SYNC_META_KEY, JSON.stringify(meta));
  } catch {
    // ignore storage quota restrictions
  }
}

export function clearSyncMeta(): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.removeItem(REPORTS_SYNC_META_KEY);
  } catch {
    // ignore
  }
}

export async function loadReportsFromCache(
  legacyLocalStorageKey: string
): Promise<CachedReportsPayload> {
  const meta = readSyncMeta();
  const db = await openCacheDb();

  if (db) {
    try {
      const payload = await new Promise<CachedReportsPayload | null>((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.get(SNAPSHOT_KEY);
        req.onsuccess = () => {
          const val = req.result as Partial<CachedReportsPayload> | undefined;
          if (val && Array.isArray(val.reports)) {
            resolve({
              reports: val.reports,
              lastSyncedAt:
                typeof val.lastSyncedAt === 'string' && val.lastSyncedAt
                  ? val.lastSyncedAt
                  : meta.lastSyncedAt,
              serverCount:
                typeof val.serverCount === 'number' && Number.isFinite(val.serverCount)
                  ? val.serverCount
                  : meta.serverCount,
            });
          } else {
            resolve(null);
          }
        };
        req.onerror = () => resolve(null);
      });
      if (payload) return payload;
    } catch {
      // fall through to localStorage
    }
  }

  // Legacy fallback for browsers without IndexedDB or first load after upgrade
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(legacyLocalStorageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          return {
            reports: parsed as InspectionReport[],
            lastSyncedAt: meta.lastSyncedAt,
            serverCount: meta.serverCount,
          };
        }
      }
    }
  } catch {
    // ignore
  }

  return {
    reports: [],
    lastSyncedAt: null,
    serverCount: null,
  };
}

export async function saveReportsToCache(payload: CachedReportsPayload): Promise<void> {
  writeSyncMeta({
    lastSyncedAt: payload.lastSyncedAt,
    serverCount: payload.serverCount,
  });

  const db = await openCacheDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(payload, SNAPSHOT_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function clearReportsCache(): Promise<void> {
  clearSyncMeta();
  const db = await openCacheDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(SNAPSHOT_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}
