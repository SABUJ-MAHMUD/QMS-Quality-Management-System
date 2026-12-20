import React, { useState, useEffect, useMemo } from 'react';
import { useApp } from '../../context/AppContext';
import { AppUserRecord } from '../../types';
import {
  Target,
  Calendar,
  Building,
  Shield,
  Trash2,
  RotateCcw,
  Database,
  Save,
  CheckCircle2,
  BellRing,
  RefreshCw,
  Users,
  UserCheck,
  UserX,
  Search,
  Smartphone,
  Monitor,
  Lock,
  Globe,
  Activity,
  Clock,
} from 'lucide-react';
import { firestoreService } from '../../services/firestoreService';
import { acknowledgeNoticeVersion, NETLIFY_PRODUCTION_HOST } from '../../utils/appRelease';
import {
  isUserOnlineNow,
  normalizeEmail,
  SUPER_ADMIN_EMAIL,
} from '../../utils/authSecurity';
import { WIPE_CONFIRM_PHRASE, matchesConfirmPhrase } from '../../utils/reportRecovery';
import { ReportRecoverySection } from './ReportRecoverySection';

const CURRENT_APP_BUILD_ID = typeof __APP_BUILD_ID__ !== 'undefined' ? __APP_BUILD_ID__ : 'dev';
const CURRENT_APP_BUILT_AT = typeof __APP_BUILT_AT__ !== 'undefined' ? __APP_BUILT_AT__ : '';
const APP_BASE_URL = (import.meta.env.BASE_URL || '/').replace(/\/?$/, '/');

export const SettingsView: React.FC = () => {
  const {
    settings,
    updateSettings,
    currentUserRole,
    currentUserEmail,
    isSuperAdmin,
    hasDemoData,
    clearDemoData,
    restoreDemoData,
    clearAllData,
    canManageSettings,
    canDeleteReports,
    addNotification,
    appUsers,
    isLoadingAppUsers,
    refreshAppUsers,
    updateRegisteredAppUserRole,
    removeAppUser,
  } = useApp();

  const [targetOql, setTargetOql] = useState(settings.targetOql);
  const [fyStartMonth, setFyStartMonth] = useState(settings.financialYearStartMonth);
  const [factoryName, setFactoryName] = useState(settings.factoryName);
  const [defaultBuyer, setDefaultBuyer] = useState(settings.defaultBuyer);
  const [oqlDecimals, setOqlDecimals] = useState(settings.oqlDecimals);
  const [isCheckingUpdate, setIsCheckingUpdate] = useState(false);
  const [isBroadcastingUpdate, setIsBroadcastingUpdate] = useState(false);
  const [updateCheckStatus, setUpdateCheckStatus] = useState<string>('');
  const [showWipeConfirm, setShowWipeConfirm] = useState(false);
  const [wipeConfirmInput, setWipeConfirmInput] = useState('');
  const [isWiping, setIsWiping] = useState(false);

  // Section 7: Registered Users Directory, Live Online Presence & Admin Access Control
  const [userSearchQuery, setUserSearchQuery] = useState<string>('');
  const [updatingRoleEmail, setUpdatingRoleEmail] = useState<string | null>(null);
  const [confirmDeleteUser, setConfirmDeleteUser] = useState<AppUserRecord | null>(null);
  const [isDeletingUser, setIsDeletingUser] = useState<boolean>(false);
  const [presenceNowMs, setPresenceNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setPresenceNowMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const handleRefreshUsers = async () => {
    setPresenceNowMs(Date.now());
    await refreshAppUsers();
  };

  const handleApproveAdmin = async (user: AppUserRecord) => {
    if (!isSuperAdmin) {
      addNotification('error', `Only Super Admin (${SUPER_ADMIN_EMAIL}) can approve Admin access.`);
      return;
    }
    if (normalizeEmail(user.email) === SUPER_ADMIN_EMAIL) return;

    setUpdatingRoleEmail(user.email);
    try {
      await updateRegisteredAppUserRole(user.email, 'Admin', 'approved');
      addNotification('success', `Approved Admin & PDF Upload access for ${user.email}.`);
    } catch {
      addNotification('error', `Failed to approve Admin access for ${user.email}.`);
    } finally {
      setUpdatingRoleEmail(null);
    }
  };

  const handleDeclineAdmin = async (user: AppUserRecord) => {
    if (!isSuperAdmin) return;
    if (normalizeEmail(user.email) === SUPER_ADMIN_EMAIL) return;

    setUpdatingRoleEmail(user.email);
    try {
      await updateRegisteredAppUserRole(user.email, 'Viewer', 'rejected');
      addNotification('info', `Declined Admin request for ${user.email} — kept in Viewer mode.`);
    } catch {
      addNotification('error', `Failed to update status for ${user.email}.`);
    } finally {
      setUpdatingRoleEmail(null);
    }
  };

  const handleToggleUserAdmin = async (user: AppUserRecord) => {
    if (!isSuperAdmin) {
      addNotification('error', `Only Super Admin (${SUPER_ADMIN_EMAIL}) can modify Admin access.`);
      return;
    }
    if (normalizeEmail(user.email) === SUPER_ADMIN_EMAIL) return;

    const nextRole =
      user.role === 'Admin'
        ? user.requestedRole && user.requestedRole !== 'Admin'
          ? user.requestedRole
          : 'Viewer'
        : 'Admin';
    const nextStatus = nextRole === 'Admin' ? 'approved' : 'none';

    setUpdatingRoleEmail(user.email);
    try {
      await updateRegisteredAppUserRole(user.email, nextRole, nextStatus);
      addNotification(
        'success',
        nextRole === 'Admin'
          ? `Granted Admin & PDF Upload access to ${user.email}.`
          : `Revoked Admin access for ${user.email} (set back to ${nextRole}).`
      );
    } catch {
      addNotification('error', `Failed to update access role for ${user.email}.`);
    } finally {
      setUpdatingRoleEmail(null);
    }
  };

  const handleConfirmDeleteUser = async () => {
    if (!confirmDeleteUser || !isSuperAdmin) return;
    if (normalizeEmail(confirmDeleteUser.email) === SUPER_ADMIN_EMAIL) return;

    const target = confirmDeleteUser;
    setIsDeletingUser(true);
    try {
      await removeAppUser(target.email);
      setConfirmDeleteUser(null);
      addNotification('info', `Removed ${target.name} (${target.email}) from the workspace directory.`);
    } catch {
      addNotification('error', `Failed to remove ${target.email}. Please try again.`);
    } finally {
      setIsDeletingUser(false);
    }
  };

  const filteredUsers = useMemo(() => {
    const q = userSearchQuery.trim().toLowerCase();
    if (!q) return appUsers;
    return appUsers.filter(
      (u) =>
        u.name.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.role.toLowerCase().includes(q) ||
        (u.appHost || '').toLowerCase().includes(q) ||
        (u.deviceInfo || '').toLowerCase().includes(q)
    );
  }, [appUsers, userSearchQuery]);

  const pendingAdminList = useMemo(
    () =>
      appUsers.filter(
        (u) => normalizeEmail(u.email) !== SUPER_ADMIN_EMAIL && u.adminRequestStatus === 'pending'
      ),
    [appUsers]
  );

  const onlineUsersCount = useMemo(
    () =>
      appUsers.filter(
        (u) =>
          normalizeEmail(u.email) === normalizeEmail(currentUserEmail) ||
          isUserOnlineNow(u, presenceNowMs)
      ).length,
    [appUsers, currentUserEmail, presenceNowMs]
  );

  const adminCount = useMemo(
    () => appUsers.filter((u) => u.role === 'Admin').length,
    [appUsers]
  );
  const mobileCount = useMemo(
    () => appUsers.filter((u) => u.platform === 'Mobile').length,
    [appUsers]
  );
  const desktopCount = useMemo(
    () => appUsers.filter((u) => u.platform !== 'Mobile').length,
    [appUsers]
  );
  const totalSessionsCount = useMemo(
    () => appUsers.reduce((acc, u) => acc + Math.max(1, Number(u.loginCount || 1)), 0),
    [appUsers]
  );

  const handleCheckLiveUpdate = async () => {
    setIsCheckingUpdate(true);
    setUpdateCheckStatus('');
    try {
      const res = await fetch(`${APP_BASE_URL}version.json?t=${Date.now()}`, {
        cache: 'no-store',
        headers: {
          'Cache-Control': 'no-cache, no-store, must-revalidate',
          Pragma: 'no-cache',
        },
      });
      if (res.ok && (res.headers.get('content-type') || '').includes('application/json')) {
        const data = await res.json();
        if (data?.version && data.version !== CURRENT_APP_BUILD_ID && CURRENT_APP_BUILD_ID !== 'dev') {
          setUpdateCheckStatus(`New server version #${String(data.version).slice(-6)} detected! Opening update popup...`);
          window.dispatchEvent(new CustomEvent('qms:check-app-update'));
        } else {
          setUpdateCheckStatus(`Running latest build (#${String(data?.version || CURRENT_APP_BUILD_ID).slice(-6)}).`);
        }
      } else {
        setUpdateCheckStatus('Checked server manifest — no newer build returned.');
      }
    } catch {
      setUpdateCheckStatus('Unable to reach server manifest while offline.');
    } finally {
      setIsCheckingUpdate(false);
    }
  };

  const handleBroadcastUpdateToUsers = async () => {
    setIsBroadcastingUpdate(true);
    setUpdateCheckStatus('');
    try {
      const currentHost = typeof window !== 'undefined' ? window.location.hostname : NETLIFY_PRODUCTION_HOST;
      const noticeId = await firestoreService.broadcastAppUpdateNotice([
        currentHost,
        NETLIFY_PRODUCTION_HOST,
      ]);
      // Mark as acknowledged for the sender's own tab so Admin doesn't get interrupted mid-work
      acknowledgeNoticeVersion(noticeId);
      setUpdateCheckStatus(
        `Update alert #${noticeId.slice(-6)} sent live to all active desktop & mobile users.`
      );
      addNotification(
        'success',
        `Broadcasted "New App Update Ready" alert (#${noticeId.slice(-6)}) to all connected users.`
      );
    } catch {
      setUpdateCheckStatus('Failed to send live update alert. Please verify network connection.');
      addNotification('error', 'Failed to broadcast app update alert to users.');
    } finally {
      setIsBroadcastingUpdate(false);
    }
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    updateSettings({
      targetOql: Number(targetOql),
      financialYearStartMonth: Number(fyStartMonth),
      factoryName,
      defaultBuyer,
      oqlDecimals: Number(oqlDecimals),
    });
  };

  const monthNames = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
  ];

  return (
    <div className="p-4 sm:p-6 pb-24 max-w-5xl mx-auto space-y-6">
      {/* Title */}
      <div>
        <h2 className="text-xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
          QMS System Configuration & Standards
          <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200">
            Settings
          </span>
        </h2>
        <p className="text-xs text-slate-500 mt-0.5">
          Configure official buyer OQL targets, financial year cycles, factory details, and access control.
        </p>
      </div>

      {/* Main Settings Form */}
      <form onSubmit={handleSave} className="space-y-6">
        <div className="bg-white rounded-xl p-5 border border-slate-200/80 shadow-2xs space-y-4">
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2 border-b pb-2">
            <Target className="w-4 h-4 text-sky-600" />
            1. Buyer Observed Quality Level (OQL) Target
          </h3>
          <p className="text-xs text-slate-500">
            Standard acceptable defect threshold for BESTSELLER buyer audits. Target is typically 4.50%.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <div>
              <label className="block text-slate-700 font-semibold mb-1">
                Target OQL Percentage (%)
              </label>
              <div className="relative max-w-xs">
                <input
                  type="number"
                  step="0.01"
                  min="0.1"
                  max="20"
                  disabled={!canManageSettings}
                  value={targetOql}
                  onChange={(e) => setTargetOql(parseFloat(e.target.value) || 0)}
                  className="w-full border border-slate-300 rounded-lg p-2 font-bold text-slate-900 focus:outline-none focus:border-sky-500 disabled:bg-slate-100"
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 font-bold">
                  %
                </span>
              </div>
              <span className="text-[10px] text-slate-400 mt-1 block">
                Default: 4.50% (BESTSELLER Standard)
              </span>
            </div>

            <div>
              <label className="block text-slate-700 font-semibold mb-1">
                Decimal Precision for OQL Math
              </label>
              <select
                disabled={!canManageSettings}
                value={oqlDecimals}
                onChange={(e) => setOqlDecimals(parseInt(e.target.value))}
                className="w-full max-w-xs border border-slate-300 rounded-lg p-2 font-medium text-slate-900 focus:outline-none focus:border-sky-500 disabled:bg-slate-100"
              >
                <option value={2}>2 Decimals (e.g. 5.77%)</option>
                <option value={1}>1 Decimal (e.g. 5.8%)</option>
                <option value={3}>3 Decimals (e.g. 5.769%)</option>
              </select>
            </div>
          </div>
        </div>

        {/* Financial Year Cycle */}
        <div className="bg-white rounded-xl p-5 border border-slate-200/80 shadow-2xs space-y-4">
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2 border-b pb-2">
            <Calendar className="w-4 h-4 text-indigo-600" />
            2. Financial Year (FY) Definition
          </h3>
          <p className="text-xs text-slate-500">
            Specify the starting month of the financial cycle. By default, BESTSELLER factory quality follows August to July (e.g. FY26/27 = August 2026 to July 2027).
          </p>

          <div className="max-w-xs text-xs">
            <label className="block text-slate-700 font-semibold mb-1">
              Financial Year Start Month
            </label>
            <select
              disabled={!canManageSettings}
              value={fyStartMonth}
              onChange={(e) => setFyStartMonth(parseInt(e.target.value))}
              className="w-full border border-slate-300 rounded-lg p-2 font-bold text-slate-900 focus:outline-none focus:border-sky-500 disabled:bg-slate-100"
            >
              {monthNames.map((m, idx) => (
                <option key={m} value={idx + 1}>
                  {m} (Cycle: {m} to {monthNames[(idx + 11) % 12]})
                </option>
              ))}
            </select>
            <span className="text-[10px] text-slate-400 mt-1 block">
              Currently: August &rarr; July (FY26/27)
            </span>
          </div>
        </div>

        {/* Organization / Factory Profile */}
        <div className="bg-white rounded-xl p-5 border border-slate-200/80 shadow-2xs space-y-4">
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2 border-b pb-2">
            <Building className="w-4 h-4 text-emerald-600" />
            3. Factory & Buyer Entity Configuration
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <div>
              <label className="block text-slate-700 font-semibold mb-1">Factory Name</label>
              <input
                type="text"
                disabled={!canManageSettings}
                value={factoryName}
                onChange={(e) => setFactoryName(e.target.value)}
                className="w-full border border-slate-300 rounded-lg p-2 font-bold text-slate-900 focus:outline-none focus:border-sky-500 disabled:bg-slate-100"
              />
            </div>
            <div>
              <label className="block text-slate-700 font-semibold mb-1">Default Buyer</label>
              <input
                type="text"
                disabled={!canManageSettings}
                value={defaultBuyer}
                onChange={(e) => setDefaultBuyer(e.target.value)}
                className="w-full border border-slate-300 rounded-lg p-2 font-bold text-slate-900 focus:outline-none focus:border-sky-500 disabled:bg-slate-100"
              />
            </div>
          </div>
        </div>

        {canManageSettings && (
          <div className="flex justify-end">
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold shadow-xs transition-colors"
            >
              <Save className="w-4 h-4" />
              Save Configuration Changes
            </button>
          </div>
        )}
      </form>

      {/* Role-Based Access Control (RBAC) Overview */}
      <div className="bg-white rounded-xl p-5 border border-slate-200/80 shadow-2xs space-y-3">
        <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2 border-b pb-2">
          <Shield className="w-4 h-4 text-sky-600" />
          4. Role-Based Access Control (RBAC) Matrix
        </h3>
        <p className="text-xs text-slate-500">
          Current active session role: <strong className="text-sky-700">{currentUserRole}</strong>
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
            <span className="font-bold text-slate-900 block mb-1">1. Admin</span>
            <p className="text-slate-500 text-[11px]">Upload PDFs, edit records, and manage settings. Only Super Admin ({SUPER_ADMIN_EMAIL}) can delete reports, restore from Recovery Bin, or reset data.</p>
          </div>
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
            <span className="font-bold text-slate-900 block mb-1">2. QMS Manager</span>
            <p className="text-slate-500 text-[11px]">Preview / review mode for inspection data, CAPA, monitoring, and reports.</p>
          </div>
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
            <span className="font-bold text-slate-900 block mb-1">3. QMS Executive</span>
            <p className="text-slate-500 text-[11px]">Preview / review mode for classifications and report analytics.</p>
          </div>
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
            <span className="font-bold text-slate-900 block mb-1">4. Viewer</span>
            <p className="text-slate-500 text-[11px]">Default shared-link mode: read-only access to dashboards, charts, database, and exports.</p>
          </div>
        </div>
      </div>

      {/* Demonstration Data Management */}
      <div className="bg-amber-50/60 rounded-xl p-5 border border-amber-200 shadow-2xs space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold text-amber-900 flex items-center gap-2">
              <Database className="w-4 h-4 text-amber-700" />
              5. Demonstration Data Management
            </h3>
            <p className="text-xs text-amber-800 mt-0.5">
              Reset or restore the realistic initial demonstration records (Sample Order DEMO-001 with 30 defects &amp; 5.77% OQL).
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setWipeConfirmInput('');
                setShowWipeConfirm(true);
              }}
              disabled={!canDeleteReports}
              title={
                canDeleteReports
                  ? 'Safely archive all reports to Recovery Bin and reset active view to zero'
                  : `Locked: Only Super Admin (${SUPER_ADMIN_EMAIL}) can reset workspace data`
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs shadow-xs transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Reset to 0 (Move to Bin)
            </button>
            {hasDemoData ? (
              <button
                type="button"
                onClick={clearDemoData}
                disabled={!canManageSettings}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-amber-100 text-amber-800 border border-amber-300 font-bold text-xs shadow-2xs transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5 text-amber-700" />
                Clear Demo Data
              </button>
            ) : (
              <button
                type="button"
                onClick={restoreDemoData}
                disabled={!canManageSettings}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-amber-100 text-amber-800 border border-amber-300 font-bold text-xs shadow-2xs transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5 text-amber-700" />
                Restore Demo Data
              </button>
            )}
          </div>
        </div>
      </div>

      {/* App Version & Live Update Notification Broadcast */}
      <div className="bg-sky-50/70 rounded-xl p-5 border border-sky-200 shadow-2xs space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <BellRing className="w-4 h-4 text-sky-600" />
              6. App Version &amp; Live Update Notification
            </h3>
            <p className="text-xs text-slate-600 mt-0.5">
              Running Build: <span className="font-mono font-bold text-slate-800">#{String(CURRENT_APP_BUILD_ID).slice(-6)}</span>
              {CURRENT_APP_BUILT_AT ? ` • ${CURRENT_APP_BUILT_AT.slice(0, 16).replace('T', ' ')} UTC` : ''}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">
              After pushing code to GitHub &amp; GitHub Pages deploy completes, active users auto-receive the update popup within seconds—or send an instant push notification right now.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleCheckLiveUpdate}
              disabled={isCheckingUpdate}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 font-bold text-xs shadow-2xs transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-sky-600 ${isCheckingUpdate ? 'animate-spin' : ''}`} />
              Check Server Version
            </button>
            {canManageSettings && (
              <button
                type="button"
                onClick={handleBroadcastUpdateToUsers}
                disabled={isBroadcastingUpdate}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white font-bold text-xs shadow-xs transition-colors cursor-pointer disabled:opacity-50"
              >
                <BellRing className="w-3.5 h-3.5" />
                {isBroadcastingUpdate ? 'Sending Alert...' : 'Notify All Users of Update'}
              </button>
            )}
          </div>
        </div>
        {updateCheckStatus && (
          <div className="text-xs font-semibold text-sky-800 bg-white/90 border border-sky-200 rounded-lg px-3 py-2 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{updateCheckStatus}</span>
          </div>
        )}
      </div>

      {/* 7. App Usage Directory & Admin Access Control */}
      <div className="bg-white rounded-xl p-5 border border-slate-200/80 shadow-2xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2 flex-wrap">
              <Users className="w-4 h-4 text-emerald-600" />
              <span>7. App Usage Directory &amp; Admin Access Control</span>
              <span className="inline-flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                {onlineUsersCount} Live Online
              </span>
              <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200">
                {appUsers.length} Registered
              </span>
              {pendingAdminList.length > 0 && (
                <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-300 animate-pulse">
                  {pendingAdminList.length} Admin Approval Pending
                </span>
              )}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Live directory of users currently online or previously signed in via this app link (device, link URL, session count, and active role). Only Super Admin (<span className="font-mono text-slate-700">{SUPER_ADMIN_EMAIL}</span>) can grant, revoke, or remove accounts.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={userSearchQuery}
                onChange={(e) => setUserSearchQuery(e.target.value)}
                placeholder="Search user, email, link..."
                className="pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:border-sky-500 w-44 sm:w-52"
              />
            </div>

            <button
              type="button"
              onClick={handleRefreshUsers}
              disabled={isLoadingAppUsers}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-300 font-bold text-xs cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-sky-600 ${isLoadingAppUsers ? 'animate-spin' : ''}`} />
              <span>Refresh List</span>
            </button>
          </div>
        </div>

        {/* Pending Admin Approval Alert Banner (Super Admin Only) */}
        {isSuperAdmin && pendingAdminList.length > 0 && (
          <div className="rounded-xl bg-amber-50/90 border border-amber-300 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-xs font-black text-amber-900 flex items-center gap-1.5">
                <BellRing className="w-4 h-4 text-amber-600" />
                <span>Pending Admin Access Requests ({pendingAdminList.length})</span>
              </h4>
              <span className="text-[11px] font-semibold text-amber-700">
                Users currently in Viewer mode until approved
              </span>
            </div>
            <div className="space-y-2">
              {pendingAdminList.map((reqUser) => {
                const isUpdating = updatingRoleEmail === reqUser.email;
                return (
                  <div
                    key={reqUser.id}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-white border border-amber-200 rounded-lg px-3 py-2 text-xs"
                  >
                    <div>
                      <div className="font-bold text-slate-900">
                        {reqUser.name}{' '}
                        <span className="font-mono font-normal text-slate-600">({reqUser.email})</span>
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {reqUser.deviceInfo || reqUser.platform || 'Web'} &bull; Link:{' '}
                        <span className="font-mono">{reqUser.appHost || 'web-app'}</span> &bull; Requested Admin at{' '}
                        {(reqUser.lastAdminAlertAt || reqUser.createdAt || '').replace('T', ' ').slice(0, 16)}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={isUpdating}
                        onClick={() => handleApproveAdmin(reqUser)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                      >
                        <UserCheck className="w-3 h-3" />
                        <span>{isUpdating ? 'Approving...' : 'Approve Admin'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={isUpdating}
                        onClick={() => handleDeclineAdmin(reqUser)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-bold cursor-pointer disabled:opacity-50"
                      >
                        <UserX className="w-3 h-3" />
                        <span>Keep Viewer</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* How Super Admin Grants Access & Live Multi-User Guide */}
        <div className="rounded-lg bg-sky-50/70 border border-sky-200/80 px-3.5 py-2.5 text-[11px] text-sky-900 space-y-1">
          <div>
            <span className="font-bold">How {SUPER_ADMIN_EMAIL} manages users:</span>{' '}
            <span className="text-sky-800">
              Click <strong>Approve Admin</strong> / <strong>Grant Admin</strong> to promote a user,{' '}
              <strong>Revoke Admin</strong> to return them to read-only access, or the{' '}
              <strong>Delete</strong> button to permanently remove any user from this directory.
            </span>
          </div>
          <div className="text-sky-800">
            <span className="font-bold">Multi-User Live Sync Capacity:</span> Supports live real-time viewing across concurrent Viewers &amp; Admins (10–30 concurrent daily tabs on the free Spark tier; hundreds to 10,000+ concurrent live sessions with zero delay when upgraded to Blaze).
          </div>
        </div>

        {/* Summary Counters */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs">
          <div className="p-2.5 rounded-lg bg-emerald-50/80 border border-emerald-200 flex items-center justify-between">
            <span className="text-emerald-800 font-semibold">Live Online</span>
            <span className="font-black text-emerald-700">{onlineUsersCount}</span>
          </div>
          <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between">
            <span className="text-slate-600 font-semibold">Registered</span>
            <span className="font-black text-slate-900">{appUsers.length}</span>
          </div>
          <div className="p-2.5 rounded-lg bg-indigo-50/80 border border-indigo-200 flex items-center justify-between">
            <span className="text-indigo-800 font-semibold">Total Opens</span>
            <span className="font-black text-indigo-700">{totalSessionsCount}</span>
          </div>
          <div className="p-2.5 rounded-lg bg-sky-50/80 border border-sky-200 flex items-center justify-between">
            <span className="text-sky-800 font-semibold">Mob / Desk</span>
            <span className="font-black text-sky-700">{mobileCount} / {desktopCount}</span>
          </div>
          <div className="p-2.5 rounded-lg bg-amber-50/80 border border-amber-200 flex items-center justify-between">
            <span className="text-amber-800 font-semibold">Admins / Req</span>
            <span className="font-black text-amber-700">{adminCount} / {pendingAdminList.length}</span>
          </div>
        </div>

        {/* Serial User & Usage Table */}
        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 text-slate-600 border-b border-slate-200 text-[11px] uppercase tracking-wider">
                <th className="py-2.5 px-3 font-bold w-10 text-center">SL</th>
                <th className="py-2.5 px-3 font-bold">User &amp; Email</th>
                <th className="py-2.5 px-3 font-bold">Device &amp; Link Used</th>
                <th className="py-2.5 px-3 font-bold">Usage Activity</th>
                <th className="py-2.5 px-3 font-bold">Access Role</th>
                <th className="py-2.5 px-3 font-bold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {isLoadingAppUsers && appUsers.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-400 font-medium">
                    Loading active users &amp; usage records...
                  </td>
                </tr>
              ) : filteredUsers.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-400 font-medium">
                    No matching users found yet. Users appear here automatically once they open or sign in to the app.
                  </td>
                </tr>
              ) : (
                filteredUsers.map((user, idx) => {
                  const isRowSuperAdmin = normalizeEmail(user.email) === SUPER_ADMIN_EMAIL;
                  const isRowSelf = normalizeEmail(user.email) === normalizeEmail(currentUserEmail);
                  const isOnline = isRowSelf || isUserOnlineNow(user, presenceNowMs);
                  const isDelegatedAdmin = !isRowSuperAdmin && user.role === 'Admin';
                  const isPendingAdmin = !isRowSuperAdmin && user.adminRequestStatus === 'pending';
                  const isUpdating = updatingRoleEmail === user.email;
                  const joinedLabel = user.createdAt ? user.createdAt.slice(0, 10) : '—';
                  const activeTimestamp = user.lastSeenAt || user.lastLoginAt || '';
                  const lastLoginLabel = activeTimestamp
                    ? activeTimestamp.replace('T', ' ').slice(0, 16)
                    : '—';
                  const sessionCount = Math.max(1, Number(user.loginCount || 1));

                  return (
                    <tr
                      key={user.id}
                      className={`hover:bg-slate-50/70 transition-colors ${
                        isPendingAdmin ? 'bg-amber-50/40' : ''
                      }`}
                    >
                      <td className="py-2.5 px-3 text-center font-black text-slate-500">
                        {idx + 1}
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-bold text-slate-900">{user.name}</span>
                          {isOnline ? (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold">
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                              Live Now
                            </span>
                          ) : (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded-full bg-slate-100 text-slate-500 border border-slate-200 text-[10px] font-semibold">
                              Offline
                            </span>
                          )}
                        </div>
                        <div className="font-mono text-[11px] text-slate-600">{user.email}</div>
                      </td>
                      <td className="py-2.5 px-3 text-slate-600">
                        <div className="flex items-center gap-1.5 font-semibold text-slate-700">
                          {user.platform === 'Mobile' ? (
                            <Smartphone className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                          ) : (
                            <Monitor className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                          )}
                          <span>{user.deviceInfo || user.platform || 'Web'}</span>
                        </div>
                        <div className="flex items-center gap-1 text-[10.5px] text-slate-500 font-mono mt-0.5 truncate max-w-[210px]" title={user.appHost || 'web-app'}>
                          <Globe className="w-3 h-3 text-slate-400 shrink-0" />
                          <span className="truncate">{user.appHost || 'web-app'}</span>
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-[11px] text-slate-600">
                        <div className="flex items-center gap-1 font-mono text-slate-800 font-semibold">
                          <Clock className="w-3 h-3 text-emerald-600 shrink-0" />
                          <span>{lastLoginLabel}</span>
                        </div>
                        <div className="flex items-center gap-1.5 text-[10.5px] text-slate-500 mt-0.5">
                          <Activity className="w-3 h-3 text-indigo-500 shrink-0" />
                          <span>{sessionCount} {sessionCount === 1 ? 'session' : 'sessions'}</span>
                          <span>&bull;</span>
                          <span>Joined {joinedLabel}</span>
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="flex flex-col items-start gap-1">
                          {isRowSuperAdmin ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300 text-[11px] font-bold">
                              <Shield className="w-3 h-3" />
                              Super Admin
                            </span>
                          ) : isDelegatedAdmin ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-100 text-sky-800 border border-sky-300 text-[11px] font-bold">
                              <UserCheck className="w-3 h-3" />
                              Admin
                            </span>
                          ) : (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200 text-[11px] font-bold">
                              {user.role}
                            </span>
                          )}
                          {isPendingAdmin && (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-300 text-[10px] font-bold">
                              Requested Admin (Pending)
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        {isRowSuperAdmin ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-400">
                            <Lock className="w-3 h-3" />
                            Primary Admin
                          </span>
                        ) : isSuperAdmin ? (
                          <div className="inline-flex items-center gap-1.5 justify-end flex-wrap">
                            {isPendingAdmin ? (
                              <>
                                <button
                                  type="button"
                                  disabled={isUpdating}
                                  onClick={() => handleApproveAdmin(user)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                                >
                                  <UserCheck className="w-3 h-3" />
                                  <span>{isUpdating ? '...' : 'Approve'}</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={isUpdating}
                                  onClick={() => handleDeclineAdmin(user)}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-[11px] font-bold cursor-pointer disabled:opacity-50"
                                >
                                  <UserX className="w-3 h-3" />
                                  <span>Decline</span>
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                disabled={isUpdating}
                                onClick={() => handleToggleUserAdmin(user)}
                                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-50 ${
                                  isDelegatedAdmin
                                    ? 'bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200'
                                    : 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-2xs'
                                }`}
                              >
                                {isDelegatedAdmin ? (
                                  <>
                                    <UserX className="w-3 h-3" />
                                    <span>{isUpdating ? 'Updating...' : 'Revoke Admin'}</span>
                                  </>
                                ) : (
                                  <>
                                    <UserCheck className="w-3 h-3" />
                                    <span>{isUpdating ? 'Granting...' : 'Grant Admin'}</span>
                                  </>
                                )}
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={isUpdating || isDeletingUser}
                              onClick={() => setConfirmDeleteUser(user)}
                              aria-label={`Delete user ${user.email}`}
                              title={`Remove ${user.email} from directory`}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-50"
                            >
                              <Trash2 className="w-3 h-3" />
                              <span>Delete</span>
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
      </div>

      {/* 8. Report Protection, Recovery Bin & Backup */}
      <ReportRecoverySection />

      {confirmDeleteUser && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Confirm Remove User"
        >
          <div className="bg-white rounded-2xl max-w-md w-full p-5 shadow-2xl border border-rose-200 space-y-4">
            <h4 className="text-sm font-black text-rose-700 flex items-center gap-1.5">
              <Trash2 className="w-4 h-4" />
              <span>Remove User from App Directory</span>
            </h4>
            <p className="text-xs text-slate-600 leading-relaxed">
              Are you sure you want to remove <strong>{confirmDeleteUser.name}</strong> (
              <span className="font-mono text-slate-800">{confirmDeleteUser.email}</span>)? Their account and access permissions will be removed immediately.
            </p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={isDeletingUser}
                onClick={() => setConfirmDeleteUser(null)}
                className="px-3.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isDeletingUser}
                onClick={handleConfirmDeleteUser}
                className="px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                {isDeletingUser ? 'Removing...' : 'Confirm Remove'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showWipeConfirm && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Confirm Database Reset"
        >
          <div className="bg-white rounded-2xl max-w-md w-full p-5 shadow-2xl border border-rose-200 space-y-4">
            <h4 className="text-sm font-black text-rose-700">Move All Reports to Recovery Bin &amp; Reset</h4>
            <p className="text-xs text-slate-600 leading-relaxed">
              All active inspection reports will be safely archived inside the <strong>Recovery Bin (Section 8)</strong> before resetting the workspace view to zero. You can restore them anytime.
            </p>
            <div className="space-y-1.5 bg-rose-50 border border-rose-200 rounded-xl p-3">
              <label className="block text-[11px] font-bold text-rose-900">
                Type{' '}
                <span className="font-mono px-1.5 py-0.5 rounded bg-white border border-rose-300">
                  {WIPE_CONFIRM_PHRASE}
                </span>{' '}
                to confirm:
              </label>
              <input
                type="text"
                value={wipeConfirmInput}
                onChange={(e) => setWipeConfirmInput(e.target.value)}
                placeholder={`Type ${WIPE_CONFIRM_PHRASE}`}
                autoFocus
                className="w-full px-3 py-2 rounded-lg border border-rose-300 bg-white text-xs font-mono font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-rose-500"
              />
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={isWiping}
                onClick={() => {
                  setShowWipeConfirm(false);
                  setWipeConfirmInput('');
                }}
                className="px-3.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!matchesConfirmPhrase(wipeConfirmInput, WIPE_CONFIRM_PHRASE) || isWiping}
                onClick={async () => {
                  setIsWiping(true);
                  try {
                    await clearAllData();
                    setShowWipeConfirm(false);
                    setWipeConfirmInput('');
                  } finally {
                    setIsWiping(false);
                  }
                }}
                className="px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:bg-slate-300 disabled:text-slate-500 disabled:cursor-not-allowed text-white text-xs font-bold cursor-pointer"
              >
                {isWiping ? 'Archiving...' : 'Archive & Reset to 0'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
