import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DELETE_CONFIRM_PHRASE,
  PURGE_CONFIRM_PHRASE,
  WIPE_CONFIRM_PHRASE,
  buildBackupPayload,
  buildDeletedReportRecord,
  canUserDeleteReports,
  getDeletedReasonLabel,
  isValidBackupReport,
  matchesConfirmPhrase,
  mergeRestoredReports,
  parseBackupPayload,
} from '../src/utils/reportRecovery';
import { InspectionReport } from '../src/types';

function makeSampleReport(overrides: Partial<InspectionReport> = {}): InspectionReport {
  return {
    id: 'rep-test-1001',
    buyer: 'BESTSELLER',
    brand: 'NAME IT',
    factory: 'Northern Fashions Ltd.',
    reportNumber: 'NOF4801111',
    reportSource: 'BSQC',
    inspectionType: 'Final',
    inspectionDate: '2026-12-18',
    orderNumber: 'PO-9001',
    styleNumber: '13259697',
    floor: 'SEW-1',
    section: 'SEW-1',
    color: 'Navy',
    productDescription: 'Knit Tee',
    orderQuantity: 1000,
    inspectedQuantity: 80,
    criticalDefectQuantity: 0,
    majorDefectQuantity: 2,
    minorDefectQuantity: 1,
    totalDefectQuantity: 3,
    oql: 3.75,
    inspectionResult: 'PASSED',
    inspectionLevel: 'Level II Normal',
    extractionStatus: 'Extracted',
    validationStatus: 'Approved',
    createdAt: '2026-12-18T10:00:00.000Z',
    updatedAt: '2026-12-18T10:00:00.000Z',
    defects: [],
    ...overrides,
  };
}

test('canUserDeleteReports restricts deletion strictly to Super Admin email with Admin role', () => {
  assert.equal(canUserDeleteReports('quality.engineer.bd@gmail.com', 'Admin'), true);
  assert.equal(canUserDeleteReports(' QUALITY.ENGINEER.BD@GMAIL.COM ', 'Admin'), true);
  // Super Admin viewing as Viewer cannot accidentally delete
  assert.equal(canUserDeleteReports('quality.engineer.bd@gmail.com', 'Viewer'), false);
  // Delegated Admins, Managers, Executives, and Viewers CANNOT delete reports
  assert.equal(canUserDeleteReports('other.admin@nflbd.com', 'Admin'), false);
  assert.equal(canUserDeleteReports('manager@nflbd.com', 'QMS Manager'), false);
  assert.equal(canUserDeleteReports('exec@nflbd.com', 'QMS Executive'), false);
  assert.equal(canUserDeleteReports('viewer@nflbd.com', 'Viewer'), false);
  assert.equal(canUserDeleteReports('', 'Admin'), false);
});

test('matchesConfirmPhrase validates typed safety phrases case-insensitively and rejects blanks or partials', () => {
  assert.equal(matchesConfirmPhrase('DELETE', DELETE_CONFIRM_PHRASE), true);
  assert.equal(matchesConfirmPhrase(' delete ', DELETE_CONFIRM_PHRASE), true);
  assert.equal(matchesConfirmPhrase('DEL', DELETE_CONFIRM_PHRASE), false);
  assert.equal(matchesConfirmPhrase('', DELETE_CONFIRM_PHRASE), false);
  assert.equal(matchesConfirmPhrase('wipe all data', WIPE_CONFIRM_PHRASE), true);
  assert.equal(matchesConfirmPhrase('delete forever', PURGE_CONFIRM_PHRASE), true);
});

test('buildDeletedReportRecord creates schema-compliant bounded soft-delete archive preserving full report', () => {
  const sample = makeSampleReport({
    reportNumber: 'R'.repeat(300),
    orderNumber: 'O'.repeat(300),
    buyer: 'B'.repeat(200),
    reportSource: 'AQC',
    majorDefectQuantity: 3,
    minorDefectQuantity: 1,
    totalDefectQuantity: 4,
    inspectedQuantity: 50,
  });
  const archived = buildDeletedReportRecord(
    sample,
    'QUALITY.ENGINEER.BD@GMAIL.COM',
    'Quality Lead Admin',
    'manual_single',
    '2026-12-19T12:00:00.000Z'
  );

  assert.equal(archived.id, sample.id);
  assert.equal(archived.originalReportId, sample.id);
  assert.equal(archived.reportNumber.length, 180);
  assert.equal(archived.orderNumber.length, 240);
  assert.equal(archived.buyer.length, 120);
  assert.equal(archived.reportSource, 'AQC');
  assert.equal(archived.deletedBy, 'quality.engineer.bd@gmail.com');
  assert.equal(archived.deletedReason, 'manual_single');
  assert.equal(archived.oql, 8);
  assert.equal(archived.report.id, sample.id);
  assert.equal(archived.report.totalDefectQuantity, 4);
  assert.equal(getDeletedReasonLabel('duplicate_cleanup'), 'Duplicate Cleanup');
});

test('buildBackupPayload and parseBackupPayload round-trip valid reports and reject invalid entries', () => {
  const r1 = makeSampleReport({ id: 'rep-1', reportNumber: 'NOF1' });
  const r2 = makeSampleReport({ id: 'rep-2', reportNumber: 'NOF2', reportSource: 'AQC' });
  const payload = buildBackupPayload([r1, r2], [], [], 'quality.engineer.bd@gmail.com', '2026-12-19T12:00:00.000Z');
  assert.equal(payload.counts.reports, 2);

  const parsed = parseBackupPayload(JSON.stringify(payload));
  assert.equal(parsed.reports.length, 2);
  assert.equal(parsed.skippedCount, 0);
  assert.equal(parsed.exportedAt, '2026-12-19T12:00:00.000Z');

  // Mixed array with invalid ID and duplicate ID
  const mixed = parseBackupPayload(
    JSON.stringify([
      r1,
      r1, // duplicate
      { id: '../bad-id', reportNumber: 'X', inspectionDate: '2026-12-01' },
      { id: 'rep-missing-date', reportNumber: 'Y' },
    ])
  );
  assert.equal(mixed.reports.length, 1);
  assert.equal(mixed.skippedCount, 3);
  assert.equal(isValidBackupReport(r2), true);
  assert.equal(isValidBackupReport({ id: 'bad/id', reportNumber: 'A', inspectionDate: '2026-01-01' }), false);
  assert.throws(() => parseBackupPayload('{not-json'), /Invalid JSON/);
});

test('mergeRestoredReports adds only missing reports without overwriting existing records', () => {
  const existing = [
    makeSampleReport({ id: 'rep-1', reportNumber: 'LIVE-KEEP-ME', totalDefectQuantity: 9 }),
  ];
  const backup = [
    makeSampleReport({ id: 'rep-1', reportNumber: 'OLD-BACKUP-COPY', totalDefectQuantity: 1 }),
    makeSampleReport({ id: 'rep-2', reportNumber: 'RESTORED-MISSING', createdAt: '2026-12-19T01:00:00.000Z' }),
  ];
  const result = mergeRestoredReports(existing, backup);
  assert.equal(result.added.length, 1);
  assert.equal(result.added[0].id, 'rep-2');
  assert.equal(result.alreadyExistingCount, 1);
  assert.equal(result.merged.length, 2);
  assert.equal(result.merged.find((r) => r.id === 'rep-1')?.reportNumber, 'LIVE-KEEP-ME');
  assert.equal(result.merged.find((r) => r.id === 'rep-1')?.totalDefectQuantity, 9);
});
