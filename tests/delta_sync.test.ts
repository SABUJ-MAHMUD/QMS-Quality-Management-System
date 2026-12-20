import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_QUOTA_COOLDOWN_MS,
  isQuotaExceededError,
  isQuotaPaused,
} from '../src/utils/firebaseConnection';
import {
  clampPageNumber,
  decideReportSyncStrategy,
  getMaxUpdatedAt,
  getSafeDeltaWatermark,
  mergeIncrementalReports,
  removeDeletedReportIds,
} from '../src/utils/reportSync';
import type { InspectionReport } from '../src/types';

function makeReport(overrides: Partial<InspectionReport> = {}): InspectionReport {
  return {
    id: overrides.id || 'rep-1',
    reportNumber: overrides.reportNumber || 'NOF-1001',
    buyer: 'ONLY',
    factory: 'Northern Fashions Ltd.',
    inspectionDate: overrides.inspectionDate || '2026-12-10',
    orderNumber: 'NOF1001',
    styleNumber: '15000001',
    styleName: 'Test Style',
    color: 'Solid',
    productDescription: 'Test Product',
    orderQuantity: 1000,
    inspectedQuantity: 50,
    criticalDefectQuantity: 0,
    majorDefectQuantity: 1,
    minorDefectQuantity: 1,
    totalDefectQuantity: 2,
    defectiveGarmentQuantity: 2,
    oql: 4.0,
    inspectionResult: 'PASSED',
    inspectionLevel: 'AQL 2.5/2.5 Level II Reduced',
    extractionStatus: 'Extracted',
    validationStatus: 'Approved',
    defects: [],
    createdAt: overrides.createdAt || '2026-12-10T10:00:00.000Z',
    updatedAt: overrides.updatedAt || '2026-12-10T10:00:00.000Z',
    ...overrides,
  };
}

test('isQuotaExceededError matches Firestore resource-exhausted and free-tier quota errors', () => {
  assert.equal(isQuotaExceededError({ code: 'resource-exhausted' }), true);
  assert.equal(
    isQuotaExceededError(
      new Error("Quota exceeded for quota metric 'Free daily read units per project (free tier database)'")
    ),
    true
  );
  assert.equal(isQuotaExceededError(new Error('network timeout')), false);
  assert.equal(isQuotaExceededError(null), false);
});

test('isQuotaPaused respects cooldown boundary', () => {
  const now = 1_000_000;
  assert.equal(isQuotaPaused(0, now), false);
  assert.equal(isQuotaPaused(now + DEFAULT_QUOTA_COOLDOWN_MS, now), true);
  assert.equal(isQuotaPaused(now, now), false);
  assert.equal(isQuotaPaused(now - 1, now), false);
});

test('getSafeDeltaWatermark subtracts safety overlap and rejects invalid values', () => {
  assert.equal(getSafeDeltaWatermark(null), '');
  assert.equal(getSafeDeltaWatermark('not-a-date'), '');
  const iso = '2026-12-19T12:10:00.000Z';
  assert.equal(getSafeDeltaWatermark(iso, 5 * 60 * 1000), '2026-12-19T12:05:00.000Z');
});

test('mergeIncrementalReports adds new reports, keeps newest edits, and sorts newest first', () => {
  const existing = [
    makeReport({ id: 'a', createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z', oql: 5 }),
    makeReport({ id: 'b', createdAt: '2026-12-05T00:00:00.000Z', updatedAt: '2026-12-05T00:00:00.000Z', oql: 2 }),
  ];
  const incoming = [
    makeReport({ id: 'a', createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-06T00:00:00.000Z', oql: 3 }),
    makeReport({ id: 'b', createdAt: '2026-12-05T00:00:00.000Z', updatedAt: '2026-12-02T00:00:00.000Z', oql: 9 }), // older, must be ignored
    makeReport({ id: 'c', createdAt: '2026-12-10T00:00:00.000Z', updatedAt: '2026-12-10T00:00:00.000Z', oql: 1 }),
  ];

  const merged = mergeIncrementalReports(existing, incoming);
  assert.deepEqual(merged.map((r) => r.id), ['c', 'b', 'a']);
  assert.equal(merged.find((r) => r.id === 'a')?.oql, 3);
  assert.equal(merged.find((r) => r.id === 'b')?.oql, 2);
});

test('removeDeletedReportIds removes tombstoned records only', () => {
  const list = [makeReport({ id: 'r1' }), makeReport({ id: 'r2' }), makeReport({ id: 'r3' })];
  const next = removeDeletedReportIds(list, ['r2', 'missing']);
  assert.deepEqual(next.map((r) => r.id), ['r1', 'r3']);
});

test('getMaxUpdatedAt extracts newest valid ISO timestamp', () => {
  const list = [
    makeReport({ id: 'r1', updatedAt: '2026-12-01T10:00:00.000Z' }),
    makeReport({ id: 'r2', updatedAt: '2026-12-19T15:30:00.000Z' }),
    makeReport({ id: 'r3', updatedAt: '2026-12-10T08:00:00.000Z' }),
  ];
  assert.equal(getMaxUpdatedAt(list), '2026-12-19T15:30:00.000Z');
  assert.equal(getMaxUpdatedAt([], '2026-12-20T00:00:00.000Z'), '2026-12-20T00:00:00.000Z');
});

test('decideReportSyncStrategy minimizes Firestore reads accurately', () => {
  assert.equal(
    decideReportSyncStrategy({ serverCount: 0, localCount: 1061, lastSyncedAt: '2026-12-19T10:00:00.000Z' }),
    'empty_reset'
  );
  assert.equal(
    decideReportSyncStrategy({ serverCount: 1400, localCount: 0, lastSyncedAt: null }),
    'full_sync'
  );
  assert.equal(
    decideReportSyncStrategy({ serverCount: 1400, localCount: 1400, lastSyncedAt: '2026-12-19T10:00:00.000Z' }),
    'delta_only'
  );
  assert.equal(
    decideReportSyncStrategy({ serverCount: 1405, localCount: 1400, lastSyncedAt: '2026-12-19T10:00:00.000Z' }),
    'delta_only'
  );
  assert.equal(
    decideReportSyncStrategy({ serverCount: 1390, localCount: 1400, lastSyncedAt: '2026-12-19T10:00:00.000Z' }),
    'reconcile_deletes'
  );
});

test('clampPageNumber bounds page index cleanly', () => {
  assert.equal(clampPageNumber(0, 1400, 100), 1);
  assert.equal(clampPageNumber(20, 1400, 100), 14);
  assert.equal(clampPageNumber(5, 0, 100), 1);
  assert.equal(clampPageNumber(3, 250, 100), 3);
});
