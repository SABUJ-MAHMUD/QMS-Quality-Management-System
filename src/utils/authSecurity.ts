import { AdminRequestStatus, RegisteredUser, UserRole } from '../types';

export const SUPER_ADMIN_EMAIL = 'quality.engineer.bd@gmail.com';
export const MIN_PASSWORD_LENGTH = 4;
export const VALID_USER_ROLES: readonly UserRole[] = [
  'Admin',
  'QMS Manager',
  'QMS Executive',
  'Viewer',
];

const PBKDF2_ITERATIONS = 100_000;
const HASH_PREFIX_WEBCRYPTO = 'pbkdf2_sha256';
const HASH_PREFIX_FALLBACK = 'iter_sha256_v1';

export function normalizeEmail(email: string): string {
  return String(email || '').trim().toLowerCase();
}

export function isValidUserRole(role: unknown): role is UserRole {
  return typeof role === 'string' && (VALID_USER_ROLES as readonly string[]).includes(role);
}

/**
 * Enforces least-privilege role assignment during public self-registration.
 * Public visitors cannot self-assign Admin privileges without Super Admin approval.
 */
export function resolveSelfRegisteredRole(): UserRole {
  return 'Viewer';
}

export function resolveRegistrationAssignment(
  selectedRole: UserRole,
  email?: string
): {
  requestedRole: UserRole;
  effectiveRole: UserRole;
  adminRequestStatus: AdminRequestStatus;
  requiresSuperAdminNotification: boolean;
} {
  const normalized = normalizeEmail(email || '');
  if (normalized === SUPER_ADMIN_EMAIL) {
    return {
      requestedRole: 'Admin',
      effectiveRole: 'Admin',
      adminRequestStatus: 'approved',
      requiresSuperAdminNotification: false,
    };
  }

  if (selectedRole === 'Admin') {
    return {
      requestedRole: 'Admin',
      effectiveRole: 'Viewer',
      adminRequestStatus: 'pending',
      requiresSuperAdminNotification: true,
    };
  }

  const safeNonAdminRole: UserRole =
    selectedRole === 'QMS Manager' || selectedRole === 'QMS Executive'
      ? selectedRole
      : 'Viewer';

  return {
    requestedRole: safeNonAdminRole,
    effectiveRole: safeNonAdminRole,
    adminRequestStatus: 'none',
    requiresSuperAdminNotification: false,
  };
}

export function resolveEffectiveAccountRole(user: {
  email?: string;
  role?: string;
  grantedBy?: string;
}): UserRole {
  const email = normalizeEmail(user?.email || '');
  if (email === SUPER_ADMIN_EMAIL) return 'Admin';
  if (user?.role === 'Admin' && normalizeEmail(user?.grantedBy || '') === SUPER_ADMIN_EMAIL) {
    return 'Admin';
  }
  if (user?.role === 'QMS Manager') return 'QMS Manager';
  if (user?.role === 'QMS Executive') return 'QMS Executive';
  return 'Viewer';
}

export function shouldNotifySuperAdminOnLogin(user: {
  email?: string;
  role?: string;
  requestedRole?: string;
  adminRequestStatus?: string;
}): boolean {
  const email = normalizeEmail(user?.email || '');
  if (!email || email === SUPER_ADMIN_EMAIL) return false;
  if (user?.role === 'Admin') return true;
  if (user?.requestedRole === 'Admin' && user?.adminRequestStatus === 'pending') return true;
  if (user?.adminRequestStatus === 'pending') return true;
  return false;
}

export function detectUserPlatform(): 'Mobile' | 'Desktop' {
  if (typeof navigator === 'undefined') return 'Desktop';
  const ua = navigator.userAgent || '';
  return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua)
    ? 'Mobile'
    : 'Desktop';
}

export function detectDeviceInfo(): string {
  if (typeof navigator === 'undefined') return 'Desktop • Web';
  const ua = navigator.userAgent || '';
  let os = 'Desktop';
  if (/Android/i.test(ua)) os = 'Android';
  else if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
  else if (/Windows/i.test(ua)) os = 'Windows';
  else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
  else if (/Linux/i.test(ua)) os = 'Linux';

  let browser = 'Browser';
  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/OPR\//i.test(ua) || /Opera/i.test(ua)) browser = 'Opera';
  else if (/Chrome\//i.test(ua) && !/Edg\//i.test(ua)) browser = 'Chrome';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';
  else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browser = 'Safari';

  return `${os} • ${browser}`.slice(0, 80);
}

export function detectAppHost(): string {
  if (typeof window === 'undefined' || !window.location?.hostname) return 'web-app';
  return String(window.location.hostname).trim().slice(0, 128) || 'web-app';
}

export const ONLINE_PRESENCE_WINDOW_MS = 10 * 60 * 1000;

export function isLegacyUnclaimedDemoUser(user: {
  id?: string;
  email?: string;
  passwordSetExplicitly?: boolean;
}): boolean {
  const email = normalizeEmail(user?.email || '');
  const isLegacyDemoAccount =
    user?.id === 'usr-demo-manager' || email === 'salah.uddin@nflbd.com';
  return isLegacyDemoAccount && user?.passwordSetExplicitly !== true;
}

export function isUserOnlineNow(
  user: {
    lastSeenAt?: string;
    lastLoginAt?: string;
    sessionActive?: boolean;
  },
  nowMs: number = Date.now()
): boolean {
  if (user?.sessionActive === false) return false;
  const candidate = String(user?.lastSeenAt || user?.lastLoginAt || '').trim();
  // Require an actual ISO timestamp with time component so legacy YYYY-MM-DD seed dates never appear online
  if (!candidate || candidate.length <= 10) return false;
  const parsedMs = Date.parse(candidate);
  if (!Number.isFinite(parsedMs)) return false;
  return nowMs - parsedMs >= -60_000 && nowMs - parsedMs <= ONLINE_PRESENCE_WINDOW_MS;
}

export function shouldBlockDeletedLocalAccount(input: {
  email: string;
  remoteStatus: 'found' | 'not_found' | 'unavailable';
  localUserSyncedToCloud?: boolean;
}): boolean {
  const email = normalizeEmail(input.email);
  if (!email || email === SUPER_ADMIN_EMAIL) return false;
  return input.remoteStatus === 'not_found' && input.localUserSyncedToCloud === true;
}

export function mergeRemotePasswordHash(input: {
  localHash?: string;
  localSyncedToCloud?: boolean;
  remoteHash?: string;
  remotePasswordSetExplicitly?: boolean;
}): string | undefined {
  if (
    input.remotePasswordSetExplicitly &&
    input.remoteHash &&
    (input.localSyncedToCloud || !input.localHash)
  ) {
    return input.remoteHash;
  }
  return input.localHash || input.remoteHash;
}

export function stripSensitiveUserFields<
  T extends { passwordHash?: string; rememberTokenHash?: string; password?: string },
>(user: T): Omit<T, 'passwordHash' | 'rememberTokenHash' | 'password'> {
  const copy = { ...user };
  delete copy.passwordHash;
  delete copy.rememberTokenHash;
  delete copy.password;
  return copy;
}

export function validatePasswordStrength(password: string): string | null {
  const trimmed = String(password || '');
  if (trimmed.length < MIN_PASSWORD_LENGTH) {
    return `Password must be at least ${MIN_PASSWORD_LENGTH} characters long.`;
  }
  return null;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim();
  const len = Math.floor(clean.length / 2);
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16) || 0;
  }
  return out;
}

function getRandomSaltBytes(length: number = 16): Uint8Array {
  const bytes = new Uint8Array(length);
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
    return bytes;
  }
  for (let i = 0; i < length; i++) {
    bytes[i] = Math.floor(Math.random() * 256);
  }
  return bytes;
}

/**
 * Constant-time string equality to avoid short-circuit timing leaks.
 */
export function constantTimeEqual(a: string, b: string): boolean {
  const lenA = a.length;
  const lenB = b.length;
  const maxLen = Math.max(lenA, lenB);
  let diff = lenA ^ lenB;
  for (let i = 0; i < maxLen; i++) {
    const ca = i < lenA ? a.charCodeAt(i) : 0;
    const cb = i < lenB ? b.charCodeAt(i) : 0;
    diff |= ca ^ cb;
  }
  return diff === 0;
}

/**
 * Pure TypeScript SHA-256 for non-HTTPS LAN environments where SubtleCrypto is unavailable.
 */
function sha256Bytes(messageBytes: Uint8Array): Uint8Array {
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);
  const H = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);

  const bitLen = messageBytes.length * 8;
  const paddedLen = Math.ceil((messageBytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(messageBytes);
  padded[messageBytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  const W = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      W[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(W[i - 15], 7) ^ rotr(W[i - 15], 18) ^ (W[i - 15] >>> 3);
      const s1 = rotr(W[i - 2], 17) ^ rotr(W[i - 2], 19) ^ (W[i - 2] >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
    }

    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[i] + W[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    H[0] = (H[0] + a) >>> 0;
    H[1] = (H[1] + b) >>> 0;
    H[2] = (H[2] + c) >>> 0;
    H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0;
    H[5] = (H[5] + f) >>> 0;
    H[6] = (H[6] + g) >>> 0;
    H[7] = (H[7] + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) {
    outView.setUint32(i * 4, H[i], false);
  }
  return out;
}

function encodeUtf8(str: string): Uint8Array {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(str);
  }
  const encoded = unescape(encodeURIComponent(str));
  const out = new Uint8Array(encoded.length);
  for (let i = 0; i < encoded.length; i++) out[i] = encoded.charCodeAt(i);
  return out;
}

function fallbackIteratedHash(password: string, salt: Uint8Array, iterations: number = 10_000): string {
  const pwdBytes = encodeUtf8(password);
  let state = new Uint8Array(salt.length + pwdBytes.length);
  state.set(salt, 0);
  state.set(pwdBytes, salt.length);
  let digest = sha256Bytes(state);
  for (let i = 1; i < iterations; i++) {
    const next = new Uint8Array(digest.length + salt.length);
    next.set(digest, 0);
    next.set(salt, digest.length);
    digest = sha256Bytes(next);
  }
  return bytesToHex(digest);
}

async function deriveSubtlePbkdf2(password: string, salt: Uint8Array, iterations: number): Promise<string | null> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return null;
  try {
    const keyMaterial = await subtle.importKey(
      'raw',
      encodeUtf8(password) as BufferSource,
      { name: 'PBKDF2' },
      false,
      ['deriveBits']
    );
    const derivedBits = await subtle.deriveBits(
      {
        name: 'PBKDF2',
        salt: salt as BufferSource,
        iterations,
        hash: 'SHA-256',
      },
      keyMaterial,
      256
    );
    return bytesToHex(new Uint8Array(derivedBits));
  } catch {
    return null;
  }
}

export async function hashPassword(password: string): Promise<string> {
  const salt = getRandomSaltBytes(16);
  const saltHex = bytesToHex(salt);
  const pbkdf2Hex = await deriveSubtlePbkdf2(password, salt, PBKDF2_ITERATIONS);
  if (pbkdf2Hex) {
    return `${HASH_PREFIX_WEBCRYPTO}$${PBKDF2_ITERATIONS}$${saltHex}$${pbkdf2Hex}`;
  }
  const fallbackHex = fallbackIteratedHash(password, salt, 10_000);
  return `${HASH_PREFIX_FALLBACK}$10000$${saltHex}$${fallbackHex}`;
}

export async function verifyPasswordHash(password: string, storedHash: string | undefined): Promise<boolean> {
  if (!storedHash || typeof storedHash !== 'string') return false;
  const parts = storedHash.split('$');
  if (parts.length !== 4) return false;
  const [scheme, iterStr, saltHex, expectedHex] = parts;
  const iterations = parseInt(iterStr, 10);
  if (!Number.isFinite(iterations) || iterations < 1000 || !saltHex || !expectedHex) {
    return false;
  }

  const salt = hexToBytes(saltHex);
  if (scheme === HASH_PREFIX_WEBCRYPTO) {
    const computed = await deriveSubtlePbkdf2(password, salt, iterations);
    if (!computed) return false;
    return constantTimeEqual(computed, expectedHex);
  }
  if (scheme === HASH_PREFIX_FALLBACK) {
    const computed = fallbackIteratedHash(password, salt, Math.min(iterations, 50_000));
    return constantTimeEqual(computed, expectedHex);
  }
  return false;
}

export function emailToUserDocId(email: string): string {
  const clean = normalizeEmail(email);
  return `u_${bytesToHex(sha256Bytes(encodeUtf8(clean))).slice(0, 40)}`;
}

export function generateRememberToken(): string {
  return bytesToHex(getRandomSaltBytes(32));
}

export function hashRememberToken(token: string): string {
  const clean = String(token || '').trim();
  if (!clean) return '';
  return `sha256$${bytesToHex(sha256Bytes(encodeUtf8(clean)))}`;
}

export function verifyRememberToken(token: string | undefined, storedHash: string | undefined): boolean {
  if (!token || !storedHash) return false;
  const computed = hashRememberToken(token);
  if (!computed) return false;
  return constantTimeEqual(computed, storedHash);
}

export function createDefaultUnclaimedUsers(): RegisteredUser[] {
  return [
    {
      id: 'usr-admin-super',
      name: 'Quality Lead Admin',
      email: SUPER_ADMIN_EMAIL,
      role: 'Admin',
      requiresPasswordSetup: true,
      isVerified: true,
      createdAt: '2026-11-12',
    },
  ];
}

const SEEDED_LEGACY_IDS = new Set(['usr-admin-super', 'usr-demo-manager']);

/**
 * Strips any legacy plaintext `password` fields from stored users and converts them to salted password hashes.
 * Pre-seeded accounts whose hash came only from the legacy default seed (not explicitly set by the user)
 * are moved to one-time password setup so existing users are never locked out by legacy default hashes.
 */
export async function migrateLegacyRegisteredUsers(users: RegisteredUser[]): Promise<{
  migrated: RegisteredUser[];
  changed: boolean;
}> {
  let changed = false;
  const out: RegisteredUser[] = [];

  for (const user of users) {
    if (!user || typeof user.email !== 'string') continue;
    const normalizedEmail = normalizeEmail(user.email);

    // Drop legacy unclaimed non-admin demo seed so shared link users cannot claim QMS Manager
    if (
      (user.id === 'usr-demo-manager' || normalizedEmail === 'salah.uddin@nflbd.com') &&
      user.passwordSetExplicitly !== true
    ) {
      changed = true;
      continue;
    }

    const validRole: UserRole = resolveEffectiveAccountRole({
      email: normalizedEmail,
      role: user.role,
      grantedBy: user.grantedBy,
    });
    if (user.role !== validRole) {
      changed = true;
    }

    const isSeededPreconfiguredAccount =
      SEEDED_LEGACY_IDS.has(user.id) ||
      normalizedEmail === SUPER_ADMIN_EMAIL;

    const copy: RegisteredUser = {
      id: user.id || `usr-${Date.now()}`,
      name: user.name || 'QMS User',
      email: normalizedEmail,
      role: validRole,
      requestedRole: user.requestedRole,
      adminRequestStatus: user.adminRequestStatus,
      passwordHash: user.passwordHash,
      requiresPasswordSetup: user.requiresPasswordSetup,
      passwordSetExplicitly: user.passwordSetExplicitly === true ? true : undefined,
      grantedBy: user.grantedBy,
      platform: user.platform,
      deviceInfo: user.deviceInfo,
      appHost: user.appHost,
      loginCount: user.loginCount,
      lastLoginAt: user.lastLoginAt,
      updatedAt: user.updatedAt,
      rememberTokenHash: user.rememberTokenHash,
      isVerified: Boolean(user.isVerified),
      createdAt: user.createdAt || new Date().toISOString().split('T')[0],
    };

    if (typeof user.password === 'string' && user.password.length > 0) {
      if (isSeededPreconfiguredAccount && user.passwordSetExplicitly !== true) {
        delete copy.passwordHash;
        copy.requiresPasswordSetup = true;
        delete copy.passwordSetExplicitly;
      } else {
        if (!copy.passwordHash) {
          copy.passwordHash = await hashPassword(user.password);
        }
        copy.requiresPasswordSetup = false;
        copy.passwordSetExplicitly = true;
      }
      changed = true;
    } else if (isSeededPreconfiguredAccount && user.passwordSetExplicitly !== true) {
      if (copy.passwordHash || !copy.requiresPasswordSetup) {
        delete copy.passwordHash;
        copy.requiresPasswordSetup = true;
        changed = true;
      }
    } else if (copy.passwordHash && copy.passwordSetExplicitly !== true) {
      copy.passwordSetExplicitly = true;
      changed = true;
    } else if (!copy.passwordHash && !copy.requiresPasswordSetup) {
      copy.requiresPasswordSetup = true;
      changed = true;
    }

    if (user.password !== undefined) {
      changed = true;
    }

    out.push(copy);
  }

  const hasAdmin = out.some((u) => normalizeEmail(u.email) === SUPER_ADMIN_EMAIL);
  if (!hasAdmin) {
    out.unshift(createDefaultUnclaimedUsers()[0]);
    changed = true;
  }

  return { migrated: out, changed };
}
