import {
  collection,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getDocsFromServer,
  limit,
  query,
  setDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  writeBatch,
  orderBy,
  where,
  getCountFromServer,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  InspectionReport,
  DeletedReportReason,
  DeletedReportRecord,
  DefectGroup,
  DefectMasterItem,
  CAPARecord,
  MonitoringRecord,
  AppUserRecord,
  AdminRequestStatus,
  UserRole,
} from '../types';
import { buildDeletedReportRecord } from '../utils/reportRecovery';

import { sanitizeForFirestore } from '../utils/firestoreSanitizer';
import { isFreshNotice, isNoticeVersion, sanitizeHostId } from '../utils/appRelease';
import {
  emailToUserDocId,
  isLegacyUnclaimedDemoUser,
  isValidUserRole,
  normalizeEmail,
  resolveEffectiveAccountRole,
  shouldNotifySuperAdminOnLogin,
  SUPER_ADMIN_EMAIL,
} from '../utils/authSecurity';
export { sanitizeForFirestore };

function mapAppUserDoc(
  raw: Partial<AppUserRecord>,
  docId: string,
  fallbackEmail: string = '',
  includePasswordHash: boolean = false
): AppUserRecord {
  const email = normalizeEmail(raw.email || fallbackEmail);
  const effectiveRole = resolveEffectiveAccountRole({
    email,
    role: raw.role,
    grantedBy: raw.grantedBy,
  });
  const requestedRole: UserRole = isValidUserRole(raw.requestedRole)
    ? raw.requestedRole
    : effectiveRole;
  const adminRequestStatus: AdminRequestStatus =
    raw.adminRequestStatus === 'pending' ||
    raw.adminRequestStatus === 'approved' ||
    raw.adminRequestStatus === 'rejected'
      ? raw.adminRequestStatus
      : effectiveRole === 'Admin'
      ? 'approved'
      : 'none';

  return {
    id: raw.id || docId,
    name: String(raw.name || 'QMS User').slice(0, 120),
    email,
    role: effectiveRole,
    requestedRole,
    adminRequestStatus,
    ...(includePasswordHash && raw.passwordHash ? { passwordHash: raw.passwordHash } : {}),
    requiresPasswordSetup: Boolean(raw.requiresPasswordSetup),
    passwordSetExplicitly: Boolean(raw.passwordSetExplicitly),
    grantedBy: raw.grantedBy,
    platform: raw.platform,
    deviceInfo: raw.deviceInfo,
    appHost: raw.appHost,
    loginCount: typeof raw.loginCount === 'number' && Number.isFinite(raw.loginCount) ? raw.loginCount : 1,
    lastAdminAlertAt: raw.lastAdminAlertAt,
    createdAt: String(raw.createdAt || ''),
    lastLoginAt: String(raw.lastLoginAt || raw.createdAt || ''),
    lastSeenAt: typeof raw.lastSeenAt === 'string' ? raw.lastSeenAt : undefined,
    sessionActive: raw.sessionActive === false ? false : true,
    updatedAt: raw.updatedAt,
  };
}

export const firestoreService = {
  // --- Inspection Reports ---
  async fetchReports(): Promise<InspectionReport[]> {
    const path = 'reports';
    try {
      const snap = await getDocs(collection(db, path));
      const list: InspectionReport[] = [];
      snap.forEach((docSnap) => {
        list.push({ id: docSnap.id, ...(docSnap.data() as Omit<InspectionReport, 'id'>) });
      });
      return list;
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, path);
      return [];
    }
  },

  async fetchReportsFromServer(): Promise<InspectionReport[]> {
    const path = 'reports';
    try {
      const snap = await getDocsFromServer(collection(db, path));
      const list: InspectionReport[] = [];
      snap.forEach((docSnap) => {
        list.push({ id: docSnap.id, ...(docSnap.data() as Omit<InspectionReport, 'id'>) });
      });
      list.sort((a, b) => (b.createdAt || b.inspectionDate || '').localeCompare(a.createdAt || a.inspectionDate || ''));
      return list;
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, path);
      return [];
    }
  },

  async getReportsCountFromServer(): Promise<number | null> {
    try {
      const snap = await getCountFromServer(collection(db, 'reports'));
      const count = snap.data().count;
      return typeof count === 'number' && Number.isFinite(count) ? count : null;
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'reports');
      return null;
    }
  },

  async fetchReportsSince(watermarkIso: string): Promise<InspectionReport[]> {
    const path = 'reports';
    try {
      const q = query(collection(db, path), where('updatedAt', '>', watermarkIso));
      const snap = await getDocsFromServer(q);
      const list: InspectionReport[] = [];
      snap.forEach((docSnap) => {
        list.push({ id: docSnap.id, ...(docSnap.data() as Omit<InspectionReport, 'id'>) });
      });
      list.sort((a, b) => (b.createdAt || b.inspectionDate || '').localeCompare(a.createdAt || a.inspectionDate || ''));
      return list;
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, path);
      return [];
    }
  },

  subscribeReportsSince(
    watermarkIso: string,
    onDelta: (changedReports: InspectionReport[]) => void,
    onError?: (err: unknown) => void
  ): () => void {
    const path = 'reports';
    const q = watermarkIso
      ? query(collection(db, path), where('updatedAt', '>', watermarkIso))
      : collection(db, path);
    return onSnapshot(
      q,
      (snap) => {
        const list: InspectionReport[] = [];
        snap.forEach((d) => {
          list.push({ id: d.id, ...(d.data() as Omit<InspectionReport, 'id'>) });
        });
        list.sort((a, b) => (b.createdAt || b.inspectionDate || '').localeCompare(a.createdAt || a.inspectionDate || ''));
        onDelta(list);
      },
      (err) => {
        if (onError) {
          onError(err);
        } else {
          handleFirestoreError(err, OperationType.LIST, path);
        }
      }
    );
  },

  async fetchDeletedReportIdsSince(sinceIso: string): Promise<string[]> {
    try {
      const q = sinceIso
        ? query(collection(db, 'deleted_reports'), where('deletedAt', '>', sinceIso), limit(500))
        : query(collection(db, 'deleted_reports'), orderBy('deletedAt', 'desc'), limit(500));
      const snap = await getDocsFromServer(q);
      const ids: string[] = [];
      snap.forEach((d) => {
        const data = d.data() as Partial<DeletedReportRecord>;
        ids.push(data.originalReportId || d.id);
      });
      return ids;
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'deleted_reports');
      return [];
    }
  },

  async saveReport(report: InspectionReport): Promise<void> {
    const path = `reports/${report.id}`;
    try {
      await setDoc(doc(db, 'reports', report.id), sanitizeForFirestore(report));
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
  },

  async archiveAndDeleteReport(
    report: InspectionReport,
    actor: { email: string; name?: string },
    reason: DeletedReportReason
  ): Promise<DeletedReportRecord> {
    const path = `reports/${report.id}`;
    const archived = buildDeletedReportRecord(
      report,
      actor.email,
      actor.name || 'Super Admin',
      reason
    );
    try {
      const batch = writeBatch(db);
      batch.set(doc(db, 'deleted_reports', archived.id), sanitizeForFirestore(archived));
      batch.delete(doc(db, 'reports', archived.id));
      await batch.commit();
      return archived;
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
      throw err;
    }
  },

  async archiveAndDeleteReportsBatch(
    reports: InspectionReport[],
    actor: { email: string; name?: string },
    reason: DeletedReportReason
  ): Promise<DeletedReportRecord[]> {
    const nowIso = new Date().toISOString();
    const archivedList = reports.map((report) =>
      buildDeletedReportRecord(report, actor.email, actor.name || 'Super Admin', reason, nowIso)
    );
    const CHUNK_SIZE = 200; // 200 reports * 2 ops = 400 ops (safely below Firestore 500-op batch cap)
    try {
      for (let i = 0; i < archivedList.length; i += CHUNK_SIZE) {
        const chunk = archivedList.slice(i, i + CHUNK_SIZE);
        const batch = writeBatch(db);
        for (const item of chunk) {
          batch.set(doc(db, 'deleted_reports', item.id), sanitizeForFirestore(item));
          batch.delete(doc(db, 'reports', item.id));
        }
        await batch.commit();
      }
      return archivedList;
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, 'reports');
      throw err;
    }
  },

  async restoreDeletedReport(
    deletedRecord: DeletedReportRecord,
    actorEmail: string
  ): Promise<InspectionReport> {
    const nowIso = new Date().toISOString();
    const restored: InspectionReport = {
      ...deletedRecord.report,
      id: deletedRecord.originalReportId,
      updatedAt: nowIso,
      auditLogs: [
        ...(Array.isArray(deletedRecord.report.auditLogs) ? deletedRecord.report.auditLogs : []),
        {
          timestamp: nowIso,
          user: actorEmail || 'Super Admin',
          action: 'Restored from Recovery Bin',
          details: `Restored report ${deletedRecord.reportNumber} (previously removed: ${deletedRecord.deletedReason})`,
        },
      ],
    };
    try {
      const batch = writeBatch(db);
      batch.set(doc(db, 'reports', restored.id), sanitizeForFirestore(restored));
      batch.delete(doc(db, 'deleted_reports', deletedRecord.id));
      await batch.commit();
      return restored;
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `reports/${restored.id}`);
      throw err;
    }
  },

  async restoreDeletedReportsBatch(
    deletedRecords: DeletedReportRecord[],
    actorEmail: string
  ): Promise<InspectionReport[]> {
    const nowIso = new Date().toISOString();
    const restoredList: InspectionReport[] = deletedRecords.map((deletedRecord) => ({
      ...deletedRecord.report,
      id: deletedRecord.originalReportId,
      updatedAt: nowIso,
      auditLogs: [
        ...(Array.isArray(deletedRecord.report.auditLogs) ? deletedRecord.report.auditLogs : []),
        {
          timestamp: nowIso,
          user: actorEmail || 'Super Admin',
          action: 'Restored from Recovery Bin',
          details: `Bulk restored report ${deletedRecord.reportNumber}`,
        },
      ],
    }));
    const CHUNK_SIZE = 200;
    try {
      for (let i = 0; i < restoredList.length; i += CHUNK_SIZE) {
        const chunk = restoredList.slice(i, i + CHUNK_SIZE);
        const origChunk = deletedRecords.slice(i, i + CHUNK_SIZE);
        const batch = writeBatch(db);
        for (let j = 0; j < chunk.length; j += 1) {
          batch.set(doc(db, 'reports', chunk[j].id), sanitizeForFirestore(chunk[j]));
          batch.delete(doc(db, 'deleted_reports', origChunk[j].id));
        }
        await batch.commit();
      }
      return restoredList;
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'reports');
      throw err;
    }
  },

  async saveReportsBatch(reports: InspectionReport[]): Promise<void> {
    const CHUNK_SIZE = 250;
    try {
      for (let i = 0; i < reports.length; i += CHUNK_SIZE) {
        const chunk = reports.slice(i, i + CHUNK_SIZE);
        const batch = writeBatch(db);
        for (const r of chunk) {
          batch.set(doc(db, 'reports', r.id), sanitizeForFirestore(r));
        }
        await batch.commit();
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'reports');
      throw err;
    }
  },

  async permanentlyDeleteArchivedReport(id: string): Promise<void> {
    const path = `deleted_reports/${id}`;
    try {
      await deleteDoc(doc(db, 'deleted_reports', id));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
      throw err;
    }
  },

  async fetchDeletedReportsFromServer(): Promise<DeletedReportRecord[]> {
    const path = 'deleted_reports';
    try {
      const q = query(collection(db, path), orderBy('deletedAt', 'desc'), limit(500));
      let snap;
      try {
        snap = await getDocsFromServer(q);
      } catch {
        snap = await getDocs(q);
      }
      const list: DeletedReportRecord[] = [];
      snap.forEach((docSnap) => {
        const data = docSnap.data() as DeletedReportRecord;
        if (data?.report) {
          list.push({ ...data, id: docSnap.id });
        }
      });
      return list;
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, path);
      return [];
    }
  },

  subscribeDeletedReports(
    onUpdate: (records: DeletedReportRecord[]) => void,
    onError?: (err: unknown) => void
  ): () => void {
    const path = 'deleted_reports';
    const q = query(collection(db, path), orderBy('deletedAt', 'desc'), limit(500));
    return onSnapshot(
      q,
      (snap) => {
        const list: DeletedReportRecord[] = [];
        snap.forEach((d) => {
          const data = d.data() as DeletedReportRecord;
          if (data?.report) {
            list.push({ ...data, id: d.id });
          }
        });
        onUpdate(list);
      },
      (err) => {
        if (onError) {
          onError(err);
        }
      }
    );
  },

  async deleteReport(id: string, fallbackReport?: InspectionReport, actor?: { email: string; name?: string }, reason: DeletedReportReason = 'manual_single'): Promise<void> {
    if (fallbackReport) {
      await this.archiveAndDeleteReport(
        fallbackReport,
        actor || { email: SUPER_ADMIN_EMAIL, name: 'Super Admin' },
        reason
      );
      return;
    }
    const snap = await getDoc(doc(db, 'reports', id));
    if (!snap.exists()) return;
    const existing = { id: snap.id, ...(snap.data() as Omit<InspectionReport, 'id'>) };
    await this.archiveAndDeleteReport(
      existing,
      actor || { email: SUPER_ADMIN_EMAIL, name: 'Super Admin' },
      reason
    );
  },

  subscribeReports(
    onUpdate: (reports: InspectionReport[]) => void,
    onError?: (err: unknown) => void
  ): () => void {
    const path = 'reports';
    return onSnapshot(
      collection(db, path),
      (snap) => {
        const list: InspectionReport[] = [];
        snap.forEach((d) => {
          list.push({ id: d.id, ...(d.data() as Omit<InspectionReport, 'id'>) });
        });
        list.sort((a, b) => (b.createdAt || b.inspectionDate || '').localeCompare(a.createdAt || a.inspectionDate || ''));
        onUpdate(list);
      },
      (err) => {
        if (onError) {
          onError(err);
        } else {
          handleFirestoreError(err, OperationType.GET, path);
        }
      }
    );
  },

  // --- Defect Groups ---
  async fetchDefectGroups(): Promise<DefectGroup[]> {
    const path = 'defect_groups';
    try {
      const snap = await getDocs(collection(db, path));
      const list: DefectGroup[] = [];
      snap.forEach((docSnap) => {
        list.push({ id: docSnap.id, ...(docSnap.data() as Omit<DefectGroup, 'id'>) });
      });
      return list;
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, path);
      return [];
    }
  },

  async saveDefectGroup(group: DefectGroup): Promise<void> {
    const path = `defect_groups/${group.id}`;
    try {
      await setDoc(doc(db, 'defect_groups', group.id), sanitizeForFirestore(group));
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
  },

  async deleteDefectGroup(id: string): Promise<void> {
    const path = `defect_groups/${id}`;
    try {
      await deleteDoc(doc(db, 'defect_groups', id));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  },

  // --- Defect Master ---
  async fetchDefectMaster(): Promise<DefectMasterItem[]> {
    const path = 'defect_master';
    try {
      const snap = await getDocs(collection(db, path));
      const list: DefectMasterItem[] = [];
      snap.forEach((docSnap) => {
        list.push({ id: docSnap.id, ...(docSnap.data() as Omit<DefectMasterItem, 'id'>) });
      });
      return list;
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, path);
      return [];
    }
  },

  async saveDefectMasterItem(item: DefectMasterItem): Promise<void> {
    const path = `defect_master/${item.id}`;
    try {
      await setDoc(doc(db, 'defect_master', item.id), sanitizeForFirestore(item));
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
  },

  async deleteDefectMasterItem(id: string): Promise<void> {
    const path = `defect_master/${id}`;
    try {
      await deleteDoc(doc(db, 'defect_master', id));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  },

  // --- CAPA Records ---
  async fetchCapas(): Promise<CAPARecord[]> {
    const path = 'capas';
    try {
      const snap = await getDocs(collection(db, path));
      const list: CAPARecord[] = [];
      snap.forEach((docSnap) => {
        list.push({ id: docSnap.id, ...(docSnap.data() as Omit<CAPARecord, 'id'>) });
      });
      return list;
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, path);
      return [];
    }
  },

  async fetchCapasFromServer(): Promise<CAPARecord[]> {
    const path = 'capas';
    try {
      const snap = await getDocsFromServer(collection(db, path));
      const list: CAPARecord[] = [];
      snap.forEach((docSnap) => {
        list.push({ id: docSnap.id, ...(docSnap.data() as Omit<CAPARecord, 'id'>) });
      });
      list.sort((a, b) => (Number(b.defectQuantity) || 0) - (Number(a.defectQuantity) || 0));
      return list;
    } catch {
      return this.fetchCapas();
    }
  },

  async saveCapa(capa: CAPARecord): Promise<void> {
    const path = `capas/${capa.id}`;
    try {
      await setDoc(doc(db, 'capas', capa.id), sanitizeForFirestore(capa));
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
  },

  async deleteCapa(id: string): Promise<void> {
    const path = `capas/${id}`;
    try {
      await deleteDoc(doc(db, 'capas', id));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  },

  subscribeCapas(
    onUpdate: (capas: CAPARecord[]) => void,
    onError?: (err: unknown) => void
  ): () => void {
    const path = 'capas';
    return onSnapshot(
      collection(db, path),
      (snap) => {
        const list: CAPARecord[] = [];
        snap.forEach((d) => {
          list.push({ id: d.id, ...(d.data() as Omit<CAPARecord, 'id'>) });
        });
        list.sort((a, b) => (Number(b.defectQuantity) || 0) - (Number(a.defectQuantity) || 0));
        onUpdate(list);
      },
      (err) => {
        if (onError) {
          onError(err);
        } else {
          handleFirestoreError(err, OperationType.GET, path);
        }
      }
    );
  },

  // --- Monitoring Records ---
  async fetchMonitoring(): Promise<MonitoringRecord[]> {
    const path = 'monitoring';
    try {
      const snap = await getDocs(collection(db, path));
      const list: MonitoringRecord[] = [];
      snap.forEach((docSnap) => {
        list.push({ id: docSnap.id, ...(docSnap.data() as Omit<MonitoringRecord, 'id'>) });
      });
      return list;
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, path);
      return [];
    }
  },

  async fetchMonitoringFromServer(): Promise<MonitoringRecord[]> {
    const path = 'monitoring';
    try {
      const snap = await getDocsFromServer(collection(db, path));
      const list: MonitoringRecord[] = [];
      snap.forEach((docSnap) => {
        list.push({ id: docSnap.id, ...(docSnap.data() as Omit<MonitoringRecord, 'id'>) });
      });
      return list;
    } catch {
      return this.fetchMonitoring();
    }
  },

  async saveMonitoring(record: MonitoringRecord): Promise<void> {
    const path = `monitoring/${record.id}`;
    try {
      await setDoc(doc(db, 'monitoring', record.id), sanitizeForFirestore(record));
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
  },

  async deleteMonitoring(id: string): Promise<void> {
    const path = `monitoring/${id}`;
    try {
      await deleteDoc(doc(db, 'monitoring', id));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  },

  subscribeMonitoring(
    onUpdate: (records: MonitoringRecord[]) => void,
    onError?: (err: unknown) => void
  ): () => void {
    const path = 'monitoring';
    return onSnapshot(
      collection(db, path),
      (snap) => {
        const list: MonitoringRecord[] = [];
        snap.forEach((d) => {
          list.push({ id: d.id, ...(d.data() as Omit<MonitoringRecord, 'id'>) });
        });
        onUpdate(list);
      },
      (err) => {
        if (onError) {
          onError(err);
        } else {
          handleFirestoreError(err, OperationType.GET, path);
        }
      }
    );
  },

  // --- Live App Release Broadcast (Push Update Notifications to All Users) ---
  async publishAppReleaseIfNewer(hostId: string, version: string, builtAt: string): Promise<void> {
    if (!hostId || !version || !builtAt) return;
    const safeHost = sanitizeHostId(hostId);
    const docRef = doc(db, 'app_releases', safeHost);
    try {
      let snap;
      try {
        snap = await getDocFromServer(docRef);
      } catch {
        snap = await getDoc(docRef);
      }
      const existing = snap.exists() ? (snap.data() as { version?: string; builtAt?: string }) : null;
      // Preserve very recent (<10m) manual Admin broadcast notices so a normal load doesn't clobber an active alert
      const hasRecentAdminNotice =
        existing?.version &&
        isNoticeVersion(existing.version) &&
        isFreshNotice(existing.builtAt, Date.now(), 10 * 60 * 1000);

      if (!existing || (!hasRecentAdminNotice && existing.version !== version)) {
        await setDoc(docRef, {
          version: version.slice(0, 64),
          builtAt: builtAt.slice(0, 64),
          host: safeHost,
        });
      }
    } catch {
      // Non-fatal: version.json polling and Service Worker remain active fallbacks
    }
  },

  async broadcastAppUpdateNotice(targetHosts: string[]): Promise<string> {
    const noticeId = `notice-${Date.now()}`;
    const nowIso = new Date().toISOString();
    const uniqueHosts = Array.from(new Set(targetHosts.map((h) => h.trim()).filter(Boolean)));
    await Promise.all(
      uniqueHosts.map(async (hostId) => {
        const safeHost = sanitizeHostId(hostId);
        const docRef = doc(db, 'app_releases', safeHost);
        await setDoc(docRef, {
          version: noticeId.slice(0, 64),
          builtAt: nowIso.slice(0, 64),
          host: safeHost,
        });
      })
    );
    return noticeId;
  },

  subscribeAppRelease(
    hostId: string,
    onUpdate: (release: { version: string; builtAt: string; host: string }) => void
  ): () => void {
    const safeHost = sanitizeHostId(hostId);
    const docRef = doc(db, 'app_releases', safeHost);
    return onSnapshot(
      docRef,
      (snap) => {
        if (!snap.exists()) return;
        const data = snap.data() as { version?: string; builtAt?: string; host?: string };
        if (data?.version && data?.builtAt && data?.host) {
          onUpdate({ version: data.version, builtAt: data.builtAt, host: data.host });
        }
      },
      () => {
        // Ignore transient offline/permission issues for release feed
      }
    );
  },

  // --- Registered App Users Directory, Usage Telemetry & Super Admin Delegation ---
  async getAppUserStatusByEmail(email: string): Promise<
    | { status: 'found'; user: AppUserRecord }
    | { status: 'not_found' }
    | { status: 'unavailable' }
  > {
    const normalized = normalizeEmail(email);
    if (!normalized) return { status: 'not_found' };
    const userDocId = emailToUserDocId(normalized);
    const docRef = doc(db, 'app_users', userDocId);
    try {
      const snap = await getDocFromServer(docRef);
      if (!snap.exists()) return { status: 'not_found' };
      return {
        status: 'found',
        user: mapAppUserDoc(snap.data() as Partial<AppUserRecord>, userDocId, normalized, true),
      };
    } catch {
      try {
        const cachedSnap = await getDoc(docRef);
        if (cachedSnap.exists()) {
          return {
            status: 'found',
            user: mapAppUserDoc(cachedSnap.data() as Partial<AppUserRecord>, userDocId, normalized, true),
          };
        }
      } catch {
        // ignore cache fallback failure
      }
      return { status: 'unavailable' };
    }
  },

  async getAppUserByEmail(email: string): Promise<AppUserRecord | null> {
    const result = await this.getAppUserStatusByEmail(email);
    return result.status === 'found' ? result.user : null;
  },

  async syncAppUserRecord(input: {
    name: string;
    email: string;
    passwordHash?: string;
    requiresPasswordSetup?: boolean;
    passwordSetExplicitly?: boolean;
    platform?: string;
    deviceInfo?: string;
    appHost?: string;
    createdAt?: string;
    requestedRole?: UserRole;
    initialRole?: UserRole;
    adminRequestStatus?: AdminRequestStatus;
    incrementLogin?: boolean;
    triggerAdminAlert?: boolean;
  }): Promise<AppUserRecord | null> {
    const normalized = normalizeEmail(input.email);
    if (!normalized) return null;
    const userDocId = emailToUserDocId(normalized);
    const docRef = doc(db, 'app_users', userDocId);
    const nowIso = new Date().toISOString().slice(0, 64);
    const safeName = String(input.name || 'QMS User').trim().slice(0, 120) || 'QMS User';
    const safePlatform = String(input.platform || 'Desktop').slice(0, 32);
    const safeDeviceInfo = String(input.deviceInfo || safePlatform).slice(0, 80);
    const safeAppHost = String(input.appHost || 'web-app').slice(0, 128);

    try {
      const snap = await getDoc(docRef);

      if (!snap.exists()) {
        const assignedRole: UserRole =
          normalized === SUPER_ADMIN_EMAIL
            ? 'Admin'
            : input.initialRole === 'QMS Manager' || input.initialRole === 'QMS Executive'
            ? input.initialRole
            : 'Viewer';
        const safeRequestedRole: UserRole =
          normalized === SUPER_ADMIN_EMAIL
            ? 'Admin'
            : isValidUserRole(input.requestedRole)
            ? input.requestedRole
            : assignedRole;
        const safeReqStatus: AdminRequestStatus =
          normalized === SUPER_ADMIN_EMAIL
            ? 'none'
            : input.adminRequestStatus === 'pending' && safeRequestedRole === 'Admin'
            ? 'pending'
            : 'none';

        const createPayload: Record<string, unknown> = {
          id: userDocId,
          name: safeName,
          email: normalized,
          role: assignedRole,
          requestedRole: safeRequestedRole,
          adminRequestStatus: safeReqStatus,
          requiresPasswordSetup: Boolean(input.requiresPasswordSetup),
          passwordSetExplicitly: Boolean(input.passwordSetExplicitly),
          platform: safePlatform,
          deviceInfo: safeDeviceInfo,
          appHost: safeAppHost,
          loginCount: 1,
          createdAt: String(input.createdAt || nowIso).slice(0, 64),
          lastLoginAt: nowIso,
          lastSeenAt: nowIso,
          sessionActive: true,
          updatedAt: nowIso,
        };
        if (input.passwordHash) {
          createPayload.passwordHash = String(input.passwordHash).slice(0, 256);
        }
        if (input.triggerAdminAlert && normalized !== SUPER_ADMIN_EMAIL) {
          createPayload.lastAdminAlertAt = nowIso;
        }
        await setDoc(docRef, createPayload);
        return mapAppUserDoc(createPayload as Partial<AppUserRecord>, userDocId, normalized);
      }

      const existing = snap.data() as Partial<AppUserRecord>;
      const nextCount = input.incrementLogin
        ? Math.min(1_000_000, Math.max(1, Number(existing.loginCount || 0) + 1))
        : Math.max(1, Number(existing.loginCount || 1));

      const updatePayload: Record<string, unknown> = {
        name: existing.name || safeName,
        lastLoginAt: nowIso,
        lastSeenAt: nowIso,
        sessionActive: true,
        platform: safePlatform,
        deviceInfo: safeDeviceInfo,
        appHost: safeAppHost,
        loginCount: nextCount,
        updatedAt: nowIso,
      };
      if (input.passwordHash && (!existing.passwordHash || existing.passwordSetExplicitly !== true)) {
        updatePayload.passwordHash = String(input.passwordHash).slice(0, 256);
        updatePayload.requiresPasswordSetup = Boolean(input.requiresPasswordSetup);
        updatePayload.passwordSetExplicitly = Boolean(input.passwordSetExplicitly);
      }

      const existingRole = resolveEffectiveAccountRole({
        email: existing.email || normalized,
        role: existing.role,
        grantedBy: existing.grantedBy,
      });

      if (
        input.triggerAdminAlert &&
        shouldNotifySuperAdminOnLogin({
          email: normalized,
          role: existingRole,
          requestedRole: existing.requestedRole,
          adminRequestStatus: existing.adminRequestStatus,
        })
      ) {
        updatePayload.lastAdminAlertAt = nowIso;
      }

      await updateDoc(docRef, updatePayload);
      return mapAppUserDoc({ ...existing, ...updatePayload } as Partial<AppUserRecord>, userDocId, normalized, true);
    } catch {
      return null;
    }
  },

  async syncSessionHeartbeat(email: string): Promise<void> {
    const normalized = normalizeEmail(email);
    if (!normalized) return;
    const userDocId = emailToUserDocId(normalized);
    const nowIso = new Date().toISOString().slice(0, 64);
    try {
      await updateDoc(doc(db, 'app_users', userDocId), {
        lastSeenAt: nowIso,
        sessionActive: true,
        updatedAt: nowIso,
      });
    } catch {
      // Ignore transient offline or deleted-doc heartbeat errors
    }
  },

  async markUserSessionOffline(email: string): Promise<void> {
    const normalized = normalizeEmail(email);
    if (!normalized) return;
    const userDocId = emailToUserDocId(normalized);
    const nowIso = new Date().toISOString().slice(0, 64);
    try {
      await updateDoc(doc(db, 'app_users', userDocId), {
        sessionActive: false,
        lastSeenAt: nowIso,
        updatedAt: nowIso,
      });
    } catch {
      // Ignore if offline or already deleted
    }
  },

  async updateAppUserRole(
    targetEmail: string,
    nextRole: UserRole,
    actorEmail: string,
    nextStatus?: AdminRequestStatus
  ): Promise<void> {
    const cleanActor = normalizeEmail(actorEmail);
    const cleanTarget = normalizeEmail(targetEmail);
    if (cleanActor !== SUPER_ADMIN_EMAIL) {
      throw new Error('Only Super Admin can change user access roles.');
    }
    if (!cleanTarget || cleanTarget === SUPER_ADMIN_EMAIL) {
      throw new Error('Super Admin role cannot be modified.');
    }
    const userDocId = emailToUserDocId(cleanTarget);
    const docRef = doc(db, 'app_users', userDocId);
    const nowIso = new Date().toISOString().slice(0, 64);
    const resolvedStatus: AdminRequestStatus =
      nextRole === 'Admin'
        ? 'approved'
        : nextStatus === 'rejected'
        ? 'rejected'
        : 'none';
    try {
      await updateDoc(docRef, {
        role: nextRole,
        grantedBy: nextRole === 'Admin' ? SUPER_ADMIN_EMAIL : '',
        adminRequestStatus: resolvedStatus,
        updatedAt: nowIso,
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `app_users/${userDocId}`);
    }
  },

  async deleteAppUser(targetEmail: string, actorEmail: string): Promise<void> {
    const cleanActor = normalizeEmail(actorEmail);
    const cleanTarget = normalizeEmail(targetEmail);
    if (cleanActor !== SUPER_ADMIN_EMAIL) {
      throw new Error('Only Super Admin can delete user accounts.');
    }
    if (!cleanTarget || cleanTarget === SUPER_ADMIN_EMAIL) {
      throw new Error('Primary Super Admin account cannot be deleted.');
    }
    const userDocId = emailToUserDocId(cleanTarget);
    try {
      await deleteDoc(doc(db, 'app_users', userDocId));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `app_users/${userDocId}`);
    }
  },

  async fetchAppUsersFromServer(): Promise<AppUserRecord[]> {
    const path = 'app_users';
    try {
      const q = query(collection(db, path), limit(500));
      let snap;
      try {
        snap = await getDocsFromServer(q);
      } catch {
        snap = await getDocs(q);
      }
      const list: AppUserRecord[] = [];
      snap.forEach((d) => {
        const raw = d.data() as Partial<AppUserRecord>;
        if (!raw.email) return;
        const mapped = mapAppUserDoc(raw, d.id);
        if (isLegacyUnclaimedDemoUser(mapped)) return;
        list.push(mapped);
      });
      list.sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''));
      return list;
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, path);
      return [];
    }
  },

  subscribeAppUsers(
    onUpdate: (users: AppUserRecord[]) => void,
    onError?: (err: unknown) => void
  ): () => void {
    const path = 'app_users';
    const q = query(collection(db, path), limit(500));
    return onSnapshot(
      q,
      (snap) => {
        const list: AppUserRecord[] = [];
        snap.forEach((d) => {
          const raw = d.data() as Partial<AppUserRecord>;
          if (!raw.email) return;
          const mapped = mapAppUserDoc(raw, d.id);
          if (isLegacyUnclaimedDemoUser(mapped)) return;
          list.push(mapped);
        });
        list.sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''));
        onUpdate(list);
      },
      (err) => {
        if (onError) {
          onError(err);
        }
      }
    );
  },

  subscribeAppUserByEmail(
    email: string,
    onUpdate: (user: AppUserRecord | null) => void
  ): () => void {
    const normalized = normalizeEmail(email);
    if (!normalized) return () => {};
    const userDocId = emailToUserDocId(normalized);
    const docRef = doc(db, 'app_users', userDocId);
    return onSnapshot(
      docRef,
      (snap) => {
        if (!snap.exists()) {
          onUpdate(null);
          return;
        }
        onUpdate(mapAppUserDoc(snap.data() as Partial<AppUserRecord>, userDocId, normalized));
      },
      () => {
        // Ignore transient offline listener issues
      }
    );
  },
};
