import assert from 'node:assert/strict';
import test from 'node:test';
import { shouldApplyServerWorkshopState, shouldForceInitialWorkshopSync } from './networkSync';

test('does not replace local workshop data when an unrelated event leaves the server version unchanged', () => {
  assert.equal(shouldApplyServerWorkshopState(120, 120), false);
});

test('applies server workshop data only when its version advances', () => {
  assert.equal(shouldApplyServerWorkshopState(121, 120), true);
  assert.equal(shouldApplyServerWorkshopState(120, 120), false);
});

test('does not force initial sync over locally stored workshop orders', () => {
  assert.equal(shouldForceInitialWorkshopSync(false, 1), false);
  assert.equal(shouldForceInitialWorkshopSync(false, 0), true);
  assert.equal(shouldForceInitialWorkshopSync(true, 0), false);
});
