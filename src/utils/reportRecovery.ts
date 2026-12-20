import {
  CAPARecord,
  DeletedReportReason,
  DeletedReportRecord,
  InspectionReport,
  MonitoringRecord,
  UserRole,
} from '../types';
import { getReportOql, getReportSource } from './oqlCalculator';
import { normalizeEmail, SUPER_ADMIN_EMAIL } from './authSecurity';

export const DELETE_CONFIRM_PHRASE = 'DELETE';
export const WIPE_CONFIRM_PHRASE = 'WIPE ALL DATA';
export const PURGE_CONFIRM_PHRASE = 'DELETE FOREVER';

export interface QmsBackupPayload {
  schemaVersion: 1;
  app: 'NFL-QMS-OQL-Analysis';
  exportedAt: string;
  exportedBy: string;
  counts: {
    reports: number;
    capas: number;
    monitoringRecords: number;
  };
  reports: InspectionReport[];
  capas: CAPARecord[];
  monitoringRecords: MonitoringRecord[];
}

export function canUserDeleteReports(email: string | undefined | null, role: UserRole): boolean {
  return normalizeEmail(email || '') === SUPER_ADMIN_EMAIL && role === 'Admin';
}

export function matchesConfirmPhrase(input: string, expected: string): boolean {
  return input.trim().toUpperCase() === expected.trim().toUpperCase();
}

export function getDeletedReasonLabel(reason: DeletedReportReason): string {
  switch (reason) {
    case 'manual_single':
      return 'Single Delete';
    case 'manual_bulk':
      return 'Bulk Delete';
    case 'duplicate_cleanup':
      return 'Duplicate Cleanup';
    case 'workspace_wipe':
      return 'Workspace Reset';
    default:
      return 'Deleted';
  }
}

export function buildDeletedReportRecord(
  report: InspectionReport,
  deletedByEmail: string,
  deletedByName: string,
  reason: DeletedReportReason,
  nowIso: string = new Date().toISOString()
): DeletedReportRecord {
  const safeId = String(report.id || '').trim().slice(0, 128);
  const safeReportNumber = String(report.reportNumber || report.orderNumber || safeId || 'Unnamed Report')
    .trim()
    .slice(0, 180) || 'Unnamed Report';
  const safeActor = normalizeEmail(deletedByEmail) || SUPER_ADMIN_EMAIL;
  const safeOql = Number(getReportOql(report, 2));
  const boundedOql = Number.isFinite(safeOql) ? Math.min(1000, Math.max(0, safeOql)) : 0;

  return {
    id: safeId,
    originalReportId: safeId,
    reportNumber: safeReportNumber,
    orderNumber: String(report.orderNumber || '').slice(0, 240),
    styleNumber: String(report.styleNumber || '').slice(0, 120),
    buyer: String(report.buyer || '').slice(0, 120),
    reportSource: getReportSource(report),
    inspectionDate: String(report.inspectionDate || '').slice(0, 32),
    oql: boundedOql,
    deletedAt: String(nowIso).slice(0, 64),
    deletedBy: safeActor.slice(0, 160),
    deletedByName: String(deletedByName || 'Super Admin').trim().slice(0, 120),
    deletedReason: reason,
    report: {
      ...report,
      id: safeId,
    },
  };
}

export function isValidBackupReport(item: unknown): item is InspectionReport {
  if (!item || typeof item !== 'object') return false;
  const candidate = item as Partial<InspectionReport>;
  if (typeof candidate.id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(candidate.id)) {
    return false;
  }
  if (typeof candidate.reportNumber !== 'string' || candidate.reportNumber.trim().length === 0) {
    return false;
  }
  if (typeof candidate.inspectionDate !== 'string' || candidate.inspectionDate.trim().length === 0) {
    return false;
  }
  return true;
}

export function buildBackupPayload(
  reports: InspectionReport[],
  capas: CAPARecord[],
  monitoringRecords: MonitoringRecord[],
  exportedBy: string,
  nowIso: string = new Date().toISOString()
): QmsBackupPayload {
  return {
    schemaVersion: 1,
    app: 'NFL-QMS-OQL-Analysis',
    exportedAt: nowIso,
    exportedBy: normalizeEmail(exportedBy) || 'unknown',
    counts: {
      reports: reports.length,
      capas: capas.length,
      monitoringRecords: monitoringRecords.length,
    },
    reports,
    capas,
    monitoringRecords,
  };
}

export function parseBackupPayload(rawJson: string): {
  reports: InspectionReport[];
  skippedCount: number;
  exportedAt?: string;
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error('Invalid JSON backup file. Please select a valid .json backup.');
  }

  let candidateList: unknown[] = [];
  let exportedAt: string | undefined;

  if (Array.isArray(parsed)) {
    candidateList = parsed;
  } else if (parsed && typeof parsed === 'object') {
    const obj = parsed as { reports?: unknown; exportedAt?: unknown };
    if (Array.isArray(obj.reports)) {
      candidateList = obj.reports;
    } else {
      throw new Error('Backup file does not contain a "reports" array.');
    }
    if (typeof obj.exportedAt === 'string') {
      exportedAt = obj.exportedAt;
    }
  } else {
    throw new Error('Unrecognized backup format.');
  }

  const validReports: InspectionReport[] = [];
  const seenIds = new Set<string>();
  let skippedCount = 0;

  for (const item of candidateList) {
    if (!isValidBackupReport(item) || seenIds.has(item.id)) {
      skippedCount += 1;
      continue;
    }
    seenIds.add(item.id);
    validReports.push(item);
  }

  return { reports: validReports, skippedCount, exportedAt };
}

export function mergeRestoredReports(
  existingReports: InspectionReport[],
  candidateReports: InspectionReport[]
): {
  merged: InspectionReport[];
  added: InspectionReport[];
  alreadyExistingCount: number;
} {
  const existingIds = new Set(existingReports.map((r) => r.id));
  const added: InspectionReport[] = [];
  let alreadyExistingCount = 0;

  for (const rep of candidateReports) {
    if (existingIds.has(rep.id)) {
      alreadyExistingCount += 1;
      continue;
    }
    existingIds.add(rep.id);
    added.push(rep);
  }

  const merged = [...added, ...existingReports].sort((a, b) =>
    (b.createdAt || b.inspectionDate || '').localeCompare(a.createdAt || a.inspectionDate || '')
  );

  return {
    merged,
    added,
    alreadyExistingCount,
  };
}
