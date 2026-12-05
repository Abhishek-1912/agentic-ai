import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compare } from '../src/compare.js';
import { readApi } from '../src/snapshot.js';
import { applyEdits, buildEdits, drift, readMap } from '../src/types.js';
import { fakeProject, put, record, RECORD, types } from './helpers.js';

async function sync(fields, { source = types, map, answer = true } = {}) {
  const root = fakeProject();
  put(root, RECORD, record(fields));
  const after = readApi(root);
  const asked = [];
  const built = await buildEdits({ after, changes: compare(readApi(root, 'HEAD'), after), map: map ?? readMap(root), source, askNullable: async (r, f) => (asked.push(`${r}.${f}`), answer) });
  return { ...built, ...applyEdits(source, built.edits), asked, after, root };
}

test('onlyTheAffectedLinesChange', async () => {
  const done = await sync('Long id,\n        int quantity,\n        String label');
  assert.deepEqual(done.problems, []);
  assert.equal(done.source, types.replace('  stock: number;\n', '').replace('  label: string | null;\n', '  label: string | null;\n  quantity: number;\n'));
  const retyped = await sync('Long id,\n        boolean stock,\n        String label');
  assert.equal(retyped.source, types.replace('stock: number;', 'stock: boolean;'));
});

test('aNullableFieldIsWrittenAsAUnionAndKeepsItsQuestionMark', () => {
  const source = 'export interface Product {\n  category?: Category; // optional\n}\n';
  const out = applyEdits(source, [{ iface: 'Product', field: 'category', action: 'set', type: 'Category | null' }]);
  assert.equal(out.source, 'export interface Product {\n  category?: Category | null; // optional\n}\n');
});

test('unknownNullabilityIsAskedOnlyForNewOrRetypedFields', async () => {
  const yes = await sync('Long id,\n        int stock,\n        String label,\n        String sku,\n        int count');
  assert.deepEqual(yes.asked, ['ItemResponse.sku']);
  assert.match(yes.source, /sku: string \| null;\n {2}count: number;/);
  const no = await sync('Long id,\n        int stock,\n        String label,\n        String sku', { answer: false });
  assert.match(no.source, /sku: string;/);
});

test('anUnmappedRecordOrMissingInterfaceIsANoteNotAnEdit', async () => {
  for (const map of [{}, { ItemResponse: 'Missing' }]) {
    const done = await sync('Long id,\n        String label', { map });
    assert.deepEqual(done.edits, []);
    assert.match(done.notes.join('\n'), /ItemResponse/);
  }
});

test('anInterfaceThatCannotBeEditedLineByLineIsAProblem', () => {
  const out = applyEdits('export interface Item { id: number; stock: number }\n', [{ iface: 'Item', field: 'stock', action: 'remove' }]);
  assert.equal(out.problems.length, 1);
});

test('driftListsFieldsMissingOnEitherSide', async () => {
  const source = types.replace('  id: number;\n', '  extra: string;\n');
  const done = await sync('Long id,\n        int stock,\n        String label', { source });
  const notes = drift(done.after, source, readMap(done.root)).join('\n');
  assert.match(notes, /Item.*id/);
  assert.match(notes, /Item.*extra/);
});

test('aBrokenMapFileIsNamed', () => {
  const root = fakeProject();
  put(root, 'contract-map.json', '{ nope');
  assert.throws(() => readMap(root), /contract-map\.json/);
});
