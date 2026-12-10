import { RegisteredUser } from '../types';
import {
  normalizeEmail,
  resolveEffectiveAccountRole,
  verifyRememberToken,
} from './authSecurity';

export const STORAGE_USERS_KEY = 'NFL_QMS_REGISTERED_USERS';
export const LEGACY_SAVED_CREDENTIALS_KEY = 'NFL_OQL_SAVED_CREDENTIALS_V1';
export const SAVED_USER_ID_KEY = 'NFL_OQL_SAVED_USER_ID_V2';
export const SAVED_DEVICE_PASS_KEY = 'NFL_OQL_SAVED_DEVICE_PASS_V2';
export const EXPLICIT_LOGOUT_KEY = 'NFL_OQL_EXPLICIT_LOGOUT_V1';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function getDefaultStorage(): StorageLike | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // ignore
  }
  return null;
}

export function loadRememberedEmail(storage: StorageLike | null = getDefaultStorage()): string {
  if (!storage) return '';
  try {
    const legacy = storage.getItem(LEGACY_SAVED_CREDENTIALS_KEY);
    if (legacy) {
      try {
        const decoded = JSON.parse(decodeURIComponent(atob(legacy)));
        if (decoded && typeof decoded.email === 'string' && decoded.email.trim()) {
          storage.setItem(SAVED_USER_ID_KEY, decoded.email.trim());
        }
      } catch {
        // ignore malformed legacy entry
      }
      storage.removeItem(LEGACY_SAVED_CREDENTIALS_KEY);
    }
    return storage.getItem(SAVED_USER_ID_KEY) || '';
  } catch {
    return '';
  }
}

export function loadSavedDeviceToken(
  email: string,
  storage: StorageLike | null = getDefaultStorage()
): string {
  if (!storage) return '';
  const target = normalizeEmail(email);
  if (!target) return '';
  try {
    const raw = storage.getItem(SAVED_DEVICE_PASS_KEY);
    if (!raw) return '';
    const parsed = JSON.parse(raw) as { email?: string; token?: string };
    if (
      parsed &&
      normalizeEmail(parsed.email || '') === target &&
      typeof parsed.token === 'string' &&
      parsed.token.length >= 32
    ) {
      return parsed.token;
    }
  } catch {
    // ignore malformed entry
  }
  return '';
}

export function persistRememberedLogin(
  email: string,
  token: string,
  storage: StorageLike | null = getDefaultStorage()
): void {
  if (!storage) return;
  const cleanEmail = normalizeEmail(email);
  if (!cleanEmail || !token) return;
  try {
    storage.removeItem(LEGACY_SAVED_CREDENTIALS_KEY);
    storage.removeItem(EXPLICIT_LOGOUT_KEY);
    storage.setItem(SAVED_USER_ID_KEY, cleanEmail);
    storage.setItem(SAVED_DEVICE_PASS_KEY, JSON.stringify({ email: cleanEmail, token }));
  } catch {
    // ignore storage errors
  }
}

export function clearRememberedLogin(storage: StorageLike | null = getDefaultStorage()): void {
  if (!storage) return;
  try {
    storage.removeItem(LEGACY_SAVED_CREDENTIALS_KEY);
    storage.removeItem(SAVED_USER_ID_KEY);
    storage.removeItem(SAVED_DEVICE_PASS_KEY);
    storage.removeItem(EXPLICIT_LOGOUT_KEY);
  } catch {
    // ignore
  }
}

export function markExplicitLogout(storage: StorageLike | null = getDefaultStorage()): void {
  if (!storage) return;
  try {
    storage.setItem(EXPLICIT_LOGOUT_KEY, '1');
  } catch {
    // ignore
  }
}

export function clearExplicitLogout(storage: StorageLike | null = getDefaultStorage()): void {
  if (!storage) return;
  try {
    storage.removeItem(EXPLICIT_LOGOUT_KEY);
  } catch {
    // ignore
  }
}

export function wasExplicitLogout(storage: StorageLike | null = getDefaultStorage()): boolean {
  if (!storage) return false;
  try {
    return storage.getItem(EXPLICIT_LOGOUT_KEY) === '1';
  } catch {
    return false;
  }
}

export function tryAutoRestoreRememberedUser(
  storage: StorageLike | null = getDefaultStorage()
): { email: string; name: string; role: RegisteredUser['role'] } | null {
  if (!storage || wasExplicitLogout(storage)) return null;
  const email = normalizeEmail(loadRememberedEmail(storage));
  if (!email) return null;

  const token = loadSavedDeviceToken(email, storage);
  if (!token) return null;

  try {
    const rawUsers = storage.getItem(STORAGE_USERS_KEY);
    if (!rawUsers) return null;
    const users = JSON.parse(rawUsers) as RegisteredUser[];
    if (!Array.isArray(users)) return null;

    const matched = users.find((u) => normalizeEmail(u?.email || '') === email);
    if (!matched || matched.requiresPasswordSetup || !matched.passwordHash) {
      return null;
    }

    if (!verifyRememberToken(token, matched.rememberTokenHash)) {
      return null;
    }

    return {
      email: matched.email,
      name: matched.name || 'QMS User',
      role: resolveEffectiveAccountRole(matched),
    };
  } catch {
    return null;
  }
}
