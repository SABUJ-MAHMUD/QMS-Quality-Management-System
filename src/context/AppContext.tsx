import React, { createContext, useContext, useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  InspectionReport,
  DeletedReportReason,
  DeletedReportRecord,
  InspectionDefect,
  DefectMasterItem,
  DefectGroup,
  CAPARecord,
  MonitoringRecord,
  UserRole,
  GlobalFilterState,
  AppSettings,
  AppUserRecord,
} from '../types';
import {
  buildDeletedReportRecord,
  canUserDeleteReports,
  mergeRestoredReports,
} from '../utils/reportRecovery';
import { INITIAL_DEFECT_GROUPS, INITIAL_DEFECT_MASTER } from '../data/defectMasterData';
import { calculateReportOql, calculateAggregatedOql, calculatePassRate, filterReports, getFinancialYear, normalizeFloorName, getReportSource, normalizeReportSourceSelection, buildResetFilterState, getReportOql } from '../utils/oqlCalculator';
import { findDuplicateReportIds } from '../utils/dashboardAnalytics';
import { firestoreService } from '../services/firestoreService';
import { ensureFirestoreOnline, testConnection } from '../lib/firebase';
import {
  DEFAULT_QUOTA_COOLDOWN_MS,
  isNavigatorOnline,
  isQuotaExceededError,
  isQuotaPaused,
} from '../utils/firebaseConnection';
import {
  decideReportSyncStrategy,
  getMaxUpdatedAt,
  getSafeDeltaWatermark,
  mergeIncrementalReports,
  removeDeletedReportIds,
} from '../utils/reportSync';
import {
  clearReportsCache,
  loadReportsFromCache,
  readSyncMeta,
  saveReportsToCache,
} from '../utils/localReportCache';
import {
  detectAppHost,
  detectDeviceInfo,
  detectUserPlatform,
  isLegacyUnclaimedDemoUser,
  isValidUserRole,
  normalizeEmail,
  resolveEffectiveAccountRole,
  shouldBlockDeletedLocalAccount,
  shouldNotifySuperAdminOnLogin,
  stripSensitiveUserFields,
  SUPER_ADMIN_EMAIL,
} from '../utils/authSecurity';
import {
  clearExplicitLogout,
  clearRememberedLogin,
  markExplicitLogout,
  STORAGE_USERS_KEY,
  tryAutoRestoreRememberedUser,
} from '../utils/rememberSession';

interface NotificationItem {
  id: string;
  type: 'info' | 'success' | 'warning' | 'error';
  message: string;
  timestamp: string;
}

interface AppContextType {
  // Navigation & Role
  activeTab: string;
  setActiveTab: (tab: string) => void;
  currentUserRole: UserRole;
  setCurrentUserRole: (role: UserRole) => void;
  currentUserEmail: string;
  setCurrentUserEmail: (email: string) => void;
  currentUserName: string;
  setCurrentUserName: (name: string) => void;
  isAuthenticated: boolean;
  setIsAuthenticated: (auth: boolean) => void;
  login: (targetTab?: string, userProfile?: { email: string; name?: string; role?: UserRole }) => void;
  logout: () => void;

  // Theme (Day / Night Mode)
  theme: 'light' | 'dark';
  toggleTheme: () => void;
  setTheme: (theme: 'light' | 'dark') => void;

  // Cloud Database
  isFirebaseConnected: boolean;
  isSyncingData: boolean;
  refreshCloudData: () => Promise<void>;

  // Settings
  settings: AppSettings;
  updateSettings: (newSettings: Partial<AppSettings>) => void;

  // Global Filters
  filters: GlobalFilterState;
  setFilters: React.Dispatch<React.SetStateAction<GlobalFilterState>>;
  resetFilters: () => void;

  // Inspection Reports
  reports: InspectionReport[];
  filteredReports: InspectionReport[];
  deletedReports: DeletedReportRecord[];
  isLoadingDeletedReports: boolean;
  refreshDeletedReports: () => Promise<void>;
  addInspectionReport: (report: Omit<InspectionReport, 'id' | 'createdAt' | 'updatedAt'>) => InspectionReport;
  updateInspectionReport: (id: string, updates: Partial<InspectionReport>) => void;
  deleteInspectionReport: (id: string, reason?: DeletedReportReason) => Promise<boolean>;
  deleteInspectionReportsBulk: (ids: string[], reason?: DeletedReportReason) => Promise<number>;
  removeDuplicateReports: () => Promise<number>;
  restoreDeletedReport: (id: string) => Promise<boolean>;
  restoreAllDeletedReports: () => Promise<number>;
  permanentlyDeleteArchivedReport: (id: string) => Promise<boolean>;
  importReportsBackup: (candidateReports: InspectionReport[]) => Promise<{ addedCount: number; skippedExistingCount: number }>;

  // Defect Master & Groups
  defectGroups: DefectGroup[];
  defectMaster: DefectMasterItem[];
  addDefectGroup: (group: Omit<DefectGroup, 'id'>) => void;
  updateDefectGroup: (id: string, updates: Partial<DefectGroup>) => void;
  deleteDefectGroup: (id: string) => boolean;
  addDefectMasterItem: (item: Omit<DefectMasterItem, 'id' | 'createdAt' | 'updatedAt'>) => void;
  updateDefectMasterItem: (id: string, updates: Partial<DefectMasterItem>) => void;
  deleteDefectMasterItem: (id: string) => void;

  // CAPA & Monitoring
  capas: CAPARecord[];
  addCapa: (capa: Omit<CAPARecord, 'id' | 'createdAt' | 'updatedAt'>) => CAPARecord;
  updateCapa: (id: string, updates: Partial<CAPARecord>) => void;
  deleteCapa: (id: string) => void;

  monitoringRecords: MonitoringRecord[];
  addMonitoringRecord: (record: Omit<MonitoringRecord, 'id' | 'createdAt'>) => void;
  deleteMonitoringRecord: (id: string) => void;

  // Demo & Data Clearing Management
  hasDemoData: boolean;
  clearDemoData: () => void;
  restoreDemoData: () => void;
  clearAllData: () => Promise<void>;

  // Metrics (Filtered)
  kpiMetrics: {
    totalReports: number;
    totalOrders: number;
    totalOrderQuantity: number;
    totalInspectedQuantity: number;
    totalDefects: number;
    criticalDefects: number;
    majorDefects: number;
    minorDefects: number;
    aggregatedOql: number;
    passRate: number;
    passedReportsCount: number;
    previousPeriodOql: number;
    oqlDifference: number;
    trendDirection: 'up' | 'down' | 'neutral';
  };

  // Notifications
  notifications: NotificationItem[];
  addNotification: (type: NotificationItem['type'], message: string) => void;
  clearNotifications: () => void;

  // Cross-tab RCA & CAPA defect link handoff
  pendingCapaDefect: {
    code: string;
    name: string;
    categoryCode: string;
    categoryName: string;
    defectGroupId: string;
    quantity?: number;
  } | null;
  setPendingCapaDefect: React.Dispatch<
    React.SetStateAction<{
      code: string;
      name: string;
      categoryCode: string;
      categoryName: string;
      defectGroupId: string;
      quantity?: number;
    } | null>
  >;

  // Permission helpers
  isSuperAdmin: boolean;
  canManageData: boolean;
  canDeleteReports: boolean;
  canUpload: boolean;
  canManageSettings: boolean;
  canSwitchRole: boolean;
  pendingAdminRequests: AppUserRecord[];
  pendingAdminRequestCount: number;
  appUsers: AppUserRecord[];
  isLoadingAppUsers: boolean;
  refreshAppUsers: () => Promise<void>;
  updateRegisteredAppUserRole: (
    targetEmail: string,
    nextRole: UserRole,
    nextStatus?: 'none' | 'pending' | 'approved' | 'rejected'
  ) => Promise<void>;
  removeAppUser: (targetEmail: string) => Promise<void>;
}

const CACHED_APP_USERS_KEY = 'NFL_QMS_CACHED_APP_USERS_V1';

// Clear legacy cached demo/test data and unclaimed demo user accounts on module startup
try {
  if (typeof window !== 'undefined') {
    localStorage.removeItem('gqa_qms_reports_clean_v3');
    localStorage.removeItem('gqa_qms_reports_clean_v2');
    localStorage.removeItem('gqa_qms_reports_clean_v1');
    localStorage.removeItem('gqa_qms_capa_clean_v3');
    localStorage.removeItem('gqa_qms_capa_fresh_zero_v6');
    localStorage.removeItem('gqa_qms_monitoring_clean_v3');
    localStorage.removeItem('gqa_qms_monitoring_fresh_zero_v6');
    localStorage.removeItem('gqa_qms_deleted_reports_bin_v1');
    localStorage.removeItem('gqa_qms_defect_groups_v3');
    localStorage.removeItem('gqa_qms_defect_master_v3');

    [STORAGE_USERS_KEY, CACHED_APP_USERS_KEY].forEach((key) => {
      try {
        const raw = localStorage.getItem(key);
        if (!raw) return;
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return;
        const cleaned = parsed.filter((u: any) => !isLegacyUnclaimedDemoUser(u));
        if (cleaned.length !== parsed.length) {
          localStorage.setItem(key, JSON.stringify(cleaned));
        }
      } catch {
        // ignore storage cleanup errors
      }
    });
  }
} catch {
  // ignore
}

const STORAGE_KEYS = {
  REPORTS: 'gqa_qms_reports_fresh_zero_v6',
  DELETED_REPORTS: 'gqa_qms_deleted_reports_bin_v2',
  DEFECT_GROUPS: 'gqa_qms_defect_groups_v4',
  DEFECT_MASTER: 'gqa_qms_defect_master_v4',
  CAPA: 'gqa_qms_capa_fresh_zero_v7',
  MONITORING: 'gqa_qms_monitoring_fresh_zero_v7',
  SETTINGS: 'gqa_qms_settings_v3',
  USER_ROLE: 'gqa_qms_role_v3',
  AUTH: 'gqa_qms_auth_v3',
  THEME: 'gqa_qms_theme_v1',
  SELECTED_FY: 'gqa_qms_selected_fy_v1',
  SELECTED_REPORT_SOURCE: 'gqa_qms_selected_report_source_v1',
};

const VALID_FY_OPTIONS = ['FY26/27', 'FY25/26'];

function loadSavedFinancialYears(): string[] {
  try {
    if (typeof window === 'undefined') return ['FY26/27'];
    const raw = localStorage.getItem(STORAGE_KEYS.SELECTED_FY);
    if (!raw) return ['FY26/27'];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      const valid = parsed.filter((fy): fy is string => typeof fy === 'string' && VALID_FY_OPTIONS.includes(fy));
      if (valid.length > 0) return valid;
    } else if (typeof parsed === 'string' && VALID_FY_OPTIONS.includes(parsed)) {
      return [parsed];
    }
  } catch {
    // ignore
  }
  return ['FY26/27'];
}

function loadSavedReportSource(): 'ALL' | 'BSQC' | 'AQC' {
  try {
    if (typeof window === 'undefined') return 'ALL';
    const raw = localStorage.getItem(STORAGE_KEYS.SELECTED_REPORT_SOURCE);
    return normalizeReportSourceSelection(raw);
  } catch {
    return 'ALL';
  }
}

const DEFAULT_SETTINGS: AppSettings = {
  targetOql: 4.5,
  financialYearStartMonth: 8, // August
  factoryName: 'Northern Fashions Ltd.',
  defaultBuyer: 'BESTSELLER',
  oqlDecimals: 2,
};

const DEFAULT_FILTERS: GlobalFilterState = {
  buyer: 'ALL',
  financialYear: ['FY26/27'],
  floors: [],
  reportSource: 'ALL',
  month: 'ALL',
  week: 'ALL',
  dateFrom: '',
  dateTo: '',
  orderNumber: '',
  styleNumber: '',
  defectGroup: 'ALL',
  defectSeverity: 'ALL',
  inspectionResult: 'ALL',
  searchQuery: '',
};

const scheduleStorageWrite = (key: string, value: unknown, delayMs: number = 0): (() => void) => {
  const write = () => {
    try {
      const serialized = typeof value === 'string' ? value : JSON.stringify(value);
      localStorage.setItem(key, serialized);
    } catch {
      // If localStorage hits browser ~5MB limit at 3,000+ reports, cache recent 1,500 reports locally
      // while Cloud Firestore continues holding 100% of all reports safely.
      if (key === STORAGE_KEYS.REPORTS && Array.isArray(value) && value.length > 1500) {
        try {
          localStorage.setItem(key, JSON.stringify(value.slice(0, 1500)));
        } catch {
          // ignore if storage is still constrained
        }
      }
    }
  };
  let timer: ReturnType<typeof setTimeout> | null = null;
  let idleId: number | null = null;
  const runIdle = () => {
    if (typeof window !== 'undefined' && typeof (window as any).requestIdleCallback === 'function') {
      idleId = (window as any).requestIdleCallback(write, { timeout: 800 });
    } else {
      timer = setTimeout(write, 0);
    }
  };
  if (delayMs > 0) {
    timer = setTimeout(runIdle, delayMs);
  } else {
    runIdle();
  }
  return () => {
    if (timer !== null) clearTimeout(timer);
    if (idleId !== null && typeof window !== 'undefined') {
      (window as any).cancelIdleCallback?.(idleId);
    }
  };
};

const safeStorageGet = (key: string): string | null => {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
};

const AppContext = createContext<AppContextType | undefined>(undefined);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [activeTab, setActiveTab] = useState<string>('dashboard');
  const [pendingCapaDefect, setPendingCapaDefect] = useState<{
    code: string;
    name: string;
    categoryCode: string;
    categoryName: string;
    defectGroupId: string;
    quantity?: number;
  } | null>(null);
  const SESSION_AUTH_KEY = 'gqa_oql_session_auth_v1';
  const SESSION_ROLE_KEY = 'gqa_oql_session_role_v1';
  const SESSION_ACCOUNT_ROLE_KEY = 'gqa_oql_session_account_role_v1';
  const SESSION_EMAIL_KEY = 'gqa_oql_session_email_v1';
  const SESSION_NAME_KEY = 'gqa_oql_session_name_v1';

  const safeSessionGet = (key: string): string | null => {
    try {
      if (typeof window === 'undefined' || !window.sessionStorage) return null;
      return window.sessionStorage.getItem(key);
    } catch {
      return null;
    }
  };

  const [initialRememberedSession] = useState<{
    email: string;
    name: string;
    role: UserRole;
  } | null>(() => {
    try {
      if (safeSessionGet(SESSION_AUTH_KEY) === 'true') return null;
      return tryAutoRestoreRememberedUser();
    } catch {
      return null;
    }
  });

  const [currentUserRole, setCurrentUserRole] = useState<UserRole>(() => {
    if (initialRememberedSession) return initialRememberedSession.role;
    if (safeSessionGet(SESSION_AUTH_KEY) !== 'true') return 'Viewer';
    const sess = safeSessionGet(SESSION_ROLE_KEY);
    return isValidUserRole(sess) ? sess : 'Viewer';
  });

  const [accountRole, setAccountRole] = useState<UserRole>(() => {
    if (initialRememberedSession) return initialRememberedSession.role;
    if (safeSessionGet(SESSION_AUTH_KEY) !== 'true') return 'Viewer';
    const sess = safeSessionGet(SESSION_ACCOUNT_ROLE_KEY);
    return isValidUserRole(sess) ? sess : 'Viewer';
  });

  const [currentUserEmail, setCurrentUserEmail] = useState<string>(() => {
    if (initialRememberedSession) return initialRememberedSession.email;
    return safeSessionGet(SESSION_EMAIL_KEY) || safeStorageGet('NFL_QMS_USER_EMAIL') || '';
  });

  const [currentUserName, setCurrentUserName] = useState<string>(() => {
    if (initialRememberedSession) return initialRememberedSession.name;
    return safeSessionGet(SESSION_NAME_KEY) || safeStorageGet('NFL_QMS_USER_NAME') || 'QMS User';
  });

  const [theme, setThemeState] = useState<'light' | 'dark'>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.THEME);
      if (saved === 'dark' || saved === 'light') return saved;
      return 'light';
    } catch {
      return 'light';
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.THEME, theme);
    } catch {
      // ignore
    }
    if (theme === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [theme]);

  const toggleTheme = () => {
    const nextTheme = theme === 'light' ? 'dark' : 'light';
    setThemeState(nextTheme);
    addNotification('info', `Switched to ${nextTheme === 'dark' ? 'Night (Dark)' : 'Day (Light)'} Mode.`);
  };

  const setTheme = (newTheme: 'light' | 'dark') => {
    setThemeState(newTheme);
  };

  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(() => {
    try {
      // Ensure legacy permanent auth token is cleared
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.removeItem(STORAGE_KEYS.AUTH);
      }
      if (safeSessionGet(SESSION_AUTH_KEY) === 'true') {
        return true;
      }
      return Boolean(initialRememberedSession);
    } catch {
      return false;
    }
  });

  useEffect(() => {
    if (!initialRememberedSession) return;
    try {
      if (typeof window !== 'undefined' && window.sessionStorage) {
        window.sessionStorage.setItem(SESSION_AUTH_KEY, 'true');
        window.sessionStorage.setItem(SESSION_ROLE_KEY, initialRememberedSession.role);
        window.sessionStorage.setItem(SESSION_ACCOUNT_ROLE_KEY, initialRememberedSession.role);
        window.sessionStorage.setItem(SESSION_EMAIL_KEY, initialRememberedSession.email);
        window.sessionStorage.setItem(SESSION_NAME_KEY, initialRememberedSession.name);
      }
      localStorage.setItem(STORAGE_KEYS.USER_ROLE, initialRememberedSession.role);
      localStorage.setItem('NFL_QMS_ACCOUNT_ROLE', initialRememberedSession.role);
      localStorage.setItem('NFL_QMS_USER_EMAIL', initialRememberedSession.email);
      localStorage.setItem('NFL_QMS_USER_NAME', initialRememberedSession.name);
    } catch {
      // ignore
    }
  }, [initialRememberedSession]);

  const login = (targetTab?: string, userProfile?: { email: string; name?: string; role?: UserRole }) => {
    clearExplicitLogout();
    setIsAuthenticated(true);
    try {
      if (typeof window !== 'undefined' && window.sessionStorage) {
        window.sessionStorage.setItem(SESSION_AUTH_KEY, 'true');
      }
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.removeItem(STORAGE_KEYS.AUTH);
      }
    } catch {
      // ignore
    }

    if (userProfile) {
      const isSuper = normalizeEmail(userProfile.email) === SUPER_ADMIN_EMAIL;
      const effectiveRole: UserRole = isSuper
        ? 'Admin'
        : isValidUserRole(userProfile.role)
        ? userProfile.role
        : 'Viewer';
      const effectiveName = userProfile.name || (isSuper ? 'Quality Lead Admin' : 'QMS User');

      setCurrentUserRole(effectiveRole);
      setAccountRole(effectiveRole);
      setCurrentUserEmail(userProfile.email);
      setCurrentUserName(effectiveName);

      try {
        if (typeof window !== 'undefined' && window.sessionStorage) {
          window.sessionStorage.setItem(SESSION_ROLE_KEY, effectiveRole);
          window.sessionStorage.setItem(SESSION_ACCOUNT_ROLE_KEY, effectiveRole);
          window.sessionStorage.setItem(SESSION_EMAIL_KEY, userProfile.email);
          window.sessionStorage.setItem(SESSION_NAME_KEY, effectiveName);
        }
        localStorage.setItem(STORAGE_KEYS.USER_ROLE, effectiveRole);
        localStorage.setItem('NFL_QMS_ACCOUNT_ROLE', effectiveRole);
        localStorage.setItem('NFL_QMS_USER_EMAIL', userProfile.email);
        localStorage.setItem('NFL_QMS_USER_NAME', effectiveName);
      } catch {
        // ignore
      }
    }

    const effectiveNextRole: UserRole = userProfile
      ? normalizeEmail(userProfile.email) === SUPER_ADMIN_EMAIL
        ? 'Admin'
        : isValidUserRole(userProfile.role)
        ? userProfile.role
        : 'Viewer'
      : currentUserRole;

    if (targetTab) {
      if (effectiveNextRole !== 'Admin' && (targetTab === 'upload' || targetTab === 'settings')) {
        setActiveTab('dashboard');
      } else {
        setActiveTab(targetTab);
      }
    }
    addNotification('success', `Signed in to OQL: Analysis Workspace as ${userProfile?.email || currentUserEmail}.`);
  };

  const logout = () => {
    const emailToSignOut = currentUserEmail;
    if (emailToSignOut) {
      void firestoreService.markUserSessionOffline(emailToSignOut);
    }
    markExplicitLogout();
    setIsAuthenticated(false);
    setCurrentUserRole('Viewer');
    setAccountRole('Viewer');
    try {
      if (typeof window !== 'undefined' && window.sessionStorage) {
        window.sessionStorage.removeItem(SESSION_AUTH_KEY);
        window.sessionStorage.removeItem(SESSION_ROLE_KEY);
        window.sessionStorage.removeItem(SESSION_ACCOUNT_ROLE_KEY);
        window.sessionStorage.removeItem(SESSION_EMAIL_KEY);
        window.sessionStorage.removeItem(SESSION_NAME_KEY);
        window.sessionStorage.removeItem('gqa_oql_presence_synced_v1');
      }
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.removeItem(STORAGE_KEYS.AUTH);
      }
    } catch {
      // ignore
    }
    addNotification('info', 'Logged out of session. Workspace locked.');
  };

  const [settings, setSettings] = useState<AppSettings>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.SETTINGS);
      return saved ? JSON.parse(saved) : DEFAULT_SETTINGS;
    } catch {
      return DEFAULT_SETTINGS;
    }
  });

  const [filters, setFilters] = useState<GlobalFilterState>(() => ({
    ...DEFAULT_FILTERS,
    financialYear: loadSavedFinancialYears(),
    reportSource: loadSavedReportSource(),
  }));

  // Core Data States - Hydrated from IndexedDB (unlimited capacity for 1,400–10,000+ reports) with localStorage fallback
  const [reports, setReports] = useState<InspectionReport[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.REPORTS);
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });
  const [isCacheHydrated, setIsCacheHydrated] = useState<boolean>(false);
  const reportsRef = useRef<InspectionReport[]>(reports);
  const lastSyncedAtRef = useRef<string | null>(readSyncMeta().lastSyncedAt);
  const serverCountRef = useRef<number | null>(readSyncMeta().serverCount);
  const quotaPausedUntilRef = useRef<number>(0);
  const quotaNoticeShownRef = useRef<boolean>(false);

  useEffect(() => {
    reportsRef.current = reports;
  }, [reports]);

  useEffect(() => {
    let cancelled = false;
    void loadReportsFromCache(STORAGE_KEYS.REPORTS)
      .then((cached) => {
        if (cancelled) return;
        if (cached.reports.length > 0 && (cached.reports.length >= reportsRef.current.length || !lastSyncedAtRef.current)) {
          reportsRef.current = cached.reports;
          setReports(cached.reports);
        }
        if (cached.lastSyncedAt) {
          lastSyncedAtRef.current = cached.lastSyncedAt;
        }
        if (cached.serverCount !== null) {
          serverCountRef.current = cached.serverCount;
        }
      })
      .finally(() => {
        if (!cancelled) setIsCacheHydrated(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const [defectGroups, setDefectGroups] = useState<DefectGroup[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.DEFECT_GROUPS);
      return saved ? JSON.parse(saved) : INITIAL_DEFECT_GROUPS;
    } catch {
      return INITIAL_DEFECT_GROUPS;
    }
  });

  const [defectMaster, setDefectMaster] = useState<DefectMasterItem[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.DEFECT_MASTER);
      return saved ? JSON.parse(saved) : INITIAL_DEFECT_MASTER;
    } catch {
      return INITIAL_DEFECT_MASTER;
    }
  });

  const [capas, setCapas] = useState<CAPARecord[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.CAPA);
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  const [monitoringRecords, setMonitoringRecords] = useState<MonitoringRecord[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.MONITORING);
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  const [isFirebaseConnected, setIsFirebaseConnected] = useState<boolean>(true);
  const [isSyncingData, setIsSyncingData] = useState<boolean>(false);

  const handleCloudSyncError = useCallback((err: unknown, fallbackLabel?: string) => {
    setIsFirebaseConnected(false);
    if (isQuotaExceededError(err)) {
      quotaPausedUntilRef.current = Date.now() + DEFAULT_QUOTA_COOLDOWN_MS;
      if (!quotaNoticeShownRef.current) {
        quotaNoticeShownRef.current = true;
        addNotification(
          'warning',
          'Daily cloud quota reached — showing locally cached data. Live sync resumes automatically after reset (midnight PT).'
        );
      }
      return;
    }
    if (fallbackLabel) {
      addNotification('warning', fallbackLabel);
    }
  }, []);

  // Quota-efficient Firestore synchronization:
  // 1) Verifies live server count via getCountFromServer (~1-2 read units for 1,400 docs)
  // 2) Uses incremental delta listener (updatedAt > safeWatermark) so returning users read 0-2 docs instead of 1,400!
  // 3) Automatically handles server wipes (count === 0) and deletes (tombstone delta / single reconcile)
  useEffect(() => {
    if (!isAuthenticated || !isCacheHydrated) return;
    let isMounted = true;
    let unsubReports: (() => void) | null = null;
    let unsubCapas: (() => void) | null = null;
    let unsubMonitoring: (() => void) | null = null;

    const handleOnline = () => {
      if (isQuotaPaused(quotaPausedUntilRef.current)) return;
      void ensureFirestoreOnline().then(async () => {
        const ok = await testConnection();
        if (isMounted) setIsFirebaseConnected(ok);
      });
    };
    const handleOffline = () => {
      if (isMounted) setIsFirebaseConnected(false);
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('online', handleOnline);
      window.addEventListener('offline', handleOffline);
    }

    const initCloudDatabase = async () => {
      if (!isNavigatorOnline()) {
        if (isMounted) setIsFirebaseConnected(false);
        return;
      }
      if (isQuotaPaused(quotaPausedUntilRef.current)) {
        if (isMounted) setIsFirebaseConnected(false);
        return;
      }

      let connectedNotified = false;
      let fallbackBannerShown = false;
      const notifyFallbackOnce = (err?: unknown) => {
        if (!isMounted) return;
        if (isQuotaExceededError(err)) {
          handleCloudSyncError(err);
          unsubReports?.();
          unsubCapas?.();
          unsubMonitoring?.();
          return;
        }
        setIsFirebaseConnected(false);
        if (!fallbackBannerShown) {
          fallbackBannerShown = true;
          addNotification('warning', 'Cloud sync temporarily paused — displaying locally cached data.');
        }
      };

      const attachDeltaListener = (watermarkIso: string) => {
        if (!isMounted || isQuotaPaused(quotaPausedUntilRef.current)) return;
        unsubReports?.();
        unsubReports = firestoreService.subscribeReportsSince(
          watermarkIso,
          (changedReports) => {
            if (!isMounted) return;
            setIsFirebaseConnected(true);
            quotaNoticeShownRef.current = false;
            if (changedReports.length > 0) {
              const merged = mergeIncrementalReports(reportsRef.current, changedReports);
              reportsRef.current = merged;
              setReports(merged);
              const maxUpdated = getMaxUpdatedAt(changedReports, lastSyncedAtRef.current || new Date().toISOString());
              lastSyncedAtRef.current = maxUpdated;
              serverCountRef.current = merged.length;
              void saveReportsToCache({
                reports: merged,
                lastSyncedAt: maxUpdated,
                serverCount: merged.length,
              });
            }
            if (!connectedNotified) {
              connectedNotified = true;
              addNotification('success', 'Connected to Firebase Cloud Firestore (Smart Delta Sync active).');
            }
          },
          (err) => notifyFallbackOnce(err)
        );
      };

      try {
        await ensureFirestoreOnline();
        const serverCount = await firestoreService.getReportsCountFromServer();
        if (!isMounted) return;

        const nowIso = new Date().toISOString();
        const strategy = decideReportSyncStrategy({
          serverCount,
          localCount: reportsRef.current.length,
          lastSyncedAt: lastSyncedAtRef.current,
        });

        if (strategy === 'empty_reset') {
          const hadLocal = reportsRef.current.length > 0;
          reportsRef.current = [];
          setReports([]);
          lastSyncedAtRef.current = nowIso;
          serverCountRef.current = 0;
          void clearReportsCache();
          try {
            localStorage.removeItem(STORAGE_KEYS.REPORTS);
          } catch {
            // ignore
          }
          setIsFirebaseConnected(true);
          if (hadLocal) {
            addNotification('info', 'Cloud database is empty (0 reports). Display synced to fresh state.');
          }
          attachDeltaListener(getSafeDeltaWatermark(nowIso));
        } else if (strategy === 'full_sync') {
          const remoteReports = await firestoreService.fetchReportsFromServer();
          if (!isMounted) return;
          reportsRef.current = remoteReports;
          setReports(remoteReports);
          const syncIso = getMaxUpdatedAt(remoteReports, nowIso);
          lastSyncedAtRef.current = syncIso;
          serverCountRef.current = remoteReports.length;
          void saveReportsToCache({
            reports: remoteReports,
            lastSyncedAt: syncIso,
            serverCount: remoteReports.length,
          });
          setIsFirebaseConnected(true);
          attachDeltaListener(getSafeDeltaWatermark(syncIso));
        } else if (strategy === 'reconcile_deletes') {
          const safeWatermark = getSafeDeltaWatermark(lastSyncedAtRef.current);
          const deletedIds = await firestoreService.fetchDeletedReportIdsSince(safeWatermark);
          if (!isMounted) return;
          let reconciled = removeDeletedReportIds(reportsRef.current, deletedIds);
          if (serverCount !== null && reconciled.length !== serverCount) {
            // Fallback for direct Firebase Console deletions outside Recovery Bin
            reconciled = await firestoreService.fetchReportsFromServer();
            if (!isMounted) return;
          }
          reportsRef.current = reconciled;
          setReports(reconciled);
          const syncIso = getMaxUpdatedAt(reconciled, nowIso);
          lastSyncedAtRef.current = syncIso;
          serverCountRef.current = serverCount ?? reconciled.length;
          void saveReportsToCache({
            reports: reconciled,
            lastSyncedAt: syncIso,
            serverCount: serverCount ?? reconciled.length,
          });
          setIsFirebaseConnected(true);
          attachDeltaListener(getSafeDeltaWatermark(syncIso));
        } else {
          // 'delta_only': cache matches server count — listen ONLY for new/updated docs!
          serverCountRef.current = serverCount ?? reportsRef.current.length;
          setIsFirebaseConnected(true);
          attachDeltaListener(getSafeDeltaWatermark(lastSyncedAtRef.current));
        }

        if (!isMounted || isQuotaPaused(quotaPausedUntilRef.current)) return;

        unsubCapas = firestoreService.subscribeCapas(
          (remoteCapas) => {
            if (!isMounted) return;
            setCapas(remoteCapas);
          },
          (err) => notifyFallbackOnce(err)
        );

        unsubMonitoring = firestoreService.subscribeMonitoring(
          (remoteMon) => {
            if (!isMounted) return;
            setMonitoringRecords(remoteMon);
          },
          (err) => notifyFallbackOnce(err)
        );
      } catch (err) {
        notifyFallbackOnce(err);
      }
    };

    void initCloudDatabase();

    return () => {
      isMounted = false;
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', handleOnline);
        window.removeEventListener('offline', handleOffline);
      }
      unsubReports?.();
      unsubCapas?.();
      unsubMonitoring?.();
    };
  }, [isAuthenticated, isCacheHydrated, handleCloudSyncError]);

  // Live role enforcement & session usage telemetry sync
  useEffect(() => {
    if (!isAuthenticated || !currentUserEmail) return;
    const cleanEmail = normalizeEmail(currentUserEmail);

    let presenceCancelled = false;

    // 1-time per tab session presence sync so auto-restored/existing users show in Usage Directory
    const runPresenceSync = async () => {
      if (!isNavigatorOnline() || isQuotaPaused(quotaPausedUntilRef.current)) return;
      try {
        const alreadySyncedEmail = window.sessionStorage?.getItem('gqa_oql_presence_synced_v1');
        if (alreadySyncedEmail === cleanEmail) return;

        let localRecord: any = null;
        try {
          const rawLocal = localStorage.getItem(STORAGE_USERS_KEY);
          if (rawLocal) {
            const parsed = JSON.parse(rawLocal);
            if (Array.isArray(parsed)) {
              localRecord = parsed.find((u: any) => normalizeEmail(u?.email) === cleanEmail) || null;
            }
          }
        } catch {
          // ignore
        }

        // Prevent auto-restored sessions of deleted users from resurrecting removed Firestore accounts
        if (cleanEmail !== SUPER_ADMIN_EMAIL && localRecord?.syncedToCloud === true) {
          const statusRes = await firestoreService.getAppUserStatusByEmail(cleanEmail);
          if (presenceCancelled) return;
          if (
            shouldBlockDeletedLocalAccount({
              email: cleanEmail,
              remoteStatus: statusRes.status,
              localUserSyncedToCloud: true,
            })
          ) {
            clearRememberedLogin();
            try {
              const rawLocal = localStorage.getItem(STORAGE_USERS_KEY);
              if (rawLocal) {
                const parsed = JSON.parse(rawLocal);
                if (Array.isArray(parsed)) {
                  localStorage.setItem(
                    STORAGE_USERS_KEY,
                    JSON.stringify(parsed.filter((u: any) => normalizeEmail(u?.email) !== cleanEmail))
                  );
                }
              }
            } catch {
              // ignore
            }
            logout();
            addNotification('warning', 'Your account access was removed by Super Admin.');
            return;
          }
        }

        if (presenceCancelled) return;
        window.sessionStorage?.setItem('gqa_oql_presence_synced_v1', cleanEmail);

        const effectiveRoleForAlert = resolveEffectiveAccountRole({
          email: cleanEmail,
          role: localRecord?.role || accountRole,
          grantedBy: localRecord?.grantedBy,
        });
        const triggerAlert = shouldNotifySuperAdminOnLogin({
          email: cleanEmail,
          role: effectiveRoleForAlert,
          requestedRole: localRecord?.requestedRole,
          adminRequestStatus: localRecord?.adminRequestStatus,
        });

        const synced = await firestoreService.syncAppUserRecord({
          name: localRecord?.name || currentUserName || 'QMS User',
          email: cleanEmail,
          passwordHash: localRecord?.passwordHash,
          requiresPasswordSetup: Boolean(localRecord?.requiresPasswordSetup),
          passwordSetExplicitly: localRecord?.passwordHash ? true : Boolean(localRecord?.passwordSetExplicitly),
          platform: detectUserPlatform(),
          deviceInfo: detectDeviceInfo(),
          appHost: detectAppHost(),
          createdAt: localRecord?.createdAt,
          initialRole: effectiveRoleForAlert,
          requestedRole: localRecord?.requestedRole || effectiveRoleForAlert,
          adminRequestStatus: localRecord?.adminRequestStatus,
          incrementLogin: true,
          triggerAdminAlert: triggerAlert,
        });
        if (synced && !presenceCancelled) {
          try {
            const rawLocal = localStorage.getItem(STORAGE_USERS_KEY);
            if (rawLocal) {
              const parsed = JSON.parse(rawLocal);
              if (Array.isArray(parsed)) {
                localStorage.setItem(
                  STORAGE_USERS_KEY,
                  JSON.stringify(
                    parsed.map((u: any) =>
                      normalizeEmail(u?.email) === cleanEmail ? { ...u, syncedToCloud: true } : u
                    )
                  )
                );
              }
            }
          } catch {
            // ignore
          }
        }
      } catch {
        // ignore sessionStorage / network constraints
      }
    };

    void runPresenceSync();

    let hadRemoteDoc = false;
    const unsubscribe = firestoreService.subscribeAppUserByEmail(cleanEmail, (remoteUser) => {
      if (!remoteUser) {
        if (hadRemoteDoc && cleanEmail !== SUPER_ADMIN_EMAIL) {
          clearRememberedLogin();
          try {
            const rawLocal = localStorage.getItem(STORAGE_USERS_KEY);
            if (rawLocal) {
              const parsed = JSON.parse(rawLocal);
              if (Array.isArray(parsed)) {
                localStorage.setItem(
                  STORAGE_USERS_KEY,
                  JSON.stringify(parsed.filter((u: any) => normalizeEmail(u?.email) !== cleanEmail))
                );
              }
            }
          } catch {
            // ignore
          }
          logout();
          addNotification('warning', 'Your account access was removed by Super Admin.');
        }
        return;
      }
      hadRemoteDoc = true;
      const resolved = resolveEffectiveAccountRole(remoteUser);
      setAccountRole((prevAccountRole) => {
        if (prevAccountRole !== resolved) {
          setCurrentUserRole(resolved);
          try {
            window.sessionStorage?.setItem(SESSION_ROLE_KEY, resolved);
            window.sessionStorage?.setItem(SESSION_ACCOUNT_ROLE_KEY, resolved);
            localStorage.setItem(STORAGE_KEYS.USER_ROLE, resolved);
            localStorage.setItem('NFL_QMS_ACCOUNT_ROLE', resolved);
            const rawLocal = localStorage.getItem(STORAGE_USERS_KEY);
            if (rawLocal) {
              const parsed = JSON.parse(rawLocal);
              if (Array.isArray(parsed)) {
                const updatedLocal = parsed.map((u: any) =>
                  normalizeEmail(u?.email) === cleanEmail
                    ? {
                        ...u,
                        role: resolved,
                        grantedBy: remoteUser.grantedBy,
                        adminRequestStatus: remoteUser.adminRequestStatus,
                      }
                    : u
                );
                localStorage.setItem(STORAGE_USERS_KEY, JSON.stringify(updatedLocal));
              }
            }
          } catch {
            // ignore
          }
          addNotification(
            resolved === 'Admin' ? 'success' : 'info',
            resolved === 'Admin'
              ? 'Super Admin approved your Admin & PDF Upload access.'
              : `Your account access level is ${resolved}.`
          );
        }
        return resolved;
      });
    });

    // Gentle 15-minute heartbeat while tab is visible to keep presence accurate with ~73% fewer writes
    let lastHeartbeatAt = Date.now();
    const maybeSendHeartbeat = () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      if (!isNavigatorOnline() || isQuotaPaused(quotaPausedUntilRef.current)) return;
      const now = Date.now();
      if (now - lastHeartbeatAt < 15 * 60 * 1000) return;
      lastHeartbeatAt = now;
      void firestoreService.syncSessionHeartbeat(cleanEmail);
    };

    const heartbeatTimer = window.setInterval(maybeSendHeartbeat, 60 * 1000);
    const handleVisibility = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        maybeSendHeartbeat();
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibility);
    }

    return () => {
      presenceCancelled = true;
      unsubscribe();
      window.clearInterval(heartbeatTimer);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibility);
      }
    };
  }, [isAuthenticated, currentUserEmail]);

  const [pendingAdminRequests, setPendingAdminRequests] = useState<AppUserRecord[]>([]);
  const [appUsers, setAppUsers] = useState<AppUserRecord[]>([]);
  const [isLoadingAppUsers, setIsLoadingAppUsers] = useState<boolean>(false);

  // Single shared directory listener for Admin/Super Admin + Super Admin notification triggers
  useEffect(() => {
    const isSuper = normalizeEmail(currentUserEmail) === SUPER_ADMIN_EMAIL;
    const isAdminSession = isSuper || accountRole === 'Admin' || currentUserRole === 'Admin';
    if (!isAuthenticated || !isAdminSession) {
      setPendingAdminRequests([]);
      setAppUsers([]);
      setIsLoadingAppUsers(false);
      return;
    }

    // Seed immediately from sanitized local cache + active user so UI never flashes stale demo accounts or 0
    const buildLocalSeed = (): AppUserRecord[] => {
      const byEmail = new Map<string, AppUserRecord>();
      const nowIso = new Date().toISOString();
      const ingest = (raw: Partial<AppUserRecord>) => {
        const email = normalizeEmail(raw?.email || '');
        if (!email || isLegacyUnclaimedDemoUser({ id: raw?.id, email, passwordSetExplicitly: raw?.passwordSetExplicitly })) {
          return;
        }
        const createdAt = raw.createdAt || nowIso.slice(0, 10);
        byEmail.set(email, {
          id: raw.id || email,
          name: raw.name || 'QMS User',
          email,
          role: resolveEffectiveAccountRole({ email, role: raw.role, grantedBy: raw.grantedBy }),
          requestedRole: raw.requestedRole,
          adminRequestStatus: raw.adminRequestStatus || 'none',
          requiresPasswordSetup: Boolean(raw.requiresPasswordSetup),
          passwordSetExplicitly: Boolean(raw.passwordSetExplicitly),
          grantedBy: raw.grantedBy,
          platform: raw.platform || 'Desktop',
          deviceInfo: raw.deviceInfo || raw.platform || 'Web',
          appHost: raw.appHost || detectAppHost(),
          loginCount: Math.max(1, Number(raw.loginCount || 1)),
          lastLoginAt: raw.lastLoginAt || createdAt,
          lastSeenAt: raw.lastSeenAt,
          sessionActive: raw.sessionActive === false ? false : true,
          createdAt,
        });
      };

      try {
        const rawCached = localStorage.getItem(CACHED_APP_USERS_KEY);
        if (rawCached) {
          const parsed = JSON.parse(rawCached);
          if (Array.isArray(parsed)) parsed.forEach(ingest);
        }
        const rawReg = localStorage.getItem(STORAGE_USERS_KEY);
        if (rawReg) {
          const parsed = JSON.parse(rawReg);
          if (Array.isArray(parsed)) {
            parsed.forEach((u) => {
              const email = normalizeEmail(u?.email || '');
              if (email && !byEmail.has(email)) ingest(u);
            });
          }
        }
      } catch {
        // ignore cache parse errors
      }

      const activeClean = normalizeEmail(currentUserEmail);
      if (activeClean) {
        const existing = byEmail.get(activeClean);
        byEmail.set(activeClean, {
          id: existing?.id || activeClean,
          name: existing?.name || currentUserName || 'QMS User',
          email: activeClean,
          role: activeClean === SUPER_ADMIN_EMAIL ? 'Admin' : existing?.role || currentUserRole,
          requestedRole: existing?.requestedRole,
          adminRequestStatus: existing?.adminRequestStatus || 'none',
          requiresPasswordSetup: Boolean(existing?.requiresPasswordSetup),
          passwordSetExplicitly: Boolean(existing?.passwordSetExplicitly),
          grantedBy: existing?.grantedBy,
          platform: detectUserPlatform(),
          deviceInfo: detectDeviceInfo(),
          appHost: detectAppHost(),
          loginCount: Math.max(1, Number(existing?.loginCount || 1)),
          lastLoginAt: existing?.lastLoginAt || nowIso,
          lastSeenAt: nowIso,
          sessionActive: true,
          createdAt: existing?.createdAt || nowIso.slice(0, 10),
        });
      }

      return Array.from(byEmail.values()).sort((a, b) =>
        (a.createdAt || '').localeCompare(b.createdAt || '')
      );
    };

    setAppUsers((prev) => (prev.length > 0 ? prev.filter((u) => !isLegacyUnclaimedDemoUser(u)) : buildLocalSeed()));
    setIsLoadingAppUsers(true);

    // One-time cleanup of legacy orphaned demo account from Firestore when Super Admin opens app
    if (isSuper && !isQuotaPaused(quotaPausedUntilRef.current)) {
      try {
        if (!localStorage.getItem('NFL_LEGACY_DEMO_PURGED_V1')) {
          localStorage.setItem('NFL_LEGACY_DEMO_PURGED_V1', '1');
          void firestoreService.getAppUserByEmail('salah.uddin@nflbd.com').then((legacyDoc) => {
            if (legacyDoc && isLegacyUnclaimedDemoUser(legacyDoc)) {
              void firestoreService.deleteAppUser('salah.uddin@nflbd.com', currentUserEmail).catch(() => {});
            }
          });
        }
      } catch {
        // ignore
      }
    }

    const SEEN_ALERTS_KEY = 'NFL_SUPER_ADMIN_SEEN_ALERTS_V1';
    let seenMap: Record<string, string> = {};
    try {
      const rawSeen = localStorage.getItem(SEEN_ALERTS_KEY);
      if (rawSeen) seenMap = JSON.parse(rawSeen) || {};
    } catch {
      seenMap = {};
    }

    const unsubscribe = firestoreService.subscribeAppUsers(
      (users) => {
        const cleanUsers = users
          .filter((u) => !isLegacyUnclaimedDemoUser(u))
          .map((u) => stripSensitiveUserFields(u));
        setAppUsers(cleanUsers);
        setIsLoadingAppUsers(false);
        try {
          localStorage.setItem(CACHED_APP_USERS_KEY, JSON.stringify(cleanUsers));
        } catch {
          // ignore cache write issues
        }

        if (!isSuper) {
          setPendingAdminRequests([]);
          return;
        }

        const pendingList = cleanUsers.filter(
          (u) =>
            normalizeEmail(u.email) !== SUPER_ADMIN_EMAIL &&
            u.adminRequestStatus === 'pending'
        );
        setPendingAdminRequests(pendingList);

        let seenChanged = false;
        cleanUsers.forEach((u) => {
          const email = normalizeEmail(u.email);
          if (!email || email === SUPER_ADMIN_EMAIL) return;
          const isAdminRelevant =
            u.adminRequestStatus === 'pending' ||
            (u.role === 'Admin' && Boolean(u.lastAdminAlertAt));
          if (!isAdminRelevant) return;

          const alertStamp = u.lastAdminAlertAt || u.lastLoginAt || u.createdAt;
          if (!alertStamp) return;
          if (seenMap[email] === alertStamp) return;

          seenMap[email] = alertStamp;
          seenChanged = true;

          if (u.adminRequestStatus === 'pending') {
            addNotification(
              'warning',
              `Admin Request: ${u.name} (${u.email}) requested Admin access (${u.deviceInfo || u.platform || 'Web'}). Open Settings → Section 7 to Approve.`
            );
          } else {
            addNotification(
              'info',
              `Admin Sign-In: ${u.name} (${u.email}) logged in as Admin (${u.deviceInfo || u.platform || 'Web'}).`
            );
          }
        });

        if (seenChanged) {
          try {
            localStorage.setItem(SEEN_ALERTS_KEY, JSON.stringify(seenMap));
          } catch {
            // ignore
          }
        }
      },
      () => {
        setIsLoadingAppUsers(false);
      }
    );

    return () => unsubscribe();
  }, [isAuthenticated, currentUserEmail, accountRole, currentUserRole]);

  const refreshAppUsers = useCallback(async () => {
    setIsLoadingAppUsers(true);
    try {
      const list = await firestoreService.fetchAppUsersFromServer();
      const cleanList = list
        .filter((u) => !isLegacyUnclaimedDemoUser(u))
        .map((u) => stripSensitiveUserFields(u));
      setAppUsers(cleanList);
      try {
        localStorage.setItem(CACHED_APP_USERS_KEY, JSON.stringify(cleanList));
      } catch {
        // ignore
      }
      addNotification('info', `Refreshed user directory (${cleanList.length} registered accounts).`);
    } catch {
      addNotification('warning', 'Showing cached user directory while cloud sync recovers.');
    } finally {
      setIsLoadingAppUsers(false);
    }
  }, []);

  const updateRegisteredAppUserRole = useCallback(
    async (
      targetEmail: string,
      nextRole: UserRole,
      nextStatus?: 'none' | 'pending' | 'approved' | 'rejected'
    ) => {
      const cleanTarget = normalizeEmail(targetEmail);
      await firestoreService.updateAppUserRole(cleanTarget, nextRole, currentUserEmail, nextStatus);
      setAppUsers((prev) => {
        const updated = prev.map((u) =>
          normalizeEmail(u.email) === cleanTarget
            ? {
                ...u,
                role: nextRole,
                grantedBy: nextRole === 'Admin' ? SUPER_ADMIN_EMAIL : '',
                adminRequestStatus:
                  nextStatus || (nextRole === 'Admin' ? 'approved' : 'none'),
              }
            : u
        );
        try {
          localStorage.setItem(CACHED_APP_USERS_KEY, JSON.stringify(updated));
        } catch {
          // ignore
        }
        return updated;
      });
    },
    [currentUserEmail]
  );

  const removeAppUser = useCallback(
    async (targetEmail: string) => {
      const cleanTarget = normalizeEmail(targetEmail);
      await firestoreService.deleteAppUser(cleanTarget, currentUserEmail);

      setAppUsers((prev) => {
        const next = prev.filter((u) => normalizeEmail(u.email) !== cleanTarget);
        try {
          localStorage.setItem(CACHED_APP_USERS_KEY, JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });
      setPendingAdminRequests((prev) =>
        prev.filter((u) => normalizeEmail(u.email) !== cleanTarget)
      );

      try {
        const rawReg = localStorage.getItem(STORAGE_USERS_KEY);
        if (rawReg) {
          const parsed = JSON.parse(rawReg);
          if (Array.isArray(parsed)) {
            const nextReg = parsed.filter((u: any) => normalizeEmail(u?.email) !== cleanTarget);
            localStorage.setItem(STORAGE_USERS_KEY, JSON.stringify(nextReg));
          }
        }
      } catch {
        // ignore
      }
    },
    [currentUserEmail]
  );

  const refreshCloudData = useCallback(async () => {
    if (isSyncingData) return;
    setIsSyncingData(true);

    // Immediately check for any newer deployed app version without waiting on Firestore queries
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('qms:check-app-update'));
    }
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      navigator.serviceWorker
        .getRegistrations()
        .then((regs) => Promise.all(regs.map((r) => r.update().catch(() => {}))))
        .catch(() => {});
    }

    if (!isNavigatorOnline()) {
      setIsFirebaseConnected(false);
      addNotification('warning', 'Device appears offline. Showing last synced local reports.');
      setIsSyncingData(false);
      return;
    }

    if (isQuotaPaused(quotaPausedUntilRef.current)) {
      setIsFirebaseConnected(false);
      addNotification(
        'warning',
        'Daily cloud quota reached — showing locally cached data. Retry after midnight PT reset.'
      );
      setIsSyncingData(false);
      return;
    }

    try {
      await ensureFirestoreOnline();
      const nowIso = new Date().toISOString();
      const serverCount = await firestoreService.getReportsCountFromServer();
      const strategy = decideReportSyncStrategy({
        serverCount,
        localCount: reportsRef.current.length,
        lastSyncedAt: lastSyncedAtRef.current,
      });

      let nextReports = reportsRef.current;
      let deltaInfo = '0 changes';

      if (strategy === 'empty_reset') {
        nextReports = [];
        lastSyncedAtRef.current = nowIso;
        serverCountRef.current = 0;
        await clearReportsCache();
        try {
          localStorage.removeItem(STORAGE_KEYS.REPORTS);
        } catch {
          // ignore
        }
        deltaInfo = 'database empty';
      } else if (strategy === 'full_sync') {
        nextReports = await firestoreService.fetchReportsFromServer();
        lastSyncedAtRef.current = getMaxUpdatedAt(nextReports, nowIso);
        serverCountRef.current = nextReports.length;
        await saveReportsToCache({
          reports: nextReports,
          lastSyncedAt: lastSyncedAtRef.current,
          serverCount: nextReports.length,
        });
        deltaInfo = `${nextReports.length} synced`;
      } else if (strategy === 'reconcile_deletes') {
        const safeWatermark = getSafeDeltaWatermark(lastSyncedAtRef.current);
        const deletedIds = await firestoreService.fetchDeletedReportIdsSince(safeWatermark);
        nextReports = removeDeletedReportIds(reportsRef.current, deletedIds);
        if (serverCount !== null && nextReports.length !== serverCount) {
          nextReports = await firestoreService.fetchReportsFromServer();
        }
        lastSyncedAtRef.current = getMaxUpdatedAt(nextReports, nowIso);
        serverCountRef.current = serverCount ?? nextReports.length;
        await saveReportsToCache({
          reports: nextReports,
          lastSyncedAt: lastSyncedAtRef.current,
          serverCount: serverCountRef.current,
        });
        deltaInfo = 'reconciled';
      } else {
        const safeWatermark = getSafeDeltaWatermark(lastSyncedAtRef.current);
        const changed = await firestoreService.fetchReportsSince(safeWatermark);
        if (changed.length > 0) {
          nextReports = mergeIncrementalReports(reportsRef.current, changed);
          lastSyncedAtRef.current = getMaxUpdatedAt(changed, lastSyncedAtRef.current || nowIso);
          serverCountRef.current = serverCount ?? nextReports.length;
          await saveReportsToCache({
            reports: nextReports,
            lastSyncedAt: lastSyncedAtRef.current,
            serverCount: serverCountRef.current,
          });
          deltaInfo = `+${changed.length} updated`;
        }
      }

      const [remoteCapas, remoteMon] = await Promise.all([
        firestoreService.fetchCapasFromServer(),
        firestoreService.fetchMonitoringFromServer(),
      ]);

      reportsRef.current = nextReports;
      setReports(nextReports);
      setCapas(remoteCapas);
      setMonitoringRecords(remoteMon);
      setIsFirebaseConnected(true);
      quotaNoticeShownRef.current = false;

      addNotification(
        'success',
        `Synced latest cloud updates (${nextReports.length} reports • ${deltaInfo}).`
      );
    } catch (err) {
      console.warn('Manual cloud reload note:', err);
      handleCloudSyncError(err, 'Unable to reach cloud server right now. Showing last synced reports.');
    } finally {
      setIsSyncingData(false);
    }
  }, [isSyncingData, handleCloudSyncError]);

  const [notifications, setNotifications] = useState<NotificationItem[]>([
    {
      id: 'notif-fresh',
      type: 'info',
      message: 'OQL: Analysis ready.',
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    },
  ]);

  // Listen for live App Update alerts and push them to every user's notification bell
  useEffect(() => {
    const pushUpdateAlert = (version?: string) => {
      const buildTag = version ? ` (#${String(version).slice(-6)})` : '';
      addNotification(
        'info',
        `New OQL: Analysis App update available${buildTag}. Click "Update Now" in the popup to load the latest version.`
      );
    };

    if (typeof window !== 'undefined' && window.__QMS_PENDING_UPDATE_VERSION__) {
      pushUpdateAlert(window.__QMS_PENDING_UPDATE_VERSION__);
    }

    const onAppUpdate = (e: Event) => {
      const detail = (e as CustomEvent<{ version?: string }>).detail;
      pushUpdateAlert(detail?.version);
    };
    window.addEventListener('qms:app-update-available', onAppUpdate);
    return () => window.removeEventListener('qms:app-update-available', onAppUpdate);
  }, []);

  // Sync reports to IndexedDB (no 5MB cap) + lightweight localStorage fallback; debounce other collections
  useEffect(() => {
    if (!isCacheHydrated) return;
    const timer = window.setTimeout(() => {
      void saveReportsToCache({
        reports,
        lastSyncedAt: lastSyncedAtRef.current,
        serverCount: serverCountRef.current,
      });
    }, 1200);
    const cancelLocal =
      reports.length <= 1500
        ? scheduleStorageWrite(STORAGE_KEYS.REPORTS, reports, 1400)
        : undefined;
    return () => {
      window.clearTimeout(timer);
      cancelLocal?.();
    };
  }, [reports, isCacheHydrated]);
  useEffect(() => scheduleStorageWrite(STORAGE_KEYS.DEFECT_GROUPS, defectGroups, 500), [defectGroups]);
  useEffect(() => scheduleStorageWrite(STORAGE_KEYS.DEFECT_MASTER, defectMaster, 500), [defectMaster]);
  useEffect(() => scheduleStorageWrite(STORAGE_KEYS.CAPA, capas, 1000), [capas]);
  useEffect(() => scheduleStorageWrite(STORAGE_KEYS.MONITORING, monitoringRecords, 1000), [monitoringRecords]);
  useEffect(() => scheduleStorageWrite(STORAGE_KEYS.SETTINGS, settings), [settings]);
  useEffect(() => scheduleStorageWrite(STORAGE_KEYS.USER_ROLE, currentUserRole), [currentUserRole]);
  useEffect(() => {
    const fyArr = Array.isArray(filters.financialYear)
      ? filters.financialYear.filter((fy) => VALID_FY_OPTIONS.includes(fy))
      : VALID_FY_OPTIONS.includes(filters.financialYear)
      ? [filters.financialYear]
      : ['FY26/27'];
    return scheduleStorageWrite(STORAGE_KEYS.SELECTED_FY, fyArr.length > 0 ? fyArr : ['FY26/27']);
  }, [filters.financialYear]);
  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_KEYS.SELECTED_REPORT_SOURCE,
        normalizeReportSourceSelection(filters.reportSource)
      );
    } catch {
      // ignore
    }
  }, [filters.reportSource]);

  // Notification helper
  const addNotification = (type: NotificationItem['type'], message: string) => {
    const item: NotificationItem = {
      id: `notif-${Date.now()}-${Math.random()}`,
      type,
      message,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };
    setNotifications((prev) => [item, ...prev.slice(0, 9)]);
  };

  const clearNotifications = () => {
    setNotifications([]);
  };

  // Role-Based Access Control (RBAC):
  // Only Super Admin (quality.engineer.bd@gmail.com) and explicitly Admin-granted emails can upload & manage settings.
  // Only Super Admin (quality.engineer.bd@gmail.com) can delete reports, wipe workspace, or purge the Recovery Bin.
  // All shared-link visitors remain strictly Viewer (Read-Only).
  const isSuperAdmin = normalizeEmail(currentUserEmail) === SUPER_ADMIN_EMAIL;
  const canManageData = currentUserRole === 'Admin';
  const canDeleteReports = canUserDeleteReports(currentUserEmail, currentUserRole);
  const canUpload = currentUserRole === 'Admin';
  const canManageSettings = currentUserRole === 'Admin';
  const canSwitchRole = isSuperAdmin;

  // Report Recovery Bin (Soft-deleted reports archive — synced only for Admin/Settings users to save quota)
  const [deletedReports, setDeletedReports] = useState<DeletedReportRecord[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.DELETED_REPORTS);
      if (saved) {
        const parsed = JSON.parse(saved);
        return Array.isArray(parsed) ? parsed : [];
      }
    } catch {
      // ignore
    }
    return [];
  });
  const [isLoadingDeletedReports, setIsLoadingDeletedReports] = useState<boolean>(false);

  // Subscribe lazily to Recovery Bin ONLY when Settings tab is open (saves up to 500 reads per Admin login)
  useEffect(() => {
    if (!canManageSettings || !isAuthenticated || activeTab !== 'settings') return;
    if (isQuotaPaused(quotaPausedUntilRef.current)) return;
    setIsLoadingDeletedReports(true);
    const unsub = firestoreService.subscribeDeletedReports(
      (list) => {
        setDeletedReports(list);
        setIsLoadingDeletedReports(false);
        try {
          localStorage.setItem(STORAGE_KEYS.DELETED_REPORTS, JSON.stringify(list));
        } catch {
          // ignore storage quota errors on very large bins
        }
      },
      (err) => {
        setIsLoadingDeletedReports(false);
        if (isQuotaExceededError(err)) {
          handleCloudSyncError(err);
        }
      }
    );
    return () => unsub();
  }, [canManageSettings, isAuthenticated, activeTab, handleCloudSyncError]);

  const refreshDeletedReports = useCallback(async () => {
    if (!canManageSettings || isQuotaPaused(quotaPausedUntilRef.current)) return;
    setIsLoadingDeletedReports(true);
    try {
      const list = await firestoreService.fetchDeletedReportsFromServer();
      setDeletedReports(list);
      try {
        localStorage.setItem(STORAGE_KEYS.DELETED_REPORTS, JSON.stringify(list));
      } catch {
        // ignore
      }
    } catch (err) {
      if (isQuotaExceededError(err)) {
        handleCloudSyncError(err);
      }
    } finally {
      setIsLoadingDeletedReports(false);
    }
  }, [canManageSettings, handleCloudSyncError]);

  const guardedSetActiveTab = useCallback(
    (tab: string) => {
      if (tab === 'upload' && !canUpload) {
        setActiveTab('dashboard');
        return;
      }
      if (tab === 'settings' && !canManageSettings) {
        setActiveTab('dashboard');
        return;
      }
      setActiveTab(tab);
    },
    [canUpload, canManageSettings]
  );

  // Redirect non-Admin / Viewer away from restricted routes automatically
  useEffect(() => {
    if ((activeTab === 'upload' && !canUpload) || (activeTab === 'settings' && !canManageSettings)) {
      setActiveTab('dashboard');
    }
  }, [canUpload, canManageSettings, activeTab]);

  // Demo data management
  const hasDemoData = useMemo(() => {
    return reports.some((r) => r.isDemo);
  }, [reports]);

  const clearDemoData = () => {
    const remainingReports = reports.filter((r) => !r.isDemo);
    const remainingCapas = capas.filter((c) => !c.isDemo);
    const remainingMon = monitoringRecords.filter((m) => !m.isDemo);
    setReports(remainingReports);
    setCapas(remainingCapas);
    setMonitoringRecords(remainingMon);
    addNotification('info', 'Demonstration data cleared. Only actual user inspection records remain.');
  };

  const restoreDemoData = async () => {
    // Lazy-load demo dataset only if explicitly requested
    const { INITIAL_DEMO_REPORTS, INITIAL_DEMO_CAPA, INITIAL_DEMO_MONITORING } = await import('../data/demoData');
    const userReports = reports.filter((r) => !r.isDemo);
    const userCapas = capas.filter((c) => !c.isDemo);
    const userMon = monitoringRecords.filter((m) => !m.isDemo);

    setReports([...INITIAL_DEMO_REPORTS, ...userReports]);
    setCapas([...INITIAL_DEMO_CAPA, ...userCapas]);
    setMonitoringRecords([...INITIAL_DEMO_MONITORING, ...userMon]);
    addNotification('success', 'Demonstration data restored for testing & evaluation.');
  };

  const clearAllData = async () => {
    if (!canDeleteReports) {
      addNotification('error', `Permission denied: Only Super Admin (${SUPER_ADMIN_EMAIL}) can reset workspace data.`);
      return;
    }
    const actor = { email: currentUserEmail, name: currentUserName };
    // Archive ALL reports atomically into Recovery Bin BEFORE clearing active reports
    try {
      const remoteR = await firestoreService.fetchReports();
      const sourceMap = new Map<string, InspectionReport>();
      for (const r of reports) sourceMap.set(r.id, r);
      for (const r of remoteR) sourceMap.set(r.id, r);
      const allToArchive = Array.from(sourceMap.values());

      if (allToArchive.length > 0) {
        const archived = await firestoreService.archiveAndDeleteReportsBatch(allToArchive, actor, 'workspace_wipe');
        setDeletedReports((prev) => {
          const seen = new Set(archived.map((a) => a.id));
          return [...archived, ...prev.filter((p) => !seen.has(p.id))];
        });
      }

      const remoteC = await firestoreService.fetchCapas();
      for (const c of remoteC) {
        await firestoreService.deleteCapa(c.id);
      }
      const remoteM = await firestoreService.fetchMonitoring();
      for (const m of remoteM) {
        await firestoreService.deleteMonitoring(m.id);
      }
    } catch (err) {
      console.error('Failed to safely archive reports before workspace reset:', err);
      addNotification('error', 'Reset aborted: Could not safely archive reports into Recovery Bin. Your reports are untouched.');
      return;
    }

    reportsRef.current = [];
    lastSyncedAtRef.current = new Date().toISOString();
    serverCountRef.current = 0;
    void clearReportsCache();
    setReports([]);
    setCapas([]);
    setMonitoringRecords([]);
    try {
      localStorage.removeItem(STORAGE_KEYS.REPORTS);
      localStorage.removeItem(STORAGE_KEYS.CAPA);
      localStorage.removeItem(STORAGE_KEYS.MONITORING);
      localStorage.removeItem('gqa_qms_reports_clean_v3');
      localStorage.removeItem('gqa_qms_reports_fresh_zero_v6');
      localStorage.removeItem('gqa_qms_capa_clean_v3');
      localStorage.removeItem('gqa_qms_monitoring_clean_v3');
    } catch {
      // ignore
    }
    addNotification('warning', 'All reports moved to the Recovery Bin (Settings → Section 8). You can restore them anytime.');
  };

  const updateSettings = (newSettings: Partial<AppSettings>) => {
    if (!canManageSettings) {
      addNotification('error', 'Permission denied: Only Admin or QMS Manager can update settings.');
      return;
    }
    setSettings((prev) => ({ ...prev, ...newSettings }));
    addNotification('success', 'QMS system settings updated successfully.');
  };

  const resetFilters = () => {
    setFilters((prev) => buildResetFilterState(prev, DEFAULT_FILTERS));
  };

  // Filtered reports
  const filteredReports = useMemo(() => {
    return filterReports(reports, filters, settings.financialYearStartMonth);
  }, [reports, filters, settings.financialYearStartMonth]);

  // KPI Calculations using exact Aggregated OQL formula
  const kpiMetrics = useMemo(() => {
    const totalReports = filteredReports.length;
    const orderSet = new Set(filteredReports.map((r) => r.orderNumber));
    const totalOrders = orderSet.size;

    const totalOrderQuantity = filteredReports.reduce((s, r) => s + (Number(r.orderQuantity) || 0), 0);
    const totalInspectedQuantity = filteredReports.reduce((s, r) => s + (Number(r.inspectedQuantity) || 0), 0);
    const totalDefects = filteredReports.reduce((s, r) => s + (Number(r.totalDefectQuantity) || 0), 0);
    const criticalDefects = filteredReports.reduce((s, r) => s + (Number(r.criticalDefectQuantity) || 0), 0);
    const majorDefects = filteredReports.reduce((s, r) => s + (Number(r.majorDefectQuantity) || 0), 0);
    const minorDefects = filteredReports.reduce((s, r) => s + (Number(r.minorDefectQuantity) || 0), 0);

    // Official aggregated OQL formula: (Sum of Defects / Sum of Inspected) * 100
    const aggregatedOql = calculateAggregatedOql(filteredReports, settings.oqlDecimals);

    const { passRate, passedCount: passedReportsCount } = calculatePassRate(filteredReports, 1);

    // Previous period baseline for comparison
    const previousPeriodOql = 4.85;
    const oqlDifference = Number((aggregatedOql - settings.targetOql).toFixed(2));
    const trendDirection: 'up' | 'down' | 'neutral' =
      aggregatedOql > previousPeriodOql ? 'up' : aggregatedOql < previousPeriodOql ? 'down' : 'neutral';

    return {
      totalReports,
      totalOrders,
      totalOrderQuantity,
      totalInspectedQuantity,
      totalDefects,
      criticalDefects,
      majorDefects,
      minorDefects,
      aggregatedOql,
      passRate,
      passedReportsCount,
      previousPeriodOql,
      oqlDifference,
      trendDirection,
    };
  }, [filteredReports, settings]);

  // Inspection report CRUD with Cloud Firestore persistence (supports unlimited repeat Inline/Final uploads per style)
  const addInspectionReport = (data: Omit<InspectionReport, 'id' | 'createdAt' | 'updatedAt'>): InspectionReport => {
    const now = new Date().toISOString();
    const normalizedFloor = normalizeFloorName(data.floor || data.section);
    const resolvedSource = getReportSource(data);

    const id = `rep-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    const computedOql = getReportOql(data, settings.oqlDecimals);
    const newReport: InspectionReport = {
      ...data,
      oql: computedOql,
      floor: normalizedFloor,
      section: normalizedFloor,
      reportSource: resolvedSource,
      id,
      createdAt: now,
      updatedAt: now,
      auditLogs: [
        {
          timestamp: now,
          user: `${currentUserRole}`,
          action: 'Created & Approved',
          details: `Report ${data.reportNumber} (${data.inspectionType || 'Final'} • ${resolvedSource}) created with OQL ${computedOql}%`,
        },
      ],
    };

    setReports((prev) => [newReport, ...prev]);
    firestoreService
      .saveReport(newReport)
      .then(() => {
        setIsFirebaseConnected(true);
      })
      .catch((err) => {
        console.error('Failed to sync new report to Firestore:', err);
        if (isQuotaExceededError(err)) {
          handleCloudSyncError(err);
          return;
        }
        addNotification(
          'warning',
          `Report ${data.reportNumber} saved locally, but cloud sync failed (${err?.message || 'network/permissions'}).`
        );
      });
    addNotification('success', `Inspection Report ${data.reportNumber} saved and approved into database.`);
    return newReport;
  };

  const updateInspectionReport = (id: string, updates: Partial<InspectionReport>) => {
    setReports((prev) =>
      prev.map((r) => {
        if (r.id !== id) return r;
        const now = new Date().toISOString();
        const updatedAudit = [
          ...(r.auditLogs || []),
          {
            timestamp: now,
            user: `${currentUserRole}`,
            action: 'Updated',
            details: `Modified report fields`,
          },
        ];
        const merged = {
          ...r,
          ...updates,
        };
        const updated = {
          ...merged,
          oql: getReportOql(merged, settings.oqlDecimals),
          updatedAt: now,
          auditLogs: updatedAudit,
        };
        firestoreService.saveReport(updated).catch((err) => {
          console.error('Failed to sync updated report to Firestore:', err);
          if (isQuotaExceededError(err)) {
            handleCloudSyncError(err);
            return;
          }
          addNotification('warning', 'Report updated locally; cloud sync error occurred.');
        });
        return updated;
      })
    );
    addNotification('info', `Report record updated successfully.`);
  };

  const deleteInspectionReport = async (
    id: string,
    reason: DeletedReportReason = 'manual_single'
  ): Promise<boolean> => {
    if (!canDeleteReports) {
      addNotification(
        'error',
        `Permission denied: Only Super Admin (${SUPER_ADMIN_EMAIL}) can delete inspection reports.`
      );
      return false;
    }
    const target = reports.find((r) => r.id === id);
    if (!target) {
      addNotification('warning', 'Report not found.');
      return false;
    }
    const localArchive = buildDeletedReportRecord(
      target,
      currentUserEmail,
      currentUserName,
      reason
    );
    try {
      await firestoreService.archiveAndDeleteReport(
        target,
        { email: currentUserEmail, name: currentUserName },
        reason
      );
      setReports((prev) => prev.filter((r) => r.id !== id));
      setDeletedReports((prev) => [localArchive, ...prev.filter((d) => d.id !== id)]);
      addNotification(
        'warning',
        `Report ${target.reportNumber} moved to Recovery Bin (Settings → Section 8).`
      );
      return true;
    } catch (err) {
      console.error('Failed to archive & delete report:', err);
      addNotification(
        'error',
        `Could not move report ${target.reportNumber} to Recovery Bin. Original report kept safely intact.`
      );
      return false;
    }
  };

  const deleteInspectionReportsBulk = async (
    ids: string[],
    reason: DeletedReportReason = 'manual_bulk'
  ): Promise<number> => {
    if (!canDeleteReports) {
      addNotification(
        'error',
        `Permission denied: Only Super Admin (${SUPER_ADMIN_EMAIL}) can delete inspection reports.`
      );
      return 0;
    }
    const idSet = new Set(ids);
    const targets = reports.filter((r) => idSet.has(r.id));
    if (targets.length === 0) return 0;
    try {
      const archived = await firestoreService.archiveAndDeleteReportsBatch(
        targets,
        { email: currentUserEmail, name: currentUserName },
        reason
      );
      const removedSet = new Set(archived.map((a) => a.id));
      setReports((prev) => prev.filter((r) => !removedSet.has(r.id)));
      setDeletedReports((prev) => [...archived, ...prev.filter((d) => !removedSet.has(d.id))]);
      addNotification(
        'warning',
        `${archived.length} report(s) moved to Recovery Bin (Settings → Section 8).`
      );
      return archived.length;
    } catch (err) {
      console.error('Failed bulk archive & delete:', err);
      addNotification(
        'error',
        'Bulk delete aborted: Could not safely archive reports. Your reports remain untouched.'
      );
      return 0;
    }
  };

  const removeDuplicateReports = async (): Promise<number> => {
    if (!canDeleteReports) {
      addNotification(
        'error',
        `Permission denied: Only Super Admin (${SUPER_ADMIN_EMAIL}) can remove duplicate records.`
      );
      return 0;
    }
    const dupIds = findDuplicateReportIds(reports);
    if (dupIds.length === 0) return 0;
    return await deleteInspectionReportsBulk(dupIds, 'duplicate_cleanup');
  };

  const restoreDeletedReport = async (id: string): Promise<boolean> => {
    if (!canDeleteReports) {
      addNotification(
        'error',
        `Permission denied: Only Super Admin (${SUPER_ADMIN_EMAIL}) can restore deleted reports.`
      );
      return false;
    }
    const target = deletedReports.find((d) => d.id === id);
    if (!target) return false;
    try {
      const restored = await firestoreService.restoreDeletedReport(target, currentUserEmail);
      setDeletedReports((prev) => prev.filter((d) => d.id !== id));
      setReports((prev) => {
        if (prev.some((r) => r.id === restored.id)) return prev;
        return [restored, ...prev].sort((a, b) =>
          (b.createdAt || b.inspectionDate || '').localeCompare(a.createdAt || a.inspectionDate || '')
        );
      });
      addNotification('success', `Report ${target.reportNumber} restored successfully.`);
      return true;
    } catch (err) {
      console.error('Failed to restore report:', err);
      addNotification('error', `Failed to restore report ${target.reportNumber}.`);
      return false;
    }
  };

  const restoreAllDeletedReports = async (): Promise<number> => {
    if (!canDeleteReports) {
      addNotification(
        'error',
        `Permission denied: Only Super Admin (${SUPER_ADMIN_EMAIL}) can restore deleted reports.`
      );
      return 0;
    }
    if (deletedReports.length === 0) return 0;
    try {
      const restoredList = await firestoreService.restoreDeletedReportsBatch(
        deletedReports,
        currentUserEmail
      );
      const restoredIds = new Set(restoredList.map((r) => r.id));
      setDeletedReports([]);
      setReports((prev) => {
        const existingIds = new Set(prev.map((r) => r.id));
        const additions = restoredList.filter((r) => !existingIds.has(r.id));
        return [...additions, ...prev].sort((a, b) =>
          (b.createdAt || b.inspectionDate || '').localeCompare(a.createdAt || a.inspectionDate || '')
        );
      });
      addNotification('success', `Restored ${restoredIds.size} report(s) from the Recovery Bin.`);
      return restoredIds.size;
    } catch (err) {
      console.error('Failed to restore all deleted reports:', err);
      addNotification('error', 'Failed to restore all deleted reports. Please retry.');
      return 0;
    }
  };

  const permanentlyDeleteArchivedReport = async (id: string): Promise<boolean> => {
    if (!canDeleteReports) {
      addNotification(
        'error',
        `Permission denied: Only Super Admin (${SUPER_ADMIN_EMAIL}) can permanently purge reports.`
      );
      return false;
    }
    const target = deletedReports.find((d) => d.id === id);
    try {
      await firestoreService.permanentlyDeleteArchivedReport(id);
      setDeletedReports((prev) => prev.filter((d) => d.id !== id));
      addNotification(
        'info',
        `Archived report ${target?.reportNumber || id} permanently purged from Recovery Bin.`
      );
      return true;
    } catch (err) {
      console.error('Failed to purge archived report:', err);
      addNotification('error', 'Failed to permanently purge archived report.');
      return false;
    }
  };

  const importReportsBackup = async (
    candidateReports: InspectionReport[]
  ): Promise<{ addedCount: number; skippedExistingCount: number }> => {
    if (!canDeleteReports) {
      addNotification(
        'error',
        `Permission denied: Only Super Admin (${SUPER_ADMIN_EMAIL}) can restore backups.`
      );
      return { addedCount: 0, skippedExistingCount: 0 };
    }
    const { merged, added, alreadyExistingCount } = mergeRestoredReports(reports, candidateReports);
    if (added.length === 0) {
      addNotification('info', `No missing reports found (${alreadyExistingCount} already exist).`);
      return { addedCount: 0, skippedExistingCount: alreadyExistingCount };
    }
    await firestoreService.saveReportsBatch(added);
    setReports(merged);
    addNotification(
      'success',
      `Restored ${added.length} missing report(s) from backup (${alreadyExistingCount} existing reports untouched).`
    );
    return { addedCount: added.length, skippedExistingCount: alreadyExistingCount };
  };

  // Defect Group CRUD
  const addDefectGroup = (group: Omit<DefectGroup, 'id'>) => {
    const newGroup: DefectGroup = {
      ...group,
      id: `dg-${Date.now()}`,
    };
    setDefectGroups((prev) => [...prev, newGroup]);
    addNotification('success', `Defect Group "${group.groupName}" added.`);
  };

  const updateDefectGroup = (id: string, updates: Partial<DefectGroup>) => {
    setDefectGroups((prev) => prev.map((g) => (g.id === id ? { ...g, ...updates } : g)));
    addNotification('info', `Defect Group updated.`);
  };

  const deleteDefectGroup = (id: string): boolean => {
    // Prevent deleting if in use
    const inUse = defectMaster.some((d) => d.defectGroupId === id);
    if (inUse) {
      addNotification('error', 'Cannot delete defect group that is currently linked to Master defects.');
      return false;
    }
    setDefectGroups((prev) => prev.filter((g) => g.id !== id));
    addNotification('info', 'Defect group removed.');
    return true;
  };

  // Defect Master CRUD
  const addDefectMasterItem = (item: Omit<DefectMasterItem, 'id' | 'createdAt' | 'updatedAt'>) => {
    const now = new Date().toISOString().split('T')[0];
    const newItem: DefectMasterItem = {
      ...item,
      id: `dm-${Date.now()}`,
      createdAt: now,
      updatedAt: now,
    };
    setDefectMaster((prev) => [...prev, newItem]);
    addNotification('success', `Defect "${item.standardDefectName}" added to Master catalog.`);
  };

  const updateDefectMasterItem = (id: string, updates: Partial<DefectMasterItem>) => {
    const now = new Date().toISOString().split('T')[0];
    setDefectMaster((prev) => prev.map((dm) => (dm.id === id ? { ...dm, ...updates, updatedAt: now } : dm)));
    addNotification('info', `Defect catalog item updated.`);
  };

  const deleteDefectMasterItem = (id: string) => {
    setDefectMaster((prev) => prev.filter((dm) => dm.id !== id));
    addNotification('info', 'Defect catalog item deleted.');
  };

  // CAPA CRUD with Firestore persistence
  const addCapa = (data: Omit<CAPARecord, 'id' | 'createdAt' | 'updatedAt'>): CAPARecord => {
    const id = `capa-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const now = new Date().toISOString();
    const newCapa: CAPARecord = {
      ...data,
      id,
      createdAt: now,
      updatedAt: now,
    };
    setCapas((prev) => [newCapa, ...prev]);
    firestoreService.saveCapa(newCapa).catch((err) => {
      console.error('Failed to sync new CAPA to Firestore:', err);
      addNotification('warning', `CAPA ${data.capaId} saved locally, but cloud sync failed.`);
    });
    addNotification('success', `CAPA Plan ${data.capaId} created.`);
    return newCapa;
  };

  const updateCapa = (id: string, updates: Partial<CAPARecord>) => {
    const now = new Date().toISOString();
    setCapas((prev) =>
      prev.map((c) => {
        if (c.id !== id) return c;
        const updated = { ...c, ...updates, updatedAt: now };
        firestoreService.saveCapa(updated).catch((err) => {
          console.error('Failed to sync updated CAPA to Firestore:', err);
          addNotification('warning', 'CAPA updated locally, but cloud sync failed.');
        });
        return updated;
      })
    );
    addNotification('info', `CAPA record updated.`);
  };

  const deleteCapa = (id: string) => {
    setCapas((prev) => prev.filter((c) => c.id !== id));
    firestoreService.deleteCapa(id).catch((err) => {
      console.error('Failed to delete CAPA from Firestore:', err);
      addNotification('warning', 'CAPA deleted locally, but cloud deletion failed.');
    });
    addNotification('warning', `CAPA record deleted.`);
  };

  // Monitoring CRUD with Firestore persistence
  const addMonitoringRecord = (data: Omit<MonitoringRecord, 'id' | 'createdAt'>) => {
    const id = `mon-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const now = new Date().toISOString();
    const newMon: MonitoringRecord = {
      ...data,
      id,
      createdAt: now,
    };
    setMonitoringRecords((prev) => [newMon, ...prev]);
    firestoreService.saveMonitoring(newMon).catch((err) => {
      console.error('Failed to sync monitoring record to Firestore:', err);
      addNotification('warning', 'Monitoring record saved locally, but cloud sync failed.');
    });

    // If marked effective, update CAPA status
    if (data.effectivenessStatus === 'Effective') {
      updateCapa(data.capaId, { effectivenessStatus: 'Effective' });
    } else if (data.effectivenessStatus === 'Ineffective') {
      updateCapa(data.capaId, { effectivenessStatus: 'Ineffective' });
    }

    addNotification('success', `Monitoring check recorded for ${data.capaCode}.`);
  };

  const deleteMonitoringRecord = (id: string) => {
    setMonitoringRecords((prev) => prev.filter((m) => m.id !== id));
    firestoreService.deleteMonitoring(id).catch((err) => {
      console.error('Failed to delete monitoring record from Firestore:', err);
      addNotification('warning', 'Monitoring record deleted locally, but cloud deletion failed.');
    });
    addNotification('info', 'Monitoring record deleted.');
  };

  const contextValue = useMemo<AppContextType>(
    () => ({
      activeTab,
      setActiveTab: guardedSetActiveTab,
      currentUserRole,
      setCurrentUserRole,
      currentUserEmail,
      setCurrentUserEmail,
      currentUserName,
      setCurrentUserName,
      isAuthenticated,
      setIsAuthenticated,
      login,
      logout,
      theme,
      toggleTheme,
      setTheme,
      isFirebaseConnected,
      isSyncingData,
      refreshCloudData,
      settings,
      updateSettings,
      filters,
      setFilters,
      resetFilters,
      reports,
      filteredReports,
      deletedReports,
      isLoadingDeletedReports,
      refreshDeletedReports,
      addInspectionReport,
      updateInspectionReport,
      deleteInspectionReport,
      deleteInspectionReportsBulk,
      removeDuplicateReports,
      restoreDeletedReport,
      restoreAllDeletedReports,
      permanentlyDeleteArchivedReport,
      importReportsBackup,
      defectGroups,
      defectMaster,
      addDefectGroup,
      updateDefectGroup,
      deleteDefectGroup,
      addDefectMasterItem,
      updateDefectMasterItem,
      deleteDefectMasterItem,
      capas,
      addCapa,
      updateCapa,
      deleteCapa,
      monitoringRecords,
      addMonitoringRecord,
      deleteMonitoringRecord,
      hasDemoData,
      clearDemoData,
      restoreDemoData,
      clearAllData,
      kpiMetrics,
      notifications,
      addNotification,
      clearNotifications,
      pendingCapaDefect,
      setPendingCapaDefect,
      isSuperAdmin,
      canManageData,
      canDeleteReports,
      canUpload,
      canManageSettings,
      canSwitchRole,
      pendingAdminRequests,
      pendingAdminRequestCount: pendingAdminRequests.length,
      appUsers,
      isLoadingAppUsers,
      refreshAppUsers,
      updateRegisteredAppUserRole,
      removeAppUser,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      activeTab,
      guardedSetActiveTab,
      currentUserRole,
      accountRole,
      currentUserEmail,
      currentUserName,
      isAuthenticated,
      theme,
      isFirebaseConnected,
      isSyncingData,
      refreshCloudData,
      settings,
      filters,
      reports,
      filteredReports,
      deletedReports,
      isLoadingDeletedReports,
      refreshDeletedReports,
      defectGroups,
      defectMaster,
      capas,
      monitoringRecords,
      hasDemoData,
      kpiMetrics,
      notifications,
      pendingCapaDefect,
      pendingAdminRequests,
      appUsers,
      isLoadingAppUsers,
      refreshAppUsers,
      updateRegisteredAppUserRole,
      removeAppUser,
      canDeleteReports,
    ]
  );

  return <AppContext.Provider value={contextValue}>{children}</AppContext.Provider>;
};

export function useApp() {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error('useApp must be used within an AppProvider');
  }
  return context;
}
