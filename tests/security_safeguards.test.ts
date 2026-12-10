import test from 'node:test';
import assert from 'node:assert/strict';
import {
  constantTimeEqual,
  createDefaultUnclaimedUsers,
  detectAppHost,
  detectDeviceInfo,
  emailToUserDocId,
  generateRememberToken,
  hashPassword,
  hashRememberToken,
  isLegacyUnclaimedDemoUser,
  isUserOnlineNow,
  isValidUserRole,
  mergeRemotePasswordHash,
  migrateLegacyRegisteredUsers,
  resolveEffectiveAccountRole,
  resolveRegistrationAssignment,
  resolveSelfRegisteredRole,
  shouldBlockDeletedLocalAccount,
  shouldNotifySuperAdminOnLogin,
  stripSensitiveUserFields,
  SUPER_ADMIN_EMAIL,
  validatePasswordStrength,
  verifyPasswordHash,
  verifyRememberToken,
} from '../src/utils/authSecurity.ts';
import {
  clearRememberedLogin,
  EXPLICIT_LOGOUT_KEY,
  LEGACY_SAVED_CREDENTIALS_KEY,
  loadRememberedEmail,
  loadSavedDeviceToken,
  markExplicitLogout,
  persistRememberedLogin,
  SAVED_DEVICE_PASS_KEY,
  SAVED_USER_ID_KEY,
  STORAGE_USERS_KEY,
  StorageLike,
  tryAutoRestoreRememberedUser,
} from '../src/utils/rememberSession.ts';
import {
  escapeHtml,
  sanitizeExportFilename,
  sanitizeReportHtml,
  sanitizeSpreadsheetCell,
} from '../src/utils/exportSecurity.ts';

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => (map.has(key) ? map.get(key)! : null),
    setItem: (key: string, value: string) => {
      map.set(key, String(value));
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
  };
}

test('hashPassword produces salted hash and verifyPasswordHash rejects wrong/empty passwords', async () => {
  const hashA = await hashPassword('GarmentQms#2026');
  const hashB = await hashPassword('GarmentQms#2026');

  assert.notEqual(hashA, hashB);
  assert.ok(!hashA.includes('GarmentQms#2026'));
  assert.equal(await verifyPasswordHash('GarmentQms#2026', hashA), true);
  assert.equal(await verifyPasswordHash('wrong-password', hashA), false);
  assert.equal(await verifyPasswordHash('', hashA), false);
  assert.equal(await verifyPasswordHash('GarmentQms#2026', undefined), false);
});

test('constantTimeEqual accurately distinguishes equal vs differing strings', () => {
  assert.equal(constantTimeEqual('abc123', 'abc123'), true);
  assert.equal(constantTimeEqual('abc123', 'abc124'), false);
  assert.equal(constantTimeEqual('abc123', 'abc1234'), false);
});

test('resolveSelfRegisteredRole and resolveEffectiveAccountRole strictly enforce Super Admin delegation', () => {
  assert.equal(resolveSelfRegisteredRole(), 'Viewer');
  assert.equal(isValidUserRole('Admin'), true);
  assert.equal(isValidUserRole('QMS Manager'), true);
  assert.equal(isValidUserRole('QMS Executive'), true);
  assert.equal(isValidUserRole('Viewer'), true);
  assert.equal(isValidUserRole('SuperHacker'), false);
  assert.equal(validatePasswordStrength('123')?.includes('at least 4'), true);
  assert.equal(validatePasswordStrength('1234'), null);

  assert.equal(
    resolveEffectiveAccountRole({ email: 'Quality.Engineer.BD@gmail.com', role: 'Viewer' }),
    'Admin'
  );
  assert.equal(
    resolveEffectiveAccountRole({
      email: 'team@nflbd.com',
      role: 'Admin',
      grantedBy: SUPER_ADMIN_EMAIL,
    }),
    'Admin'
  );
  assert.equal(
    resolveEffectiveAccountRole({
      email: 'team@nflbd.com',
      role: 'Admin',
      grantedBy: 'someone.else@nflbd.com',
    }),
    'Viewer'
  );
  assert.equal(
    resolveEffectiveAccountRole({
      email: 'team@nflbd.com',
      role: 'QMS Manager',
    }),
    'QMS Manager'
  );
  assert.equal(
    resolveEffectiveAccountRole({
      email: 'team@nflbd.com',
      role: 'QMS Executive',
    }),
    'QMS Executive'
  );
});

test('resolveRegistrationAssignment supports all 4 roles and only notifies Super Admin for Admin requests', () => {
  const adminReq = resolveRegistrationAssignment('Admin', 'new.lead@nflbd.com');
  assert.equal(adminReq.requestedRole, 'Admin');
  assert.equal(adminReq.effectiveRole, 'Viewer');
  assert.equal(adminReq.adminRequestStatus, 'pending');
  assert.equal(adminReq.requiresSuperAdminNotification, true);

  const mgrReq = resolveRegistrationAssignment('QMS Manager', 'manager@nflbd.com');
  assert.equal(mgrReq.requestedRole, 'QMS Manager');
  assert.equal(mgrReq.effectiveRole, 'QMS Manager');
  assert.equal(mgrReq.adminRequestStatus, 'none');
  assert.equal(mgrReq.requiresSuperAdminNotification, false);

  const execReq = resolveRegistrationAssignment('QMS Executive', 'exec@nflbd.com');
  assert.equal(execReq.requestedRole, 'QMS Executive');
  assert.equal(execReq.effectiveRole, 'QMS Executive');
  assert.equal(execReq.adminRequestStatus, 'none');
  assert.equal(execReq.requiresSuperAdminNotification, false);

  const viewerReq = resolveRegistrationAssignment('Viewer', 'buyer@nflbd.com');
  assert.equal(viewerReq.requestedRole, 'Viewer');
  assert.equal(viewerReq.effectiveRole, 'Viewer');
  assert.equal(viewerReq.adminRequestStatus, 'none');
  assert.equal(viewerReq.requiresSuperAdminNotification, false);

  const superAdminSelf = resolveRegistrationAssignment('Admin', SUPER_ADMIN_EMAIL);
  assert.equal(superAdminSelf.effectiveRole, 'Admin');
  assert.equal(superAdminSelf.adminRequestStatus, 'approved');
  assert.equal(superAdminSelf.requiresSuperAdminNotification, false);
});

test('shouldNotifySuperAdminOnLogin triggers ONLY for non-Super-Admin Admin logins or pending Admin requests', () => {
  assert.equal(shouldNotifySuperAdminOnLogin({ email: SUPER_ADMIN_EMAIL, role: 'Admin' }), false);
  assert.equal(shouldNotifySuperAdminOnLogin({ email: 'viewer@nflbd.com', role: 'Viewer' }), false);
  assert.equal(shouldNotifySuperAdminOnLogin({ email: 'mgr@nflbd.com', role: 'QMS Manager' }), false);
  assert.equal(shouldNotifySuperAdminOnLogin({ email: 'exec@nflbd.com', role: 'QMS Executive' }), false);

  assert.equal(shouldNotifySuperAdminOnLogin({ email: 'lead@nflbd.com', role: 'Admin' }), true);
  assert.equal(
    shouldNotifySuperAdminOnLogin({
      email: 'pending@nflbd.com',
      role: 'Viewer',
      requestedRole: 'Admin',
      adminRequestStatus: 'pending',
    }),
    true
  );
});

test('detectDeviceInfo and detectAppHost return bounded non-empty strings safely outside browser DOM', () => {
  const device = detectDeviceInfo();
  const host = detectAppHost();
  assert.equal(typeof device, 'string');
  assert.ok(device.length > 0 && device.length <= 80);
  assert.equal(typeof host, 'string');
  assert.ok(host.length > 0 && host.length <= 128);
});

test('isLegacyUnclaimedDemoUser catches unclaimed demo manager seed while preserving real users', () => {
  assert.equal(
    isLegacyUnclaimedDemoUser({
      id: 'usr-demo-manager',
      email: 'salah.uddin@nflbd.com',
      passwordSetExplicitly: false,
    }),
    true
  );
  assert.equal(
    isLegacyUnclaimedDemoUser({
      id: 'u-custom',
      email: 'Salah.Uddin@nflbd.com',
    }),
    true
  );
  assert.equal(
    isLegacyUnclaimedDemoUser({
      id: 'u-custom',
      email: 'salah.uddin@nflbd.com',
      passwordSetExplicitly: true,
    }),
    false
  );
  assert.equal(
    isLegacyUnclaimedDemoUser({
      id: 'usr-admin-super',
      email: SUPER_ADMIN_EMAIL,
      passwordSetExplicitly: false,
    }),
    false
  );
});

test('isUserOnlineNow accurately distinguishes live active tabs from signed-out or stale sessions', () => {
  const now = Date.parse('2026-12-10T05:00:00.000Z');
  assert.equal(
    isUserOnlineNow(
      { lastSeenAt: '2026-12-10T04:55:00.000Z', sessionActive: true },
      now
    ),
    true
  );
  assert.equal(
    isUserOnlineNow(
      { lastSeenAt: '2026-12-10T04:55:00.000Z', sessionActive: false },
      now
    ),
    false
  );
  assert.equal(
    isUserOnlineNow(
      { lastSeenAt: '2026-12-10T04:40:00.000Z', sessionActive: true },
      now
    ),
    false
  );
  assert.equal(
    isUserOnlineNow({ lastLoginAt: '2026-11-12', sessionActive: true }, now),
    false
  );
});

test('createDefaultUnclaimedUsers only seeds unclaimed Super Admin without demo manager or static passwords', () => {
  const defaults = createDefaultUnclaimedUsers();
  assert.equal(defaults.length, 1);
  assert.equal(defaults[0].email, SUPER_ADMIN_EMAIL);
  assert.equal(defaults[0].role, 'Admin');
  assert.equal(defaults[0].password, undefined);
  assert.equal(defaults[0].passwordHash, undefined);
  assert.equal(defaults[0].requiresPasswordSetup, true);
});

test('emailToUserDocId and remember token hashing are deterministic and constant-time', () => {
  const idA = emailToUserDocId('  Quality.Engineer.BD@gmail.com ');
  const idB = emailToUserDocId('quality.engineer.bd@gmail.com');
  assert.equal(idA, idB);
  assert.match(idA, /^u_[a-f0-9]{40}$/);

  const token = generateRememberToken();
  assert.equal(token.length, 64);
  const tokenHash = hashRememberToken(token);
  assert.ok(tokenHash.startsWith('sha256$'));
  assert.equal(verifyRememberToken(token, tokenHash), true);
  assert.equal(verifyRememberToken(token + 'x', tokenHash), false);
  assert.equal(verifyRememberToken('', tokenHash), false);
});

test('migrateLegacyRegisteredUsers hashes legacy plaintext password, removes plaintext key, and downgrades non-delegated Admin', async () => {
  const { migrated, changed } = await migrateLegacyRegisteredUsers([
    {
      id: 'u-1',
      name: 'Legacy Inspector',
      email: 'inspector@nflbd.com',
      role: 'QMS Executive',
      password: 'legacy-secret-password',
      isVerified: true,
      createdAt: '2026-11-12',
    },
    {
      id: 'u-2',
      name: 'Rogue Admin',
      email: 'rogue@nflbd.com',
      role: 'Admin',
      password: 'legacy-secret-password',
      isVerified: true,
      createdAt: '2026-11-12',
    },
    {
      id: 'usr-demo-manager',
      name: 'Demo Manager',
      email: 'salah.uddin@nflbd.com',
      role: 'QMS Manager',
      requiresPasswordSetup: true,
      isVerified: true,
      createdAt: '2026-11-12',
    },
  ]);

  assert.equal(changed, true);
  assert.equal(migrated.some((u) => u.email === 'salah.uddin@nflbd.com'), false);
  const insp = migrated.find((u) => u.email === 'inspector@nflbd.com');
  assert.ok(insp);
  assert.equal(insp.password, undefined);
  assert.equal(insp.role, 'QMS Executive');
  assert.equal(insp.requiresPasswordSetup, false);
  assert.equal(insp.passwordSetExplicitly, true);
  assert.ok(insp.passwordHash && insp.passwordHash.includes('$'));
  assert.equal(await verifyPasswordHash('legacy-secret-password', insp.passwordHash), true);
  assert.equal(await verifyPasswordHash('wrong', insp.passwordHash), false);

  const rogue = migrated.find((u) => u.email === 'rogue@nflbd.com');
  assert.ok(rogue);
  assert.equal(rogue.role, 'Viewer');
});

test('migrateLegacyRegisteredUsers resets un-claimed auto-migrated admin seed while preserving explicitly set admin password', async () => {
  const autoMigratedSeedHash = await hashPassword('legacy-seed');
  const firstRun = await migrateLegacyRegisteredUsers([
    {
      id: 'usr-admin-super',
      name: 'Quality Lead Admin',
      email: SUPER_ADMIN_EMAIL,
      role: 'Admin',
      passwordHash: autoMigratedSeedHash,
      requiresPasswordSetup: false,
      isVerified: true,
      createdAt: '2026-11-12',
    },
  ]);

  assert.equal(firstRun.changed, true);
  const resetAdmin = firstRun.migrated.find((u) => u.email === SUPER_ADMIN_EMAIL);
  assert.ok(resetAdmin);
  assert.equal(resetAdmin.requiresPasswordSetup, true);
  assert.equal(resetAdmin.passwordHash, undefined);

  const chosenHash = await hashPassword('1234');
  const secondRun = await migrateLegacyRegisteredUsers([
    {
      ...resetAdmin,
      passwordHash: chosenHash,
      requiresPasswordSetup: false,
      passwordSetExplicitly: true,
    },
  ]);

  assert.equal(secondRun.changed, false);
  const claimedAdmin = secondRun.migrated.find((u) => u.email === SUPER_ADMIN_EMAIL);
  assert.ok(claimedAdmin);
  assert.equal(claimedAdmin.requiresPasswordSetup, false);
  assert.equal(claimedAdmin.passwordSetExplicitly, true);
  assert.equal(await verifyPasswordHash('1234', claimedAdmin.passwordHash), true);
  assert.equal(await verifyPasswordHash('wrong', claimedAdmin.passwordHash), false);
});

test('rememberSession persists opaque device token (no plaintext password), auto-restores on reopen, and respects explicit logout', async () => {
  const storage = createMemoryStorage();
  const passwordHash = await hashPassword('myPass123');
  const token = generateRememberToken();
  const tokenHash = hashRememberToken(token);

  storage.setItem(
    STORAGE_USERS_KEY,
    JSON.stringify([
      {
        id: 'u-viewer-1',
        name: 'Shared Viewer',
        email: 'viewer@nflbd.com',
        role: 'Viewer',
        passwordHash,
        requiresPasswordSetup: false,
        passwordSetExplicitly: true,
        rememberTokenHash: tokenHash,
        isVerified: true,
        createdAt: '2026-12-09',
      },
    ])
  );

  // Legacy base64 blob is purged cleanly without retaining password
  storage.setItem(
    LEGACY_SAVED_CREDENTIALS_KEY,
    Buffer.from(encodeURIComponent(JSON.stringify({ email: 'viewer@nflbd.com', password: 'leak' }))).toString('base64')
  );
  assert.equal(loadRememberedEmail(storage), 'viewer@nflbd.com');
  assert.equal(storage.getItem(LEGACY_SAVED_CREDENTIALS_KEY), null);

  persistRememberedLogin('viewer@nflbd.com', token, storage);
  assert.equal(loadSavedDeviceToken('viewer@nflbd.com', storage), token);
  assert.equal(storage.getItem(SAVED_DEVICE_PASS_KEY)?.includes('myPass123'), false);

  const restored = tryAutoRestoreRememberedUser(storage);
  assert.deepEqual(restored, {
    email: 'viewer@nflbd.com',
    name: 'Shared Viewer',
    role: 'Viewer',
  });

  // Explicit Sign Out blocks silent auto-restore while retaining saved token for 1-click sign-in
  markExplicitLogout(storage);
  assert.equal(storage.getItem(EXPLICIT_LOGOUT_KEY), '1');
  assert.equal(tryAutoRestoreRememberedUser(storage), null);
  assert.equal(loadSavedDeviceToken('viewer@nflbd.com', storage), token);

  clearRememberedLogin(storage);
  assert.equal(storage.getItem(SAVED_USER_ID_KEY), null);
  assert.equal(storage.getItem(SAVED_DEVICE_PASS_KEY), null);
  assert.equal(storage.getItem(EXPLICIT_LOGOUT_KEY), null);
});

test('escapeHtml and sanitizeReportHtml neutralize XSS payloads while preserving table markup', () => {
  const xssTitle = '<img src=x onerror=alert(1)>';
  const escaped = escapeHtml(xssTitle);
  assert.equal(escaped.includes('<'), false);
  assert.equal(escaped.includes('>'), false);
  assert.equal(escaped, '&lt;img src=x onerror=alert(1)&gt;');

  const dirtyBody = `
    <table><tr><td>Report-01</td><td><a href="javascript:alert(1)" onclick="steal()">Link</a></td></tr></table>
    <script>alert("xss")</script>
    <iframe src="https://evil.example"></iframe>
    <img src=x onerror="fetch('https://evil.example')">
  `;
  const clean = sanitizeReportHtml(dirtyBody);
  assert.equal(clean.toLowerCase().includes('<script'), false);
  assert.equal(clean.toLowerCase().includes('<iframe'), false);
  assert.equal(clean.toLowerCase().includes('onerror'), false);
  assert.equal(clean.toLowerCase().includes('onclick'), false);
  assert.equal(clean.toLowerCase().includes('javascript:'), false);
  assert.ok(clean.includes('<table><tr><td>Report-01</td>'));
});

test('sanitizeSpreadsheetCell prevents Excel formula injection and keeps numbers numeric', () => {
  assert.equal(sanitizeSpreadsheetCell('=CMD("calc")'), '\'=CMD("calc")');
  assert.equal(sanitizeSpreadsheetCell('+SUM(A1:A2)'), '\'+SUM(A1:A2)');
  assert.equal(sanitizeSpreadsheetCell('-1+1'), '\'-1+1');
  assert.equal(sanitizeSpreadsheetCell('@SUM(1,2)'), '\'@SUM(1,2)');
  assert.equal(sanitizeSpreadsheetCell('\t=HYPERLINK("http://x")'), '\'\t=HYPERLINK("http://x")');
  assert.equal(sanitizeSpreadsheetCell('NOF-2026-0142'), 'NOF-2026-0142');
  assert.equal(sanitizeSpreadsheetCell(4.52), 4.52);
});

test('sanitizeExportFilename strips path traversal and unsafe characters', () => {
  assert.equal(sanitizeExportFilename('../../etc/passwd'), 'passwd');
  assert.equal(sanitizeExportFilename('Garment QMS<Report>.xlsx'), 'Garment_QMS_Report_.xlsx');
  assert.equal(sanitizeExportFilename('', 'Default.xlsx'), 'Default.xlsx');
});

test('shouldBlockDeletedLocalAccount blocks only synced non-Super-Admin users confirmed missing from server', () => {
  // Deleted synced user must be blocked so stale local cache cannot log back in or resurrect the record
  assert.equal(
    shouldBlockDeletedLocalAccount({
      email: 'removed.user@nflbd.com',
      remoteStatus: 'not_found',
      localUserSyncedToCloud: true,
    }),
    true
  );

  // Super Admin must NEVER be locked out even if remote record was missing or unreachable
  assert.equal(
    shouldBlockDeletedLocalAccount({
      email: SUPER_ADMIN_EMAIL,
      remoteStatus: 'not_found',
      localUserSyncedToCloud: true,
    }),
    false
  );

  // Offline / quota-unavailable errors must NEVER falsely block cached local logins
  assert.equal(
    shouldBlockDeletedLocalAccount({
      email: 'offline.user@nflbd.com',
      remoteStatus: 'unavailable',
      localUserSyncedToCloud: true,
    }),
    false
  );

  // Legacy unsynced local-only accounts without syncedToCloud can still sign in and sync
  assert.equal(
    shouldBlockDeletedLocalAccount({
      email: 'legacy.local@nflbd.com',
      remoteStatus: 'not_found',
      localUserSyncedToCloud: false,
    }),
    false
  );
  assert.equal(
    shouldBlockDeletedLocalAccount({
      email: 'legacy.local@nflbd.com',
      remoteStatus: 'not_found',
    }),
    false
  );
});

test('mergeRemotePasswordHash keeps cross-device password hashes synchronized without losing unsynced local claims', () => {
  // Cloud-synced user receives updated explicit remote hash (cross-device sync)
  assert.equal(
    mergeRemotePasswordHash({
      localHash: 'local_old_hash',
      localSyncedToCloud: true,
      remoteHash: 'remote_new_hash',
      remotePasswordSetExplicitly: true,
    }),
    'remote_new_hash'
  );

  // Unsynced local user with pending offline claim retains their local hash until synced
  assert.equal(
    mergeRemotePasswordHash({
      localHash: 'local_offline_hash',
      localSyncedToCloud: false,
      remoteHash: 'remote_stale_hash',
      remotePasswordSetExplicitly: true,
    }),
    'local_offline_hash'
  );

  // When local hash is absent, remote explicit hash is adopted cleanly
  assert.equal(
    mergeRemotePasswordHash({
      localHash: undefined,
      localSyncedToCloud: false,
      remoteHash: 'remote_hash',
      remotePasswordSetExplicitly: true,
    }),
    'remote_hash'
  );

  // When remote password is not marked explicit, local hash stays intact
  assert.equal(
    mergeRemotePasswordHash({
      localHash: 'local_hash',
      localSyncedToCloud: true,
      remoteHash: 'remote_unclaimed',
      remotePasswordSetExplicitly: false,
    }),
    'local_hash'
  );
});

test('stripSensitiveUserFields removes credential hashes without mutating original object', () => {
  const original = {
    id: 'u-123',
    name: 'Test Inspector',
    email: 'inspector@nflbd.com',
    role: 'Viewer',
    passwordHash: 'pbkdf2_sha256$100000$salt$secret',
    rememberTokenHash: 'sha256$tokenhash',
    password: 'plaintext_legacy',
  };

  const clean = stripSensitiveUserFields(original);
  assert.equal(clean.id, 'u-123');
  assert.equal(clean.name, 'Test Inspector');
  assert.equal(clean.email, 'inspector@nflbd.com');
  assert.equal(clean.role, 'Viewer');
  assert.equal('passwordHash' in clean, false);
  assert.equal('rememberTokenHash' in clean, false);
  assert.equal('password' in clean, false);
  // Original remains intact if still needed in-memory
  assert.equal(original.passwordHash, 'pbkdf2_sha256$100000$salt$secret');
});
