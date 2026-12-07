import assert from 'node:assert/strict';
import test from 'node:test';
import {
  shouldApplyServerWorkshopState,
  shouldAutoPushWorkshopState,
  shouldForceInitialWorkshopSync,
  shouldPreserveLocalWorkshopOrders,
  shouldSeedUninitializedWorkshopServer,
} from './networkSync';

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

test('does not initialize the shared workshop state from an empty device', () => {
  assert.equal(shouldSeedUninitializedWorkshopServer(0, 0), false);
  assert.equal(shouldSeedUninitializedWorkshopServer(1, 0), true);
  assert.equal(shouldSeedUninitializedWorkshopServer(0, 1), true);
});

test('does not push an initial local snapshot before the server state is checked', () => {
  assert.equal(shouldAutoPushWorkshopState(false, true), false);
  assert.equal(shouldAutoPushWorkshopState(true, false), false);
  assert.equal(shouldAutoPushWorkshopState(true, true), true);
});

test('preserves local orders if a remote snapshot is empty', () => {
  assert.equal(shouldPreserveLocalWorkshopOrders(1, 0), true);
  assert.equal(shouldPreserveLocalWorkshopOrders(0, 0), false);
  assert.equal(shouldPreserveLocalWorkshopOrders(1, 1), false);
});
