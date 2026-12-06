import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { getBackupDirectory, resolveBackupHistoryPath, setBackupDirectory } from './paths.ts';

function withTemporaryDataRoot(run: (root: string) => void): void {
  const previous = process.env.TEC_DATA_DIR;
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'tec-backup-paths-'));
  const dataRoot = path.join(tempRoot, 'data');
  process.env.TEC_DATA_DIR = dataRoot;
  try {
    run(dataRoot);
  } finally {
    if (previous === undefined) delete process.env.TEC_DATA_DIR;
    else process.env.TEC_DATA_DIR = previous;
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}

test('uses the existing backups folder until a custom one is selected', () => {
  withTemporaryDataRoot((root) => {
    assert.equal(getBackupDirectory(), path.join(root, 'backups'));
  });
});

test('persists and validates an external backup directory', () => {
  withTemporaryDataRoot((root) => {
    const selected = path.join(path.dirname(root), 'external-backups');
    assert.equal(setBackupDirectory(selected), selected);
    assert.equal(getBackupDirectory(), selected);
    assert.equal(
      resolveBackupHistoryPath('old.zip', 'old.zip'),
      path.join(root, 'backups', 'old.zip')
    );
    assert.equal(
      resolveBackupHistoryPath('new.zip', path.join(selected, 'new.zip')),
      path.join(selected, 'new.zip')
    );
  });
});

test('rejects backup locations inside source data folders and relative paths', () => {
  withTemporaryDataRoot((root) => {
    assert.throws(() => setBackupDirectory(path.join(root, 'fotografias', 'backups')));
    assert.throws(() => setBackupDirectory('relative-backups'));
    assert.throws(() => setBackupDirectory(path.parse(root).root));
  });
});
