import test from 'node:test';
import assert from 'node:assert/strict';
import {
  constantTimeEqual,
  createDefaultUnclaimedUsers,
  hashPassword,
  isValidUserRole,
  migrateLegacyRegisteredUsers,
  resolveSelfRegisteredRole,
  SUPER_ADMIN_EMAIL,
  validatePasswordStrength,
  verifyPasswordHash,
} from '../src/utils/authSecurity.ts';
import {
  escapeHtml,
  sanitizeExportFilename,
  sanitizeReportHtml,
  sanitizeSpreadsheetCell,
} from '../src/utils/exportSecurity.ts';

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

test('resolveSelfRegisteredRole enforces least-privilege Viewer role and validates roles', () => {
  assert.equal(resolveSelfRegisteredRole(), 'Viewer');
  assert.equal(isValidUserRole('Admin'), true);
  assert.equal(isValidUserRole('Viewer'), true);
  assert.equal(isValidUserRole('SuperHacker'), false);
  assert.equal(validatePasswordStrength('123')?.includes('at least 4'), true);
  assert.equal(validatePasswordStrength('1234'), null);
});

test('createDefaultUnclaimedUsers never embeds static passwords and requires first-time setup', () => {
  const defaults = createDefaultUnclaimedUsers();
  assert.ok(defaults.length >= 1);
  for (const user of defaults) {
    assert.equal(user.password, undefined);
    assert.equal(user.passwordHash, undefined);
    assert.equal(user.requiresPasswordSetup, true);
  }
  assert.equal(defaults[0].email, SUPER_ADMIN_EMAIL);
  assert.equal(defaults[0].role, 'Admin');
});

test('migrateLegacyRegisteredUsers hashes legacy plaintext password and removes plaintext key', async () => {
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
  ]);

  assert.equal(changed, true);
  const insp = migrated.find((u) => u.email === 'inspector@nflbd.com');
  assert.ok(insp);
  assert.equal(insp.password, undefined);
  assert.equal(insp.requiresPasswordSetup, false);
  assert.equal(insp.passwordSetExplicitly, true);
  assert.ok(insp.passwordHash && insp.passwordHash.includes('$'));
  assert.equal(await verifyPasswordHash('legacy-secret-password', insp.passwordHash), true);
  assert.equal(await verifyPasswordHash('wrong', insp.passwordHash), false);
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
