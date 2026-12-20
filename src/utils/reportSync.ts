import { InspectionReport } from '../types';

export const DELTA_SYNC_OVERLAP_MS = 5 * 60 * 1000; // 5-minute clock-skew safety buffer

export function sortReportsNewestFirst(list: InspectionReport[]): InspectionReport[] {
  return [...list].sort((a, b) =>
    (b.createdAt || b.inspectionDate || '').localeCompare(a.createdAt || a.inspectionDate || '')
  );
}

export function getSafeDeltaWatermark(
  lastSyncedAt: string | null | undefined,
  overlapMs: number = DELTA_SYNC_OVERLAP_MS
): string {
  if (!lastSyncedAt || typeof lastSyncedAt !== 'string') return '';
  const parsed = Date.parse(lastSyncedAt);
  if (!Number.isFinite(parsed) || parsed <= 0) return '';
  return new Date(Math.max(0, parsed - Math.max(0, overlapMs))).toISOString();
}

export function getMaxUpdatedAt(
  reports: InspectionReport[],
  fallbackIso: string = new Date().toISOString()
): string {
  let latestMs = 0;
  let latestIso = '';
  for (const r of reports) {
    const candidate = r.updatedAt || r.createdAt || '';
    if (!candidate) continue;
    const ms = Date.parse(candidate);
    if (Number.isFinite(ms) && ms > latestMs) {
      latestMs = ms;
      latestIso = candidate;
    }
  }
  return latestIso || fallbackIso;
}

export function mergeIncrementalReports(
  existing: InspectionReport[],
  incoming: InspectionReport[]
): InspectionReport[] {
  if (incoming.length === 0) return existing;
  const byId = new Map<string, InspectionReport>();
  for (const r of existing) {
    if (r?.id) byId.set(r.id, r);
  }
  for (const next of incoming) {
    if (!next?.id) continue;
    const prev = byId.get(next.id);
    if (!prev) {
      byId.set(next.id, next);
      continue;
    }
    const prevMs = Date.parse(prev.updatedAt || prev.createdAt || '');
    const nextMs = Date.parse(next.updatedAt || next.createdAt || '');
    if (!Number.isFinite(prevMs) || !Number.isFinite(nextMs) || nextMs >= prevMs) {
      byId.set(next.id, next);
    }
  }
  return sortReportsNewestFirst(Array.from(byId.values()));
}

export function removeDeletedReportIds(
  existing: InspectionReport[],
  deletedIds: Iterable<string>
): InspectionReport[] {
  const removeSet = new Set(deletedIds);
  if (removeSet.size === 0) return existing;
  return existing.filter((r) => !removeSet.has(r.id));
}

export type SyncDecision = 'empty_reset' | 'full_sync' | 'delta_only' | 'reconcile_deletes';

export function decideReportSyncStrategy(params: {
  serverCount: number | null;
  localCount: number;
  lastSyncedAt: string | null | undefined;
}): SyncDecision {
  const { serverCount, localCount, lastSyncedAt } = params;
  const hasWatermark = Boolean(getSafeDeltaWatermark(lastSyncedAt));

  if (serverCount === 0) {
    return 'empty_reset';
  }

  if (!hasWatermark) {
    return 'full_sync';
  }

  if (serverCount === null) {
    return 'delta_only';
  }

  if (localCount === 0 && serverCount > 0) {
    return 'full_sync';
  }

  if (serverCount < localCount) {
    return 'reconcile_deletes';
  }

  return 'delta_only';
}

export function clampPageNumber(page: number, totalItems: number, pageSize: number): number {
  if (totalItems <= 0 || pageSize <= 0) return 1;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  return Math.min(Math.max(1, Math.floor(page)), totalPages);
}
