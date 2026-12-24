import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeZipPath, buildZipBuffer } from '../server/services/zipService.js';

test('sanitizeZipPath allows safe relative paths and folders', () => {
  assert.equal(sanitizeZipPath('main.py'), 'main.py');
  assert.equal(sanitizeZipPath('src/utils/helper.cpp'), 'src/utils/helper.cpp');
  assert.equal(sanitizeZipPath('src\\sub\\file.py'), 'src/sub/file.py');
  assert.equal(sanitizeZipPath('./src/a.py'), 'src/a.py');
});

test('sanitizeZipPath rejects traversal, absolute paths, drive letters, and nulls', () => {
  assert.equal(sanitizeZipPath('../secret.txt'), null);
  assert.equal(sanitizeZipPath('src/../../etc/passwd'), null);
  assert.equal(sanitizeZipPath('/etc/passwd'), null);
  assert.equal(sanitizeZipPath('C:/Windows/win.ini'), null);
  assert.equal(sanitizeZipPath('bad\0name.py'), null);
  assert.equal(sanitizeZipPath(''), null);
});

test('buildZipBuffer produces valid ZIP header and skips unsafe paths', () => {
  const buf = buildZipBuffer([
    { name: 'src', isFolder: true },
    { name: 'src/main.py', content: 'print("hi")\n', isFolder: false },
    { name: '../evil.sh', content: 'rm -rf /', isFolder: false }
  ]);
  // Local file header signature PK\x03\x04
  assert.equal(buf.readUInt32LE(0), 0x04034b50);
  // End of central directory signature exists near end
  assert.equal(buf.readUInt32LE(buf.length - 22), 0x06054b50);
  // Entry count in EOCD must be 2 (evil.sh skipped)
  assert.equal(buf.readUInt16LE(buf.length - 12), 2);
});
