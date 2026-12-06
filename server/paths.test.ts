import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  copyTecDataDirectory,
  getBackupDirectory,
  renameFileWithoutOverwrite,
  resolveBackupHistoryPath,
  setBackupDirectory,
} from './paths.ts';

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

test('copies files and a database snapshot without modifying the source folder', async () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'tec-data-migration-'));
  const source = path.join(tempRoot, 'source');
  const target = path.join(tempRoot, 'destination');
  const photo = path.join(source, 'fotografias', 'equipamento.jpg');
  const sourceDb = path.join(source, 'banco_de_dados', 'tec_estoque.db');
  fs.mkdirSync(path.dirname(photo), { recursive: true });
  fs.mkdirSync(path.dirname(sourceDb), { recursive: true });
  fs.writeFileSync(photo, 'foto');
  fs.writeFileSync(sourceDb, 'live database');
  fs.writeFileSync(`${sourceDb}-wal`, 'wal sidecar');

  try {
    const migrated = await copyTecDataDirectory(source, target, async (destinationPath) => {
      fs.mkdirSync(path.dirname(destinationPath), { recursive: true });
      fs.writeFileSync(destinationPath, 'consistent database snapshot');
    });

    assert.equal(migrated.root, target);
    assert.equal(fs.readFileSync(path.join(target, 'fotografias', 'equipamento.jpg'), 'utf8'), 'foto');
    assert.equal(
      fs.readFileSync(path.join(target, 'banco_de_dados', 'tec_estoque.db'), 'utf8'),
      'consistent database snapshot'
    );
    assert.equal(fs.existsSync(path.join(target, 'banco_de_dados', 'tec_estoque.db-wal')), false);
    assert.equal(fs.readFileSync(photo, 'utf8'), 'foto');
    assert.equal(fs.readFileSync(sourceDb, 'utf8'), 'live database');
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('refuses to copy into a destination containing user data', async () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'tec-data-migration-'));
  const source = path.join(tempRoot, 'source');
  const target = path.join(tempRoot, 'destination');
  fs.mkdirSync(path.join(source, 'banco_de_dados'), { recursive: true });
  fs.writeFileSync(path.join(source, 'banco_de_dados', 'tec_estoque.db'), 'database');
  fs.mkdirSync(target);
  fs.writeFileSync(path.join(target, 'keep.txt'), 'do not overwrite');

  try {
    await assert.rejects(
      copyTecDataDirectory(source, target, async () => {}),
      /precisa estar vazia/
    );
    assert.equal(fs.readFileSync(path.join(target, 'keep.txt'), 'utf8'), 'do not overwrite');
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('renames linked files without overwriting an existing attachment', () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'tec-attachment-rename-'));
  const oldPath = path.join(tempRoot, 'old.pdf');
  const newPath = path.join(tempRoot, 'new.pdf');
  fs.writeFileSync(oldPath, 'original attachment');

  try {
    assert.equal(renameFileWithoutOverwrite(oldPath, newPath), true);
    assert.equal(fs.readFileSync(newPath, 'utf8'), 'original attachment');
    assert.equal(fs.existsSync(oldPath), false);
    fs.writeFileSync(oldPath, 'second attachment');
    assert.throws(() => renameFileWithoutOverwrite(oldPath, newPath), /Já existe/);
    assert.equal(fs.readFileSync(oldPath, 'utf8'), 'second attachment');
    assert.equal(fs.readFileSync(newPath, 'utf8'), 'original attachment');
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});
