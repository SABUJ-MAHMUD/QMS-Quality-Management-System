import React, { useState, useEffect } from 'react';
import { useApp } from '../../context/AppContext';
import { RegisteredUser } from '../../types';
import {
  createDefaultUnclaimedUsers,
  hashPassword,
  migrateLegacyRegisteredUsers,
  MIN_PASSWORD_LENGTH,
  normalizeEmail,
  resolveSelfRegisteredRole,
  SUPER_ADMIN_EMAIL,
  validatePasswordStrength,
  verifyPasswordHash,
} from '../../utils/authSecurity';
import {
  User,
  Lock,
  Eye,
  EyeOff,
  ArrowRight,
  ShieldCheck,
  TrendingDown,
  Layers,
  Sun,
  Moon,
  KeyRound,
  AlertCircle,
  UserPlus,
  LogIn,
  Check,
} from 'lucide-react';

const STORAGE_USERS_KEY = 'NFL_QMS_REGISTERED_USERS';
const LEGACY_SAVED_CREDENTIALS_KEY = 'NFL_OQL_SAVED_CREDENTIALS_V1';
const SAVED_USER_ID_KEY = 'NFL_OQL_SAVED_USER_ID_V2';

function loadRememberedEmail(): string {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return '';
    // Purge any legacy obfuscated plaintext password entry immediately
    if (window.localStorage.getItem(LEGACY_SAVED_CREDENTIALS_KEY)) {
      try {
        const raw = window.localStorage.getItem(LEGACY_SAVED_CREDENTIALS_KEY);
        if (raw) {
          const decoded = JSON.parse(decodeURIComponent(atob(raw)));
          if (decoded && typeof decoded.email === 'string' && decoded.email.trim()) {
            window.localStorage.setItem(SAVED_USER_ID_KEY, decoded.email.trim());
          }
        }
      } catch {
        // ignore malformed legacy value
      }
      window.localStorage.removeItem(LEGACY_SAVED_CREDENTIALS_KEY);
    }
    return window.localStorage.getItem(SAVED_USER_ID_KEY) || '';
  } catch {
    return '';
  }
}

function persistRememberedEmail(email: string): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.removeItem(LEGACY_SAVED_CREDENTIALS_KEY);
    const trimmed = email.trim();
    if (trimmed) {
      window.localStorage.setItem(SAVED_USER_ID_KEY, trimmed);
    }
  } catch {
    // ignore storage errors
  }
}

function clearRememberedEmail(): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.removeItem(LEGACY_SAVED_CREDENTIALS_KEY);
    window.localStorage.removeItem(SAVED_USER_ID_KEY);
  } catch {
    // ignore
  }
}

function loadInitialUsersSync(): RegisteredUser[] {
  const defaults = createDefaultUnclaimedUsers();
  try {
    if (typeof window === 'undefined' || !window.localStorage) return defaults;
    const saved = window.localStorage.getItem(STORAGE_USERS_KEY);
    if (!saved) {
      window.localStorage.setItem(STORAGE_USERS_KEY, JSON.stringify(defaults));
      return defaults;
    }
    const parsed = JSON.parse(saved);
    if (!Array.isArray(parsed)) return defaults;
    const hasAdmin = parsed.some(
      (u: RegisteredUser) => normalizeEmail(u?.email) === SUPER_ADMIN_EMAIL
    );
    return hasAdmin ? parsed : [defaults[0], ...parsed];
  } catch {
    return defaults;
  }
}

export const LoginPortalView: React.FC = () => {
  const { login, theme, toggleTheme } = useApp();

  const initialEmail = loadRememberedEmail();

  // Mode: 'login' (Sign In), 'register' (Create Viewer Account), or 'claim' (First-Time Password Setup)
  const [authMode, setAuthMode] = useState<'login' | 'register' | 'claim'>('login');

  // Login Form States (never stores plaintext password in localStorage)
  const [loginEmail, setLoginEmail] = useState(() => initialEmail);
  const [loginPassword, setLoginPassword] = useState('');
  const [rememberUserId, setRememberUserId] = useState<boolean>(() => Boolean(initialEmail));
  const [hasSavedUserId, setHasSavedUserId] = useState<boolean>(() => Boolean(initialEmail));
  const [showLoginPassword, setShowLoginPassword] = useState(false);
  const [loginError, setLoginError] = useState('');
  const [isSubmittingLogin, setIsSubmittingLogin] = useState(false);

  // First-Time Account Claim (for pre-seeded accounts without an initial password)
  const [claimTargetUser, setClaimTargetUser] = useState<RegisteredUser | null>(null);
  const [claimPassword, setClaimPassword] = useState('');
  const [claimConfirmPassword, setClaimConfirmPassword] = useState('');
  const [showClaimPassword, setShowClaimPassword] = useState(false);
  const [claimError, setClaimError] = useState('');
  const [isClaiming, setIsClaiming] = useState(false);

  // Register Form States (strictly least-privilege Viewer role)
  const [regName, setRegName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regConfirmPassword, setRegConfirmPassword] = useState('');
  const [showRegPassword, setShowRegPassword] = useState(false);
  const [regError, setRegError] = useState('');
  const [isRegistering, setIsRegistering] = useState(false);

  const [registeredUsers, setRegisteredUsers] = useState<RegisteredUser[]>(loadInitialUsersSync);

  // One-time transparent migration: hash any legacy plaintext password stored in localStorage
  useEffect(() => {
    let active = true;
    migrateLegacyRegisteredUsers(registeredUsers).then(({ migrated, changed }) => {
      if (!active) return;
      if (changed) {
        setRegisteredUsers(migrated);
        try {
          localStorage.setItem(STORAGE_USERS_KEY, JSON.stringify(migrated));
        } catch {
          // ignore storage limits
        }
      }
    });
    return () => {
      active = false;
    };
    // Run on initial mount to upgrade any legacy plaintext records
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const persistUsers = (nextUsers: RegisteredUser[]) => {
    setRegisteredUsers(nextUsers);
    try {
      localStorage.setItem(STORAGE_USERS_KEY, JSON.stringify(nextUsers));
    } catch {
      // ignore storage limits
    }
  };

  // 1. Submit Sign In Form
  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError('');

    const trimmedEmail = normalizeEmail(loginEmail);
    if (!trimmedEmail) {
      setLoginError('Please enter your registered Gmail or work email.');
      return;
    }

    setIsSubmittingLogin(true);
    try {
      // Ensure any legacy plaintext user records are converted before checking
      const { migrated, changed } = await migrateLegacyRegisteredUsers(registeredUsers);
      const activeUsers = changed ? migrated : registeredUsers;
      if (changed) {
        persistUsers(activeUsers);
      }

      const foundUser = activeUsers.find((u) => normalizeEmail(u.email) === trimmedEmail);
      if (!foundUser) {
        setLoginError(
          'Invalid email or password. If you are a new user, please click "Register (New Account)".'
        );
        return;
      }

      // First-time unclaimed account: prompt user to set their personal password instead of using hardcoded defaults
      if (foundUser.requiresPasswordSetup || !foundUser.passwordHash) {
        setClaimTargetUser(foundUser);
        setClaimPassword(loginPassword.length >= MIN_PASSWORD_LENGTH ? loginPassword : '');
        setClaimConfirmPassword('');
        setClaimError('');
        setAuthMode('claim');
        return;
      }

      if (!loginPassword) {
        setLoginError('Please enter your password.');
        return;
      }

      let isValid = await verifyPasswordHash(loginPassword, foundUser.passwordHash);
      if (!isValid && loginPassword.trim() !== loginPassword) {
        isValid = await verifyPasswordHash(loginPassword.trim(), foundUser.passwordHash);
      }
      if (!isValid) {
        setLoginError('Invalid email or password. Please verify your credentials and try again.');
        return;
      }

      if (rememberUserId) {
        persistRememberedEmail(foundUser.email);
        setHasSavedUserId(true);
      } else {
        clearRememberedEmail();
        setHasSavedUserId(false);
      }

      login('dashboard', {
        email: foundUser.email,
        name: foundUser.name,
        role: foundUser.role,
      });
    } finally {
      setIsSubmittingLogin(false);
    }
  };

  // 2. Complete First-Time Password Setup for an unclaimed account
  const handleClaimSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setClaimError('');

    if (!claimTargetUser) {
      setAuthMode('login');
      return;
    }

    const pwdStrengthErr = validatePasswordStrength(claimPassword);
    if (pwdStrengthErr) {
      setClaimError(pwdStrengthErr);
      return;
    }

    if (claimPassword !== claimConfirmPassword) {
      setClaimError('Passwords do not match. Please verify both password entries.');
      return;
    }

    setIsClaiming(true);
    try {
      const passwordHash = await hashPassword(claimPassword);
      const updatedUser: RegisteredUser = {
        ...claimTargetUser,
        passwordHash,
        requiresPasswordSetup: false,
        passwordSetExplicitly: true,
        password: undefined,
        isVerified: true,
      };
      delete updatedUser.password;

      const updatedUsers = registeredUsers.map((u) =>
        normalizeEmail(u.email) === normalizeEmail(claimTargetUser.email) ? updatedUser : u
      );
      persistUsers(updatedUsers);

      if (rememberUserId) {
        persistRememberedEmail(updatedUser.email);
        setHasSavedUserId(true);
      }

      login('dashboard', {
        email: updatedUser.email,
        name: updatedUser.name,
        role: updatedUser.role,
      });
    } finally {
      setIsClaiming(false);
    }
  };

  // 3. Register New Account (Least-Privilege Viewer Role, No Account Overwrite)
  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setRegError('');

    const trimmedEmail = normalizeEmail(regEmail);
    const trimmedName = regName.trim();

    if (!trimmedName) {
      setRegError('Please enter your full name or inspector title.');
      return;
    }

    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setRegError('Please enter a valid Gmail or factory work email address.');
      return;
    }

    const pwdStrengthErr = validatePasswordStrength(regPassword);
    if (pwdStrengthErr) {
      setRegError(pwdStrengthErr);
      return;
    }

    if (regPassword !== regConfirmPassword) {
      setRegError('Passwords do not match. Please verify both password entries.');
      return;
    }

    const exists = registeredUsers.some((u) => normalizeEmail(u.email) === trimmedEmail);
    if (exists) {
      setRegError('An account with this email is already registered. Please sign in instead.');
      return;
    }

    setIsRegistering(true);
    try {
      const passwordHash = await hashPassword(regPassword);
      const assignedRole = resolveSelfRegisteredRole();

      const newUser: RegisteredUser = {
        id: `usr-${Date.now()}`,
        name: trimmedName,
        email: trimmedEmail,
        role: assignedRole,
        passwordHash,
        requiresPasswordSetup: false,
        passwordSetExplicitly: true,
        isVerified: true,
        createdAt: new Date().toISOString().split('T')[0],
      };

      persistUsers([...registeredUsers, newUser]);

      if (rememberUserId) {
        persistRememberedEmail(newUser.email);
        setHasSavedUserId(true);
      }

      login('dashboard', {
        email: newUser.email,
        name: newUser.name,
        role: newUser.role,
      });
    } finally {
      setIsRegistering(false);
    }
  };

  return (
    <div className="relative min-h-screen w-full bg-[#07182e] text-white flex flex-col justify-between overflow-hidden font-sans select-none">
      {/* Background Graphic Elements */}
      <div className="absolute inset-0 pointer-events-none z-0">
        <div
          className="absolute right-0 top-0 bottom-0 w-full lg:w-3/5 bg-cover bg-center opacity-20 mix-blend-luminosity"
          style={{
            backgroundImage: `url('https://images.unsplash.com/photo-1558769132-cb1aea458c5e?q=55&w=800&auto=format&fit=crop')`,
            backgroundPosition: 'center',
          }}
        />

        <div className="absolute inset-0 bg-gradient-to-r from-[#07182e] via-[#07182e]/95 to-[#07182e]/50" />

        <svg
          className="absolute top-0 right-0 w-96 h-96 opacity-90 transform translate-x-12 -translate-y-12"
          viewBox="0 0 400 400"
          fill="none"
        >
          <path d="M 50 0 C 150 150 250 150 400 350 L 400 0 Z" fill="url(#greenGradientTop)" opacity="0.85" />
          <path d="M 120 0 C 200 120 280 160 400 300 L 400 0 Z" fill="url(#blueGradientTop)" opacity="0.6" />
          <defs>
            <linearGradient id="greenGradientTop" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#84cc16" />
              <stop offset="100%" stopColor="#10b981" />
            </linearGradient>
            <linearGradient id="blueGradientTop" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#0284c7" />
              <stop offset="100%" stopColor="#1e3a8a" />
            </linearGradient>
          </defs>
        </svg>

        <svg className="absolute bottom-0 left-0 right-0 w-full h-32 md:h-44" viewBox="0 0 1440 180" preserveAspectRatio="none" fill="none">
          <path d="M 0 140 C 350 40 700 200 1100 80 C 1250 30 1380 70 1440 100 L 1440 180 L 0 180 Z" fill="#061224" opacity="0.95" />
          <path d="M 0 155 C 380 70 750 190 1150 70 C 1300 20 1400 40 1440 50" stroke="#84cc16" strokeWidth="3.5" strokeLinecap="round" />
          <path d="M 0 165 C 360 85 720 205 1120 85 C 1270 35 1370 55 1440 65" stroke="#1d4ed8" strokeWidth="2.5" strokeLinecap="round" />
        </svg>
      </div>

      {/* Top Header */}
      <header className="relative z-10 px-6 sm:px-12 pt-6 sm:pt-8 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-slate-900/90 border border-slate-700/80 flex items-center justify-center p-1.5 shadow-md shrink-0">
            <svg viewBox="0 0 40 40" className="w-full h-full" fill="none">
              <path d="M 12 28 C 12 18 20 12 28 12 C 24 18 20 22 12 28 Z" fill="#84cc16" />
              <path d="M 28 12 C 28 22 20 28 12 28 C 16 22 20 18 28 12 Z" fill="#94a3b8" />
              <path d="M 16 24 C 20 20 24 16 26 14" stroke="#ffffff" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
          </div>

          <div>
            <h1 className="text-sm sm:text-base font-black tracking-wider text-white uppercase leading-none">
              NORTHERN FASHIONS LTD.
            </h1>
            <p className="text-[11px] font-medium text-slate-300 mt-1">
              OQL: Analysis
            </p>
          </div>
        </div>

        <button
          onClick={toggleTheme}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800/80 hover:bg-slate-700/80 border border-slate-700 text-xs font-semibold text-slate-200 transition-colors cursor-pointer shadow-xs"
        >
          {theme === 'dark' ? <Sun className="w-3.5 h-3.5 text-amber-400" /> : <Moon className="w-3.5 h-3.5 text-sky-400" />}
          <span>{theme === 'dark' ? 'Day Mode' : 'Night Mode'}</span>
        </button>
      </header>

      {/* Main Container */}
      <main className="relative z-10 flex-1 flex flex-col lg:flex-row items-center justify-center px-6 sm:px-12 py-6 gap-8 lg:gap-16 max-w-7xl mx-auto w-full">
        {/* Left Presentation Column */}
        <div className="w-full lg:w-1/2 space-y-5 text-left">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-slate-800/80 border border-slate-700 text-xs font-bold text-lime-400 backdrop-blur-md">
            <span className="w-2 h-2 rounded-full bg-lime-400 animate-pulse" />
            BESTSELLER OQL Compliance &bull; Observed Quality Level
          </div>

          <div>
            <h2 className="text-3xl sm:text-5xl lg:text-6xl font-black tracking-tight text-white leading-none">
              OQL: Analysis
            </h2>
            <h3 className="text-2xl sm:text-3xl lg:text-4xl font-extrabold tracking-tight text-lime-400 leading-tight mt-1.5">
              (Garments Quality)
            </h3>
            <p className="text-sm sm:text-base text-slate-300 font-medium max-w-lg mt-4 leading-relaxed">
              Automated PDF inspection report data extraction, Observed Quality Level (OQL) calculations, 23 master defect classifications, and CAPA compliance for Northern Fashions Ltd.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
            <div className="bg-slate-900/60 backdrop-blur-md border border-slate-800 rounded-xl p-3.5 space-y-1">
              <div className="text-lime-400 font-bold text-xs flex items-center gap-1.5">
                <TrendingDown className="w-3.5 h-3.5" />
                <span>OQL Compliance</span>
              </div>
              <p className="text-[11px] text-slate-400">
                Formula: (Major + Minor &divide; Inspected) &times; 100 with 4.5% target
              </p>
            </div>

            <div className="bg-slate-900/60 backdrop-blur-md border border-slate-800 rounded-xl p-3.5 space-y-1">
              <div className="text-sky-400 font-bold text-xs flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5" />
                <span>23 Master Defect Groups</span>
              </div>
              <p className="text-[11px] text-slate-400">
                Fabric, Cleanliness, Shading, Embroidery &amp; parallel charts
              </p>
            </div>

            <div className="bg-slate-900/60 backdrop-blur-md border border-slate-800 rounded-xl p-3.5 space-y-1">
              <div className="text-emerald-400 font-bold text-xs flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>RCA &amp; CAPA</span>
              </div>
              <p className="text-[11px] text-slate-400">
                5-Why root cause analysis and dashboard push toggle
              </p>
            </div>
          </div>
        </div>

        {/* Right Floating Authentication Card */}
        <div className="w-full max-w-[450px] shrink-0">
          <div className="bg-white text-slate-800 rounded-3xl shadow-2xl p-6 sm:p-8 border border-slate-100 relative">
            {/* Header / Brand Identity */}
            <div className="flex flex-col items-center text-center">
              <div className="w-10 h-10 mb-2 flex items-center justify-center">
                <svg viewBox="0 0 40 40" className="w-full h-full" fill="none">
                  <path d="M 12 28 C 12 18 20 12 28 12 C 24 18 20 22 12 28 Z" fill="#15803d" />
                  <path d="M 28 12 C 28 22 20 28 12 28 C 16 22 20 18 28 12 Z" fill="#475569" />
                  <path d="M 16 24 C 20 20 24 16 26 14" stroke="#ffffff" strokeWidth="1.5" strokeLinecap="round" />
                </svg>
              </div>

              <h3 className="text-base sm:text-lg font-black text-slate-900 tracking-wider uppercase">
                NORTHERN FASHIONS LTD.
              </h3>
              <p className="text-[11px] font-bold text-slate-600 mt-0.5">
                OQL: Analysis
              </p>
            </div>

            {/* VIEW A: SIGN IN (PASSWORD VERIFIED) */}
            {authMode === 'login' && (
              <div className="mt-5 space-y-3.5 text-left">
                <form onSubmit={handleLoginSubmit} method="post" action="#" className="space-y-3.5">
                  <div>
                    <label htmlFor="login-email-input" className="block text-[10px] font-bold text-slate-700 uppercase tracking-wider mb-1">
                      EMAIL OR USER ID *
                    </label>
                    <div className="relative flex items-center">
                      <User className="w-4 h-4 text-slate-400 absolute left-3.5 pointer-events-none" />
                      <input
                        id="login-email-input"
                        name="username"
                        type="text"
                        value={loginEmail}
                        onChange={(e) => setLoginEmail(e.target.value)}
                        required
                        autoComplete="username"
                        placeholder=""
                        className="w-full pl-10 pr-3.5 py-2.5 bg-white border border-slate-300 rounded-xl text-xs font-semibold text-slate-900 focus:outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/20 transition-all placeholder:text-slate-400"
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="login-password-input" className="block text-[10px] font-bold text-slate-700 uppercase tracking-wider mb-1">
                      PASSWORD *
                    </label>
                    <div className="relative flex items-center">
                      <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 pointer-events-none" />
                      <input
                        id="login-password-input"
                        name="password"
                        type={showLoginPassword ? 'text' : 'password'}
                        value={loginPassword}
                        onChange={(e) => setLoginPassword(e.target.value)}
                        required
                        autoComplete="current-password"
                        placeholder="Enter your password"
                        className="w-full pl-10 pr-10 py-2.5 bg-white border border-slate-300 rounded-xl text-xs font-semibold text-slate-900 focus:outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/20 transition-all placeholder:text-slate-400"
                      />
                      <button
                        type="button"
                        onClick={() => setShowLoginPassword(!showLoginPassword)}
                        className="absolute right-3 text-slate-400 hover:text-slate-600 p-1 cursor-pointer"
                        aria-label={showLoginPassword ? 'Hide password' : 'Show password'}
                      >
                        {showLoginPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <label className="inline-flex items-center gap-2 text-slate-700 font-semibold cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={rememberUserId}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setRememberUserId(checked);
                          if (!checked) {
                            clearRememberedEmail();
                            setHasSavedUserId(false);
                          }
                        }}
                        className="w-3.5 h-3.5 rounded border-slate-300 accent-emerald-600 cursor-pointer"
                      />
                      <span>Remember User ID</span>
                    </label>

                    {hasSavedUserId && (
                      <button
                        type="button"
                        onClick={() => {
                          clearRememberedEmail();
                          setHasSavedUserId(false);
                          setRememberUserId(false);
                          setLoginEmail('');
                          setLoginPassword('');
                        }}
                        className="text-[10px] font-bold text-rose-600 hover:underline cursor-pointer"
                      >
                        Clear Saved ID
                      </button>
                    )}
                  </div>

                  {loginError && (
                    <p className="text-[11px] text-rose-600 font-semibold flex items-center gap-1">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>{loginError}</span>
                    </p>
                  )}

                  <button
                    type="submit"
                    disabled={isSubmittingLogin}
                    className="w-full py-2.5 rounded-xl bg-[#059669] hover:bg-[#047857] active:bg-[#065f46] text-white font-bold text-xs shadow-md shadow-emerald-700/20 flex items-center justify-center gap-2 transition-all cursor-pointer mt-1 disabled:opacity-75"
                  >
                    <LogIn className="w-3.5 h-3.5" />
                    <span>{isSubmittingLogin ? 'Verifying...' : 'Sign In to Workspace'}</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </form>
              </div>
            )}

            {/* VIEW B: FIRST-TIME ACCOUNT PASSWORD SETUP */}
            {authMode === 'claim' && claimTargetUser && (
              <div className="mt-5 space-y-3.5 text-left">
                <div className="p-3 rounded-xl bg-sky-50 border border-sky-200 text-xs text-sky-900 space-y-1">
                  <div className="flex items-center gap-1.5 font-bold text-sky-800">
                    <KeyRound className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                    <span>One-Time Password Setup</span>
                  </div>
                  <p className="text-[11px] text-sky-700 leading-snug">
                    Confirm or set your personal password (minimum {MIN_PASSWORD_LENGTH} characters) for{' '}
                    <strong className="font-bold">{claimTargetUser.email}</strong> ({claimTargetUser.role}).
                  </p>
                </div>

                <form onSubmit={handleClaimSubmit} className="space-y-3">
                  <div>
                    <label className="block text-[10px] font-bold text-slate-700 uppercase tracking-wider mb-1">
                      NEW PASSWORD *
                    </label>
                    <div className="relative flex items-center">
                      <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 pointer-events-none" />
                      <input
                        type={showClaimPassword ? 'text' : 'password'}
                        value={claimPassword}
                        onChange={(e) => setClaimPassword(e.target.value)}
                        required
                        minLength={MIN_PASSWORD_LENGTH}
                        autoComplete="new-password"
                        placeholder={`At least ${MIN_PASSWORD_LENGTH} characters`}
                        className="w-full pl-10 pr-10 py-2.5 bg-white border border-slate-300 rounded-xl text-xs font-semibold text-slate-900 focus:outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/20"
                      />
                      <button
                        type="button"
                        onClick={() => setShowClaimPassword(!showClaimPassword)}
                        className="absolute right-3 text-slate-400 hover:text-slate-600 p-1 cursor-pointer"
                        aria-label={showClaimPassword ? 'Hide password' : 'Show password'}
                      >
                        {showClaimPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[10px] font-bold text-slate-700 uppercase tracking-wider mb-1">
                      CONFIRM PASSWORD *
                    </label>
                    <input
                      type={showClaimPassword ? 'text' : 'password'}
                      value={claimConfirmPassword}
                      onChange={(e) => setClaimConfirmPassword(e.target.value)}
                      required
                      minLength={MIN_PASSWORD_LENGTH}
                      autoComplete="new-password"
                      placeholder="Repeat password"
                      className="w-full px-3.5 py-2.5 bg-white border border-slate-300 rounded-xl text-xs font-semibold text-slate-900 focus:outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/20"
                    />
                  </div>

                  {claimError && (
                    <p className="text-[11px] text-rose-600 font-semibold flex items-center gap-1">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>{claimError}</span>
                    </p>
                  )}

                  <button
                    type="submit"
                    disabled={isClaiming}
                    className="w-full py-2.5 rounded-xl bg-[#059669] hover:bg-[#047857] text-white font-bold text-xs shadow-md shadow-emerald-700/20 flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-75"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>{isClaiming ? 'Securing Account...' : 'Set Password & Sign In'}</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setAuthMode('login');
                      setClaimTargetUser(null);
                      setClaimError('');
                    }}
                    className="w-full text-center text-[11px] font-bold text-slate-600 hover:underline cursor-pointer"
                  >
                    &larr; Back to Sign In
                  </button>
                </form>
              </div>
            )}

            {/* VIEW C: REGISTER NEW VIEWER ACCOUNT (LEAST PRIVILEGE) */}
            {authMode === 'register' && (
              <div className="mt-5 space-y-3 text-left">
                <form onSubmit={handleRegisterSubmit} className="space-y-2.5">
                  <div>
                    <label className="block text-[10px] font-bold text-slate-700 uppercase tracking-wider mb-0.5">
                      FULL NAME *
                    </label>
                    <input
                      type="text"
                      value={regName}
                      onChange={(e) => setRegName(e.target.value)}
                      required
                      placeholder="e.g. Quality Reviewer"
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-semibold text-slate-900 focus:outline-none focus:border-emerald-600"
                    />
                  </div>

                  <div>
                    <label className="block text-[10px] font-bold text-slate-700 uppercase tracking-wider mb-0.5">
                      GMAIL / WORK EMAIL *
                    </label>
                    <input
                      type="email"
                      value={regEmail}
                      onChange={(e) => setRegEmail(e.target.value)}
                      required
                      placeholder="e.g. reviewer@gmail.com"
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-semibold text-slate-900 focus:outline-none focus:border-emerald-600"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] font-bold text-slate-700 uppercase tracking-wider mb-0.5">
                        PASSWORD *
                      </label>
                      <div className="relative flex items-center">
                        <input
                          type={showRegPassword ? 'text' : 'password'}
                          value={regPassword}
                          onChange={(e) => setRegPassword(e.target.value)}
                          required
                          minLength={MIN_PASSWORD_LENGTH}
                          autoComplete="new-password"
                          placeholder={`Min ${MIN_PASSWORD_LENGTH} chars`}
                          className="w-full pl-2.5 pr-8 py-2 bg-white border border-slate-300 rounded-xl text-xs font-semibold text-slate-900 focus:outline-none focus:border-emerald-600"
                        />
                        <button
                          type="button"
                          onClick={() => setShowRegPassword(!showRegPassword)}
                          className="absolute right-2 text-slate-400 p-1 cursor-pointer"
                          aria-label={showRegPassword ? 'Hide password' : 'Show password'}
                        >
                          {showRegPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold text-slate-700 uppercase tracking-wider mb-0.5">
                        CONFIRM *
                      </label>
                      <input
                        type={showRegPassword ? 'text' : 'password'}
                        value={regConfirmPassword}
                        onChange={(e) => setRegConfirmPassword(e.target.value)}
                        required
                        minLength={MIN_PASSWORD_LENGTH}
                        autoComplete="new-password"
                        placeholder="Repeat password"
                        className="w-full px-2.5 py-2 bg-white border border-slate-300 rounded-xl text-xs font-semibold text-slate-900 focus:outline-none focus:border-emerald-600"
                      />
                    </div>
                  </div>

                  <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-[11px] text-slate-600 flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-700">Assigned Role:</span>
                    <span className="font-bold text-sky-700">Viewer (Read-Only Reports)</span>
                  </div>

                  {regError && (
                    <p className="text-[11px] text-rose-600 font-semibold flex items-center gap-1">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>{regError}</span>
                    </p>
                  )}

                  <button
                    type="submit"
                    disabled={isRegistering}
                    className="w-full py-2.5 rounded-xl bg-sky-600 hover:bg-sky-700 active:bg-sky-800 text-white font-bold text-xs shadow-md shadow-sky-700/20 flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-75"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    <span>{isRegistering ? 'Creating Account...' : 'Create Account & Sign In'}</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </form>
              </div>
            )}

            {/* BOTTOM SWITCHER: Sign In vs Register */}
            <div className="mt-5 pt-3.5 border-t border-slate-100 space-y-3">
              <div className="grid grid-cols-2 p-1 bg-slate-100 rounded-xl text-xs font-bold">
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode('login');
                    setLoginError('');
                    setClaimError('');
                  }}
                  className={`py-2 rounded-lg flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                    authMode !== 'register'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  <LogIn className="w-3.5 h-3.5" />
                  <span>Sign In (Login)</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setAuthMode('register');
                    setRegError('');
                  }}
                  className={`py-2 rounded-lg flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                    authMode === 'register'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>Register (New Account)</span>
                </button>
              </div>

              {/* Session Footer */}
              <div className="flex items-center justify-center gap-1.5 text-[11px] text-slate-500 font-medium pt-1">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span>Encrypted Password Verification &bull; Auto-Locks on Close</span>
              </div>
            </div>
          </div>
        </div>
      </main>

      {/* Bottom Footer Info */}
      <footer className="relative z-10 px-6 sm:px-12 pb-6 flex flex-col sm:flex-row items-center justify-between gap-2 text-[11px] text-slate-400">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-emerald-500" />
          <span className="font-semibold text-slate-300">
            NORTHERN FASHIONS LTD. &bull; OQL: Analysis
          </span>
        </div>
        <div>
          <span>&copy; 2026 Northern Fashions Ltd. All Rights Reserved.</span>
        </div>
      </footer>
    </div>
  );
};
