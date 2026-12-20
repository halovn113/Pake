import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { mergeImportedAppRecords } from './import-app-records.mjs';

test('imports only valid local app references and never overwrites an existing identity', () => {
  const local = path.resolve('qa-local'); const id = '11111111-1111-4111-8111-111111111111'; const id2 = '22222222-2222-4222-8222-222222222222';
  const make = (key) => ({ id: key, kind: 'installed-quick', name: 'QA', url: 'https://example.com/', outputs: [{ path: path.join(local, 'WebAppMaker', 'apps', key, 'QA.exe') }] });
  const existing = [make(id)]; const wrongPath = { ...make(id2), outputs: [{ path: path.join(local, 'other', 'QA.exe') }] };
  const result = mergeImportedAppRecords(existing, [make(id), wrongPath, make(id2), { ...make('33333333-3333-4333-8333-333333333333'), url: 'file:///x' }], local);
  assert.equal(result.added, 1); assert.equal(result.skipped, 3); assert.equal(result.entries[0], existing[0]); assert.equal(result.entries[1].id, id2);
  assert.throws(() => mergeImportedAppRecords([], [], 'relative'), /không hợp lệ/);
});
