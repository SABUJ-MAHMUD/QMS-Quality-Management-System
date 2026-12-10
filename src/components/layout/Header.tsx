import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useApp } from '../../context/AppContext';
import { UserRole } from '../../types';
import {
  Bell,
  Search,
  User,
  Shield,
  Calendar,
  Building2,
  X,
  CheckCircle2,
  AlertCircle,
  Info,
  MoreVertical,
  LogOut,
  Sun,
  Moon,
  Clock,
  Maximize2,
  Minimize2,
  ChevronDown,
  Check,
  RefreshCw,
} from 'lucide-react';

interface HeaderProps {
  onToggleSidebar?: () => void;
  isSidebarCollapsed?: boolean;
}

const LiveClock: React.FC = React.memo(() => {
  const [currentTime, setCurrentTime] = useState(() => new Date());

  useEffect(() => {
    const timer = setInterval(() => setCurrentTime(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  const timeStr = currentTime.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  });

  const todayStr = currentTime.toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });

  return (
    <div className="h-7 flex items-center gap-1.5 px-2 rounded-lg bg-slate-900 text-white border border-slate-700 shadow-2xs font-mono shrink-0">
      <Clock className="w-3.5 h-3.5 text-emerald-400 animate-pulse shrink-0" />
      <span className="text-[10.5px] font-black text-emerald-400 tracking-wide whitespace-nowrap">{timeStr}</span>
      <span className="text-slate-500 font-sans hidden @[1600px]:inline">|</span>
      <span className="text-[10.5px] font-semibold text-slate-300 font-sans hidden @[1600px]:inline whitespace-nowrap">{todayStr}</span>
    </div>
  );
});

export const Header: React.FC<HeaderProps> = React.memo(({ onToggleSidebar, isSidebarCollapsed }) => {
  const {
    filters,
    setFilters,
    currentUserRole,
    setCurrentUserRole,
    currentUserEmail,
    currentUserName,
    reports,
    notifications,
    clearNotifications,
    logout,
    theme,
    toggleTheme,
    canSwitchRole,
    isSyncingData,
    refreshCloudData,
    isSuperAdmin,
    pendingAdminRequestCount,
    pendingAdminRequests,
    setActiveTab,
  } = useApp();

  const [showNotifications, setShowNotifications] = useState(false);
  const [showRoleMenu, setShowRoleMenu] = useState(false);
  const [showBuyerMenu, setShowBuyerMenu] = useState(false);
  const [showFyMenu, setShowFyMenu] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const buyerMenuRef = useRef<HTMLDivElement>(null);
  const fyMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleFsChange = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', handleFsChange);
    return () => document.removeEventListener('fullscreenchange', handleFsChange);
  }, []);

  useEffect(() => {
    if (!showBuyerMenu && !showFyMenu) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (buyerMenuRef.current && !buyerMenuRef.current.contains(e.target as Node)) {
        setShowBuyerMenu(false);
      }
      if (fyMenuRef.current && !fyMenuRef.current.contains(e.target as Node)) {
        setShowFyMenu(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowBuyerMenu(false);
        setShowFyMenu(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [showBuyerMenu, showFyMenu]);

  const handleToggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(() => {});
    } else {
      if (document.exitFullscreen) document.exitFullscreen().catch(() => {});
    }
  };

  // Standard factory buyers + any extra buyers from uploaded reports
  const availableBuyers = useMemo(() => {
    const base = ['NAME IT', 'ONLY', 'ONLY&SONS', 'BESTSELLER'];
    const set = new Set<string>(base);
    reports.forEach((r) => {
      if (r.buyer && r.buyer.trim()) set.add(r.buyer.trim());
    });
    return Array.from(set);
  }, [reports]);

  const selectedBuyers = useMemo(() => {
    if (Array.isArray(filters.buyer)) {
      return filters.buyer.filter((b) => b && b !== 'ALL');
    }
    if (filters.buyer && filters.buyer !== 'ALL') {
      return [filters.buyer];
    }
    return [];
  }, [filters.buyer]);

  const toggleBuyerSelection = (buyerName: string) => {
    const exists = selectedBuyers.some((b) => b.toLowerCase() === buyerName.toLowerCase());
    const next = exists
      ? selectedBuyers.filter((b) => b.toLowerCase() !== buyerName.toLowerCase())
      : [...selectedBuyers, buyerName];
    setFilters((prev) => ({
      ...prev,
      buyer: next.length === 0 ? 'ALL' : next,
    }));
  };

  const buyerButtonLabel =
    selectedBuyers.length === 0
      ? 'All Buyers'
      : selectedBuyers.length === 1
      ? selectedBuyers[0]
      : `${selectedBuyers.slice(0, 2).join(', ')}${selectedBuyers.length > 2 ? ` +${selectedBuyers.length - 2}` : ''}`;

  const FY_OPTIONS = [
    { value: 'FY25/26', label: 'FY 25/26 (Aug 25 - Jul 26)' },
    { value: 'FY26/27', label: 'FY 26/27 (Aug 26 - Jul 27)' },
  ];

  const selectedFYs = useMemo(() => {
    if (Array.isArray(filters.financialYear)) {
      const valid = filters.financialYear.filter((fy) => fy === 'FY25/26' || fy === 'FY26/27');
      return valid.length > 0 ? valid : ['FY26/27'];
    }
    if (filters.financialYear === 'FY25/26' || filters.financialYear === 'FY26/27') {
      return [filters.financialYear];
    }
    return ['FY26/27'];
  }, [filters.financialYear]);

  const toggleFySelection = (fyValue: string) => {
    const exists = selectedFYs.includes(fyValue);
    if (exists && selectedFYs.length === 1) {
      // Always keep at least one FY selected (no "All FYs" option)
      return;
    }
    const next = exists ? selectedFYs.filter((f) => f !== fyValue) : [...selectedFYs, fyValue];
    setFilters((prev) => ({
      ...prev,
      financialYear: next,
    }));
  };

  const fyButtonLabel =
    selectedFYs.length === 1 ? selectedFYs[0] : selectedFYs.join(', ');

  const roles: UserRole[] = ['Admin', 'QMS Manager', 'QMS Executive', 'Viewer'];

  return (
    <header className="@container sticky top-0 z-30 bg-white dark:bg-slate-900 border-b border-sky-100 dark:border-slate-800 shadow-xs transition-colors">
      <div className="px-2 sm:px-3 py-1.5 flex flex-wrap @[1020px]:flex-nowrap items-center justify-between gap-1.5">
        {/* Left Section: 3-Dots Sidebar Toggle + Brand Title with Clean Green Quality Mark */}
        <div className="flex items-center gap-1.5 min-w-0 max-w-full order-1 shrink-0">
          {onToggleSidebar && (
            <button
              onClick={onToggleSidebar}
              title={isSidebarCollapsed ? 'Expand Sidebar Navigation' : 'Collapse Sidebar Navigation'}
              aria-label="Toggle Sidebar Navigation"
              className="w-7 h-7 flex items-center justify-center rounded-lg text-slate-600 dark:text-slate-300 hover:text-sky-700 dark:hover:text-sky-400 hover:bg-sky-50 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 transition-colors cursor-pointer shrink-0"
            >
              <MoreVertical className="w-4 h-4" />
            </button>
          )}

          <div className="flex items-center gap-1.5 min-w-0">
            {/* Northern Fashions Swirl Monogram */}
            <div className="w-7 h-7 rounded-lg bg-slate-900 border border-slate-700 flex items-center justify-center p-1 shadow-xs shrink-0">
              <svg viewBox="0 0 40 40" className="w-full h-full" fill="none">
                <path d="M 12 28 C 12 18 20 12 28 12 C 24 18 20 22 12 28 Z" fill="#84cc16" />
                <path d="M 28 12 C 28 22 20 28 12 28 C 16 22 20 18 28 12 Z" fill="#94a3b8" />
                <path d="M 16 24 C 20 20 24 16 26 14" stroke="#ffffff" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1 flex-nowrap">
                <h1 className="text-[11px] font-black text-slate-900 dark:text-white tracking-wide uppercase leading-none truncate">
                  NORTHERN FASHIONS LTD.
                </h1>
                <span className="text-[9px] uppercase font-bold px-1 py-0.2 rounded bg-sky-100 dark:bg-sky-950/80 text-sky-800 dark:text-sky-300 border border-sky-300 dark:border-sky-800 shrink-0">
                  OQL
                </span>
              </div>
              <div className="flex items-center gap-1.5 mt-0.5 min-w-0">
                <p className="text-[9.5px] font-medium text-slate-500 dark:text-slate-400 leading-[1.25] truncate">
                  OQL: Analysis
                </p>
                <div className="h-0.5 w-3 bg-lime-500 rounded-full shrink-0" />
              </div>
            </div>
          </div>
        </div>

        {/* Global Controls & Filters in Header — stays on a single compact line from @[1020px] upward */}
        <div className="order-3 @[1020px]:order-2 w-full @[1020px]:w-auto @[1020px]:flex-1 min-w-0 flex flex-wrap @[1020px]:flex-nowrap items-center gap-1 @[1020px]:justify-center pt-1.5 @[1020px]:pt-0 border-t border-slate-100 dark:border-slate-800 @[1020px]:border-t-0">
          {/* Global Search */}
          <div className="relative flex-1 min-w-[82px] max-w-[240px] @[1020px]:w-[126px] @[1280px]:w-[148px] @[1540px]:w-[176px]">
            <Search className="w-3.5 h-3.5 absolute left-2 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500 pointer-events-none" />
            <input
              type="text"
              placeholder="Search NOF, style..."
              value={filters.searchQuery}
              onChange={(e) => setFilters((prev) => ({ ...prev, searchQuery: e.target.value }))}
              className="w-full h-7 pl-7 pr-5 text-[11px] bg-slate-50 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500"
            />
            {filters.searchQuery && (
              <button
                onClick={() => setFilters((prev) => ({ ...prev, searchQuery: '' }))}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                aria-label="Clear search"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>

          {/* Multi-Select Buyer Checkbox Filter */}
          <div className="relative shrink-0" ref={buyerMenuRef}>
            <button
              type="button"
              onClick={() => setShowBuyerMenu((prev) => !prev)}
              aria-expanded={showBuyerMenu}
              aria-haspopup="listbox"
              aria-label="Filter by Buyer"
              className="h-7 flex items-center gap-1 bg-slate-50 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700 hover:border-sky-400 rounded-lg px-1.5 text-[11px] text-slate-700 dark:text-slate-200 cursor-pointer transition-colors whitespace-nowrap"
            >
              <span className="text-[10px] text-slate-400 dark:text-slate-500 font-medium">Buyer:</span>
              <span className="font-semibold text-slate-800 dark:text-slate-100 max-w-[58px] @[1240px]:max-w-[76px] truncate">
                {buyerButtonLabel}
              </span>
              {selectedBuyers.length > 0 && (
                <span className="px-1 py-0.2 rounded-full bg-sky-600 text-white text-[9.5px] font-black leading-none">
                  {selectedBuyers.length}
                </span>
              )}
              <ChevronDown className="w-3 h-3 text-slate-400 shrink-0" />
            </button>

            {showBuyerMenu && (
              <div
                role="listbox"
                aria-multiselectable="true"
                className="absolute left-0 mt-1.5 w-60 bg-white dark:bg-slate-800 rounded-xl shadow-xl border border-slate-200 dark:border-slate-700 p-2 z-50 space-y-1"
              >
                <div className="px-2 py-1 border-b border-slate-100 dark:border-slate-700 flex items-center justify-between">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Select Buyers (Multi)
                  </span>
                  {selectedBuyers.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setFilters((prev) => ({ ...prev, buyer: 'ALL' }))}
                      className="text-[10px] font-bold text-sky-600 dark:text-sky-400 hover:underline cursor-pointer"
                    >
                      Reset
                    </button>
                  )}
                </div>

                {/* All Buyers option */}
                <label className="flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700/60 cursor-pointer text-xs">
                  <input
                    type="checkbox"
                    checked={selectedBuyers.length === 0}
                    onChange={() => setFilters((prev) => ({ ...prev, buyer: 'ALL' }))}
                    className="w-3.5 h-3.5 rounded accent-sky-600 cursor-pointer"
                  />
                  <span className={`font-bold ${selectedBuyers.length === 0 ? 'text-sky-700 dark:text-sky-300' : 'text-slate-700 dark:text-slate-200'}`}>
                    All Buyers
                  </span>
                </label>

                <div className="border-t border-slate-100 dark:border-slate-700 pt-1 space-y-0.5 max-h-52 overflow-y-auto">
                  {availableBuyers.map((b) => {
                    const isChecked = selectedBuyers.some((s) => s.toLowerCase() === b.toLowerCase());
                    return (
                      <label
                        key={b}
                        className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg cursor-pointer text-xs transition-colors ${
                          isChecked
                            ? 'bg-sky-50 dark:bg-sky-950/60 text-sky-800 dark:text-sky-200 font-bold'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-700/60 text-slate-700 dark:text-slate-200'
                        }`}
                      >
                        <span className="flex items-center gap-2.5">
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => toggleBuyerSelection(b)}
                            className="w-3.5 h-3.5 rounded accent-sky-600 cursor-pointer"
                          />
                          <span>{b}</span>
                        </span>
                        {isChecked && <Check className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />}
                      </label>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Multi-Select Financial Year Checkbox Selector (No "All FYs") */}
          <div className="relative shrink-0" ref={fyMenuRef}>
            <button
              type="button"
              onClick={() => setShowFyMenu((prev) => !prev)}
              aria-expanded={showFyMenu}
              aria-haspopup="listbox"
              aria-label="Filter by Financial Year"
              className="h-7 flex items-center gap-1 bg-slate-50 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700 hover:border-sky-400 rounded-lg px-1.5 text-[11px] text-slate-700 dark:text-slate-200 cursor-pointer transition-colors whitespace-nowrap"
            >
              <span className="text-[10px] text-slate-400 dark:text-slate-500 font-medium">FY:</span>
              <span className="font-semibold text-slate-800 dark:text-slate-100 max-w-[66px] @[1240px]:max-w-[96px] truncate">
                {fyButtonLabel}
              </span>
              <ChevronDown className="w-3 h-3 text-slate-400 shrink-0" />
            </button>

            {showFyMenu && (
              <div
                role="listbox"
                aria-multiselectable="true"
                className="absolute right-0 sm:left-0 mt-1.5 w-64 bg-white dark:bg-slate-800 rounded-xl shadow-xl border border-slate-200 dark:border-slate-700 p-2 z-50 space-y-1"
              >
                <div className="px-2 py-1 border-b border-slate-100 dark:border-slate-700 flex items-center justify-between">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Financial Year (Aug - Jul)
                  </span>
                  <span className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                    Saved
                  </span>
                </div>

                <div className="space-y-0.5 pt-1">
                  {FY_OPTIONS.map((fy) => {
                    const isChecked = selectedFYs.includes(fy.value);
                    return (
                      <label
                        key={fy.value}
                        className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg cursor-pointer text-xs transition-colors ${
                          isChecked
                            ? 'bg-sky-50 dark:bg-sky-950/60 text-sky-800 dark:text-sky-200 font-bold'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-700/60 text-slate-700 dark:text-slate-200'
                        }`}
                      >
                        <span className="flex items-center gap-2.5">
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => toggleFySelection(fy.value)}
                            className="w-3.5 h-3.5 rounded accent-sky-600 cursor-pointer"
                          />
                          <span>{fy.label}</span>
                        </span>
                        {isChecked && <Check className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />}
                      </label>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right Section: Live Clock, Fullscreen, Day/Night Switch, Notifications, User Profile */}
        <div className="flex flex-wrap @[1020px]:flex-nowrap items-center justify-end gap-1 max-w-full @[580px]:shrink-0 order-2 @[1020px]:order-3">
          {/* Live Clock & Date */}
          <LiveClock />

          {/* Reload Latest Reports Button (Icon Only) */}
          <button
            type="button"
            onClick={() => refreshCloudData()}
            disabled={isSyncingData}
            className="w-7 h-7 flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sky-600 dark:text-sky-400 hover:bg-sky-50 dark:hover:bg-slate-700/80 hover:border-sky-300 dark:hover:border-sky-700 transition-all cursor-pointer shadow-2xs shrink-0 disabled:opacity-60"
            title={isSyncingData ? 'Syncing latest reports...' : 'Reload latest reports from cloud'}
            aria-label="Reload latest reports"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isSyncingData ? 'animate-spin' : ''}`} />
          </button>

          {/* Fullscreen Button */}
          <button
            onClick={handleToggleFullscreen}
            className="w-7 h-7 flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700/80 transition-all cursor-pointer shadow-2xs shrink-0"
            title={isFullscreen ? 'Exit Full Screen' : 'View Full Screen'}
            aria-label="Toggle Full Screen"
          >
            {isFullscreen ? <Minimize2 className="w-3.5 h-3.5 text-sky-500" /> : <Maximize2 className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />}
          </button>

          {/* Day / Night Mode Switch */}
          <button
            onClick={toggleTheme}
            className="h-7 flex items-center gap-1 px-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700/80 transition-all cursor-pointer text-[11px] font-bold shadow-2xs whitespace-nowrap shrink-0"
            title={theme === 'dark' ? 'Switch to Day (Light) Mode' : 'Switch to Night (Dark) Mode'}
            aria-label="Toggle Day / Night Mode"
          >
            {theme === 'dark' ? (
              <>
                <Sun className="w-3.5 h-3.5 text-amber-400" />
                <span className="hidden @[1520px]:inline text-amber-300">Day Mode</span>
              </>
            ) : (
              <>
                <Moon className="w-3.5 h-3.5 text-sky-600" />
                <span className="hidden @[1520px]:inline text-slate-700">Night Mode</span>
              </>
            )}
          </button>

          {/* Notifications Dropdown */}
          <div className="relative">
            <button
              onClick={() => setShowNotifications(!showNotifications)}
              className="relative w-7 h-7 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:text-sky-700 dark:hover:text-sky-400 hover:bg-sky-50 dark:hover:bg-slate-800 rounded-lg transition-colors border border-transparent hover:border-sky-100 dark:hover:border-slate-700"
              aria-label="View notifications"
            >
              <Bell className="w-3.5 h-3.5" />
              {(notifications.length > 0 || (isSuperAdmin && pendingAdminRequestCount > 0)) && (
                <span
                  className={`absolute top-1 right-1 w-1.5 h-1.5 rounded-full animate-pulse ${
                    isSuperAdmin && pendingAdminRequestCount > 0 ? 'bg-amber-500' : 'bg-sky-500'
                  }`}
                />
              )}
            </button>

            {showNotifications && (
              <div className="absolute right-0 mt-2 w-80 bg-white dark:bg-slate-800 rounded-xl shadow-lg border border-slate-200 dark:border-slate-700 p-3 z-50">
                <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-700 pb-2 mb-2">
                  <span className="text-xs font-bold text-slate-800 dark:text-white">QMS Activity Alerts</span>
                  <button
                    onClick={clearNotifications}
                    className="text-[11px] text-sky-600 dark:text-sky-400 hover:underline font-medium"
                  >
                    Clear All
                  </button>
                </div>

                {isSuperAdmin && pendingAdminRequestCount > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowNotifications(false);
                      setActiveTab('settings');
                    }}
                    className="w-full mb-2 p-2.5 rounded-lg bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-700 text-left transition-colors cursor-pointer"
                  >
                    <div className="flex items-center justify-between text-[11px] font-black text-amber-800 dark:text-amber-300">
                      <span>{pendingAdminRequestCount} Pending Admin Approval</span>
                      <span className="underline">Review &rarr;</span>
                    </div>
                    <p className="text-[10px] text-amber-700 dark:text-amber-400 mt-0.5 truncate">
                      {pendingAdminRequests.map((r) => `${r.name} (${r.email})`).join(', ')}
                    </p>
                  </button>
                )}

                <div className="space-y-2 max-h-60 overflow-y-auto">
                  {notifications.length === 0 ? (
                    <p className="text-xs text-slate-400 dark:text-slate-500 py-3 text-center">No new notifications</p>
                  ) : (
                    notifications.map((n) => (
                      <div
                        key={n.id}
                        className="p-2 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-100 dark:border-slate-700 text-xs flex gap-2 items-start"
                      >
                        {n.type === 'success' && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />}
                        {n.type === 'error' && <AlertCircle className="w-3.5 h-3.5 text-rose-600 shrink-0 mt-0.5" />}
                        {n.type === 'warning' && <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />}
                        {n.type === 'info' && <Info className="w-3.5 h-3.5 text-sky-600 shrink-0 mt-0.5" />}
                        <div className="flex-1">
                          <p className="text-slate-700 dark:text-slate-200 leading-tight">{n.message}</p>
                          <span className="text-[10px] text-slate-400 dark:text-slate-500 mt-1 block">{n.timestamp}</span>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>

          {/* User Profile / Role Selector */}
          <div className="relative shrink-0">
            <button
              onClick={() => setShowRoleMenu(!showRoleMenu)}
              className="h-7 flex items-center gap-1.5 px-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-sky-300 dark:hover:border-slate-600 hover:bg-sky-50/50 dark:hover:bg-slate-800 transition-all text-left cursor-pointer"
            >
              <div className="text-right leading-none">
                <div className="text-[10px] font-bold text-slate-800 dark:text-slate-200 leading-tight truncate max-w-[132px] @[1200px]:max-w-[152px]">
                  {currentUserName?.trim() || (currentUserEmail ? currentUserEmail.split('@')[0] : 'User')}
                </div>
                <div className="text-[9px] font-semibold text-emerald-600 dark:text-emerald-400 leading-tight truncate max-w-[132px] @[1200px]:max-w-[152px]">
                  {currentUserRole}
                </div>
              </div>
              <div className="w-5.5 h-5.5 rounded-full bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800 flex items-center justify-center font-bold text-xs shrink-0">
                <User className="w-3 h-3" />
              </div>
            </button>

            {showRoleMenu && (
              <div className="absolute right-0 mt-2 w-64 bg-white dark:bg-slate-800 rounded-xl shadow-lg border border-slate-200 dark:border-slate-700 p-2 z-50">
                <div className="px-2.5 py-2 border-b border-slate-100 dark:border-slate-700 mb-1.5 bg-slate-50 dark:bg-slate-900 rounded-lg">
                  <p className="text-[10px] font-bold text-slate-400 dark:text-slate-400 uppercase tracking-wider">
                    Logged in user
                  </p>
                  <p className="text-xs font-black text-slate-900 dark:text-white truncate mt-0.5">
                    {currentUserEmail}
                  </p>
                  <p className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                    Role: {currentUserRole}
                  </p>
                </div>
                {canSwitchRole ? (
                  roles.map((r) => (
                    <button
                      key={r}
                      onClick={() => {
                        setCurrentUserRole(r);
                        setShowRoleMenu(false);
                      }}
                      className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-medium flex items-center justify-between transition-colors ${
                        currentUserRole === r
                          ? 'bg-sky-50 dark:bg-sky-950/70 text-sky-700 dark:text-sky-300 font-bold'
                          : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700'
                      }`}
                    >
                      <span>{r}</span>
                      {currentUserRole === r && <Shield className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />}
                    </button>
                  ))
                ) : (
                  <div className="px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-900/70 text-[11px] font-semibold text-slate-500 dark:text-slate-400 flex items-center justify-between">
                    <span>Access Scope</span>
                    <span className="font-bold text-slate-700 dark:text-slate-200">
                      {currentUserRole === 'Viewer' ? 'Read-Only Reviewer' : currentUserRole}
                    </span>
                  </div>
                )}
                <div className="mt-2 pt-2 border-t border-slate-100 dark:border-slate-700 flex items-center justify-between text-[11px]">
                  <span className="text-slate-400 dark:text-slate-500">Northern Fashions • OQL: Analysis</span>
                  <button
                    onClick={() => {
                      setShowRoleMenu(false);
                      logout();
                    }}
                    className="flex items-center gap-1 text-rose-600 dark:text-rose-400 hover:text-rose-700 dark:hover:text-rose-300 font-bold hover:underline"
                  >
                    <LogOut className="w-3 h-3" />
                    Sign Out
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Dedicated Sign Out Button */}
          <button
            onClick={logout}
            title="Sign Out to QMS Portal"
            className="h-7 flex items-center gap-1 px-1.5 sm:px-2 rounded-lg text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 dark:hover:bg-rose-900/60 border border-rose-200 dark:border-rose-900 transition-colors cursor-pointer text-[11px] font-bold whitespace-nowrap shrink-0"
          >
            <LogOut className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" />
            <span className="hidden sm:inline">Sign Out</span>
          </button>
        </div>
      </div>
    </header>
  );
});
