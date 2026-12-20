import React, { useMemo, useRef, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { DeletedReportRecord } from '../../types';
import {
  ArchiveRestore,
  CheckCircle2,
  Download,
  History,
  Info,
  Lock,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  PURGE_CONFIRM_PHRASE,
  buildBackupPayload,
  getDeletedReasonLabel,
  matchesConfirmPhrase,
  parseBackupPayload,
} from '../../utils/reportRecovery';
import { SUPER_ADMIN_EMAIL } from '../../utils/authSecurity';

export const ReportRecoverySection: React.FC = () => {
  const {
    reports,
    capas,
    monitoringRecords,
    deletedReports,
    isLoadingDeletedReports,
    refreshDeletedReports,
    restoreDeletedReport,
    restoreAllDeletedReports,
    permanentlyDeleteArchivedReport,
    importReportsBackup,
    canDeleteReports,
    currentUserEmail,
    addNotification,
  } = useApp();

  const [searchQuery, setSearchQuery] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [isRestoringAll, setIsRestoringAll] = useState(false);
  const [isImportingBackup, setIsImportingBackup] = useState(false);
  const [backupStatus, setBackupStatus] = useState<{
    type: 'success' | 'info' | 'error';
    text: string;
  } | null>(null);
  const [purgeTarget, setPurgeTarget] = useState<DeletedReportRecord | null>(null);
  const [purgeConfirmInput, setPurgeConfirmInput] = useState('');

  const backupInputRef = useRef<HTMLInputElement | null>(null);

  const filteredDeletedReports = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return deletedReports;
    return deletedReports.filter((item) => {
      return (
        item.reportNumber.toLowerCase().includes(q) ||
        item.orderNumber.toLowerCase().includes(q) ||
        item.styleNumber.toLowerCase().includes(q) ||
        item.buyer.toLowerCase().includes(q) ||
        item.deletedBy.toLowerCase().includes(q) ||
        getDeletedReasonLabel(item.deletedReason).toLowerCase().includes(q)
      );
    });
  }, [deletedReports, searchQuery]);

  const bsqcActiveCount = useMemo(
    () => reports.filter((r) => r.reportSource !== 'AQC').length,
    [reports]
  );
  const aqcActiveCount = useMemo(
    () => reports.filter((r) => r.reportSource === 'AQC').length,
    [reports]
  );

  const handleDownloadBackup = () => {
    try {
      const payload = buildBackupPayload(reports, capas, monitoringRecords, currentUserEmail);
      const blob = new Blob([JSON.stringify(payload, null, 2)], {
        type: 'application/json;charset=utf-8',
      });
      const url = URL.createObjectURL(blob);
      const today = new Date().toISOString().slice(0, 10);
      const link = document.createElement('a');
      link.href = url;
      link.download = `NFL-QMS-Backup-${today}.json`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      setBackupStatus({
        type: 'success',
        text: `Downloaded backup file with ${reports.length} report(s), ${capas.length} CAPA(s), and ${monitoringRecords.length} monitoring log(s).`,
      });
      addNotification('success', `Backup downloaded (${reports.length} inspection reports saved).`);
    } catch {
      setBackupStatus({
        type: 'error',
        text: 'Could not generate backup file on this device.',
      });
    }
  };

  const handleImportBackupFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!canDeleteReports) {
      addNotification('error', `Only Super Admin (${SUPER_ADMIN_EMAIL}) can restore backup files.`);
      return;
    }
    setIsImportingBackup(true);
    setBackupStatus(null);
    try {
      const rawText = await file.text();
      const { reports: parsedReports, skippedCount, exportedAt } = parseBackupPayload(rawText);
      if (parsedReports.length === 0) {
        setBackupStatus({
          type: 'error',
          text: 'No valid inspection reports were found inside that backup file.',
        });
        return;
      }
      const { addedCount, skippedExistingCount } = await importReportsBackup(parsedReports);
      const dateNote = exportedAt ? ` (backup date: ${exportedAt.slice(0, 10)})` : '';
      const skippedNote = skippedCount > 0 ? `, ${skippedCount} invalid skipped` : '';
      setBackupStatus({
        type: addedCount > 0 ? 'success' : 'info',
        text:
          addedCount > 0
            ? `Restored ${addedCount} missing report(s)${dateNote}. ${skippedExistingCount} already-present report(s) were left untouched${skippedNote}.`
            : `All ${skippedExistingCount} report(s) in that backup${dateNote} already exist in the database.`,
      });
    } catch (err) {
      setBackupStatus({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to import backup file.',
      });
    } finally {
      setIsImportingBackup(false);
    }
  };

  const handleRestoreOne = async (item: DeletedReportRecord) => {
    setBusyId(item.id);
    try {
      await restoreDeletedReport(item.id);
    } finally {
      setBusyId(null);
    }
  };

  const handleRestoreAll = async () => {
    if (deletedReports.length === 0 || isRestoringAll) return;
    setIsRestoringAll(true);
    try {
      await restoreAllDeletedReports();
    } finally {
      setIsRestoringAll(false);
    }
  };

  const handleConfirmPurge = async () => {
    if (!purgeTarget || !matchesConfirmPhrase(purgeConfirmInput, PURGE_CONFIRM_PHRASE)) return;
    setBusyId(purgeTarget.id);
    try {
      await permanentlyDeleteArchivedReport(purgeTarget.id);
      setPurgeTarget(null);
      setPurgeConfirmInput('');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div
      className="bg-white rounded-xl p-5 border border-emerald-200/80 shadow-2xs space-y-4"
      data-testid="settings-report-recovery-section"
    >
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-100 pb-3">
        <div>
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2 flex-wrap">
            <ArchiveRestore className="w-4 h-4 text-emerald-600" />
            <span>8. Report Protection, Recovery Bin &amp; Backup</span>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-[11px] font-bold text-emerald-700">
              <ShieldCheck className="w-3 h-3" />
              Trash-Before-Delete Active
            </span>
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Only Super Admin (<span className="font-mono font-semibold text-slate-700">{SUPER_ADMIN_EMAIL}</span>) can delete reports, and every deletion requires typed confirmation and moves safely into this Recovery Bin first.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleDownloadBackup}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs transition-colors cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Download Full Backup (.json)
          </button>

          {canDeleteReports && (
            <>
              <input
                ref={backupInputRef}
                type="file"
                accept="application/json,.json"
                onChange={handleImportBackupFile}
                className="hidden"
              />
              <button
                type="button"
                disabled={isImportingBackup}
                onClick={() => backupInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 text-xs font-bold shadow-2xs transition-colors cursor-pointer disabled:opacity-50"
              >
                <Upload className="w-3.5 h-3.5 text-sky-600" />
                {isImportingBackup ? 'Restoring...' : 'Restore from Backup (.json)'}
              </button>
            </>
          )}
        </div>
      </div>

      {/* Summary metrics */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
          <div className="text-[11px] font-semibold text-slate-500">Protected Active Reports</div>
          <div className="text-lg font-black text-slate-900 mt-0.5">{reports.length}</div>
          <div className="text-[10px] text-slate-500">BSQC {bsqcActiveCount} &bull; AQC {aqcActiveCount}</div>
        </div>
        <div className="p-3 rounded-lg bg-emerald-50/70 border border-emerald-200">
          <div className="text-[11px] font-semibold text-emerald-800">In Recovery Bin</div>
          <div className="text-lg font-black text-emerald-700 mt-0.5">{deletedReports.length}</div>
          <div className="text-[10px] text-emerald-700/80">Ready to restore</div>
        </div>
        <div className="p-3 rounded-lg bg-sky-50/70 border border-sky-200">
          <div className="text-[11px] font-semibold text-sky-800">Delete Permission</div>
          <div className="text-xs font-black text-sky-900 mt-1 flex items-center gap-1">
            <Lock className="w-3.5 h-3.5 text-sky-600 shrink-0" />
            Super Admin Only
          </div>
          <div className="text-[10px] text-sky-700/80 truncate">{SUPER_ADMIN_EMAIL}</div>
        </div>
        <div className="p-3 rounded-lg bg-amber-50/70 border border-amber-200">
          <div className="text-[11px] font-semibold text-amber-800">Accidental Delete Guard</div>
          <div className="text-xs font-black text-amber-900 mt-1">Typed Confirmation</div>
          <div className="text-[10px] text-amber-700/80">Database atomic archive</div>
        </div>
      </div>

      {/* Backup action feedback */}
      {backupStatus && (
        <div
          className={`rounded-lg px-3 py-2 text-xs font-semibold border flex items-center gap-2 ${
            backupStatus.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : backupStatus.type === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-800'
              : 'bg-sky-50 border-sky-200 text-sky-800'
          }`}
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{backupStatus.text}</span>
        </div>
      )}

      {/* Honest note regarding previously hard-deleted reports */}
      <div className="rounded-lg bg-amber-50/70 border border-amber-200 px-3.5 py-2.5 flex items-start gap-2.5 text-[11px] text-amber-900 leading-relaxed">
        <Info className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
        <div>
          <strong>About reports deleted before this update:</strong> Previous versions performed immediate permanent deletion without a Recovery Bin, so reports removed earlier cannot be pulled back automatically inside the app. You can check Firebase / Google Cloud Console Point-in-Time Recovery (if enabled for your database) or restore missing PDFs/a saved backup file here. From now on, <strong>every deleted report is automatically archived below and protected from hard deletion</strong>.
        </div>
      </div>

      {/* Recovery Bin toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-1">
        <div className="relative flex-1 max-w-sm">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search deleted report no, PO, style, buyer..."
            className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={isLoadingDeletedReports}
            onClick={() => refreshDeletedReports()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoadingDeletedReports ? 'animate-spin' : ''}`} />
            Refresh Bin
          </button>

          {canDeleteReports && deletedReports.length > 0 && (
            <button
              type="button"
              disabled={isRestoringAll}
              onClick={handleRestoreAll}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs transition-colors cursor-pointer disabled:opacity-50"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              {isRestoringAll ? 'Restoring All...' : `Restore All (${deletedReports.length})`}
            </button>
          )}
        </div>
      </div>

      {/* Deleted reports table */}
      <div className="overflow-x-auto border border-slate-200 rounded-xl">
        <table className="w-full text-xs text-left">
          <thead className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200">
            <tr>
              <th className="py-2.5 px-3">Report No</th>
              <th className="py-2.5 px-3">PO / Style / Buyer</th>
              <th className="py-2.5 px-3">Date &amp; Source</th>
              <th className="py-2.5 px-3">Deleted Info</th>
              <th className="py-2.5 px-3 text-right">Recovery Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {isLoadingDeletedReports && deletedReports.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-8 text-center text-slate-400">
                  Loading Recovery Bin...
                </td>
              </tr>
            ) : filteredDeletedReports.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-8 text-center text-slate-500">
                  <div className="flex flex-col items-center gap-1.5">
                    <History className="w-5 h-5 text-emerald-500" />
                    <span className="font-semibold text-slate-700">
                      {deletedReports.length === 0
                        ? 'Recovery Bin is empty — zero reports deleted since protection was enabled.'
                        : 'No deleted reports match your search.'}
                    </span>
                  </div>
                </td>
              </tr>
            ) : (
              filteredDeletedReports.map((item) => {
                const isBusy = busyId === item.id || isRestoringAll;
                return (
                  <tr key={item.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-2.5 px-3 font-mono font-bold text-slate-900 whitespace-nowrap">
                      {item.reportNumber}
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="font-semibold text-slate-800 truncate max-w-[200px]">
                        {item.orderNumber || '—'}
                      </div>
                      <div className="text-[11px] text-slate-500 truncate max-w-[200px]">
                        Style {item.styleNumber || '—'} &bull; {item.buyer || 'BESTSELLER'}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <div className="font-medium text-slate-800">{item.inspectionDate || '—'}</div>
                      <div className="text-[11px] text-slate-500">
                        {item.reportSource} &bull; OQL {Number(item.oql || 0).toFixed(2)}%
                      </div>
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <div className="text-[11px] font-semibold text-slate-700">
                        {item.deletedAt ? item.deletedAt.slice(0, 16).replace('T', ' ') : '—'}
                      </div>
                      <div className="text-[10px] text-slate-500">
                        {getDeletedReasonLabel(item.deletedReason)} &bull; {item.deletedByName || item.deletedBy}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-right whitespace-nowrap">
                      {canDeleteReports ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleRestoreOne(item)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-50"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>{busyId === item.id ? 'Restoring...' : 'Restore'}</span>
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              setPurgeConfirmInput('');
                              setPurgeTarget(item);
                            }}
                            title="Permanently delete from Recovery Bin (cannot be undone)"
                            aria-label={`Permanently delete ${item.reportNumber}`}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-50"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      ) : (
                        <span className="text-[11px] text-slate-400 font-medium">
                          Super Admin Only
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Permanent Purge Confirmation Modal */}
      {purgeTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Confirm Permanent Delete from Recovery Bin"
        >
          <div className="bg-white rounded-2xl max-w-md w-full p-5 shadow-2xl border border-rose-200 space-y-4">
            <h4 className="text-sm font-black text-rose-700 flex items-center gap-1.5">
              <Trash2 className="w-4 h-4" />
              <span>Permanently Delete Archived Report</span>
            </h4>
            <p className="text-xs text-slate-600 leading-relaxed">
              This will permanently remove report{' '}
              <strong className="font-mono text-slate-900">{purgeTarget.reportNumber}</strong> from the Recovery Bin. After this step, it cannot be recovered inside the app.
            </p>
            <div className="space-y-1.5 bg-rose-50 border border-rose-200 rounded-xl p-3">
              <label className="block text-[11px] font-bold text-rose-900">
                Type{' '}
                <span className="font-mono px-1.5 py-0.5 rounded bg-white border border-rose-300">
                  {PURGE_CONFIRM_PHRASE}
                </span>{' '}
                to confirm:
              </label>
              <input
                type="text"
                value={purgeConfirmInput}
                onChange={(e) => setPurgeConfirmInput(e.target.value)}
                placeholder={`Type ${PURGE_CONFIRM_PHRASE}`}
                autoFocus
                className="w-full px-3 py-2 rounded-lg border border-rose-300 bg-white text-xs font-mono font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-rose-500"
              />
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={busyId === purgeTarget.id}
                onClick={() => {
                  setPurgeTarget(null);
                  setPurgeConfirmInput('');
                }}
                className="px-3.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={
                  !matchesConfirmPhrase(purgeConfirmInput, PURGE_CONFIRM_PHRASE) ||
                  busyId === purgeTarget.id
                }
                onClick={handleConfirmPurge}
                className="px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:bg-slate-300 disabled:text-slate-500 disabled:cursor-not-allowed text-white text-xs font-bold cursor-pointer"
              >
                {busyId === purgeTarget.id ? 'Deleting...' : 'Delete Forever'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
