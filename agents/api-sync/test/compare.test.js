import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compare, nullability, roles, tsType } from '../src/compare.js';
import { readJava } from '../src/java.js';

const rec = (name, fields) => ({ path: `${name}.java`, code: `public record ${name}(${fields}) {}` });
const api = ({ out = 'Long id, int stock, String label', in: body = '@NotBlank String label', extra = [], mappings = '@GetMapping public List<Out> list() {} @PostMapping public Out add(@RequestBody In in) {}', base = '/api/items' } = {}) =>
  readJava([rec('Out', out), rec('In', body), ...extra, { path: 'C.java', code: `@RestController @RequestMapping("${base}") public class C { ${mappings} }` }]);

const changes = (before, after) => compare(api(before), api(after));
const of = (list, kind, field) => list.find((c) => c.kind === kind && (!field || c.field === field));

test('aResponseFieldRemovedRetypedOrNowNullableIsBreaking', () => {
  assert.equal(of(changes({}, { out: 'Long id, String label' }), 'field-removed', 'stock').severity, 'breaking');
  assert.equal(of(changes({}, { out: 'Long id, String stock, String label' }), 'field-retyped', 'stock').severity, 'breaking');
  for (const out of ['Long id, Integer stock, String label', 'Long id, @Nullable Integer stock, String label']) {
    assert.equal(of(changes({}, { out }), 'field-nullability', 'stock').severity, 'breaking', out);
  }
});

test('aResponseFieldAddedIsSafe', () => {
  assert.equal(of(changes({}, { out: 'Long id, int stock, String label, String sku' }), 'field-added', 'sku').severity, 'safe');
});

test('requestFieldChanges', () => {
  const required = of(changes({}, { in: '@NotBlank String label, @NotNull Long owner' }), 'field-added', 'owner');
  assert.equal(required.severity, 'breaking');
  assert.equal(of(changes({}, { in: '@NotBlank String label, String note' }), 'field-added', 'note').severity, 'warning');
  assert.equal(of(changes({ in: '@NotBlank String label, String note' }, {}), 'field-removed', 'note').severity, 'warning');
  assert.equal(of(changes({ in: 'String label' }, {}), 'field-nullability', 'label').severity, 'breaking');
});

test('aNewPrimitiveRequestFieldIsOnlyAWarning', () => {
  assert.equal(of(changes({}, { in: '@NotBlank String label, int count' }), 'field-added', 'count').severity, 'warning');
});

test('endpointChanges', () => {
  const moved = changes({}, { base: '/api/things' });
  assert.equal(of(moved, 'endpoint-removed').severity, 'breaking');
  assert.equal(of(moved, 'endpoint-added').severity, 'safe');
  assert.deepEqual(changes({ mappings: '@GetMapping("/{id}") public Out get(Long id) {}' }, { mappings: '@GetMapping("/{itemId}") public Out get(Long itemId) {}' }), []);
  const other = changes({ mappings: '@GetMapping public List<Out> list() {}' }, { mappings: '@GetMapping public Out list() {}' });
  assert.equal(of(other, 'endpoint-types').severity, 'breaking');
});

test('aChangedValidationLimitIsAWarning', () => {
  assert.equal(of(changes({ in: '@NotBlank @Size(max = 80) String label' }, { in: '@NotBlank @Size(max = 20) String label' }), 'field-validation', 'label').severity, 'warning');
});

test('aTypeThatCannotBeTranslatedAndReaderProblemsAreWarnings', () => {
  assert.equal(of(changes({}, { out: 'Long id, int stock, String label, Map<String, Long> tags' }), 'untranslatable', 'tags').severity, 'warning');
  const unread = changes({}, { mappings: '@GetMapping public List<Out> list() {} @PostMapping public Out add(@RequestBody In in) {} @GetMapping(P.X) public Out x() {}' });
  assert.match(of(unread, 'untranslatable').text, /could not read/);
});

test('rolesFollowNestingAndIgnoreUnusedRecords', () => {
  const extra = [rec('Tag', 'String name'), rec('Unused', 'String a')];
  const before = api({ out: 'Long id, List<Tag> tags', extra });
  assert.equal(roles(before).get('Tag'), 'response');
  assert.equal(roles(before).get('In'), 'request');
  assert.equal(roles(before).has('Unused'), false);
  const after = api({ out: 'Long id, List<Tag> tags', extra: [rec('Tag', 'String name'), rec('Unused', 'int b')] });
  assert.deepEqual(compare(before, after), []);
});

test('aRemovedAndAddedFieldOfOneTypeIsAlsoAPossibleRename', () => {
  const list = changes({}, { out: 'Long id, int quantity, String label' });
  assert.equal(of(list, 'field-removed', 'stock').severity, 'breaking');
  assert.ok(of(list, 'field-added', 'quantity'));
  const rename = of(list, 'possible-rename');
  assert.deepEqual([rename.from, rename.to], ['stock', 'quantity']);
  assert.equal(list[0].severity, 'breaking');
});

test('nullabilityAndTsTypes', () => {
  const f = (type, ...annotations) => ({ type, annotations });
  assert.deepEqual([nullability(f('int')), nullability(f('String', '@NotBlank')), nullability(f('String', '@Nullable')), nullability(f('String'))], [false, false, true, undefined]);
  const map = { CategoryResponse: 'Category' };
  assert.deepEqual(['String', 'UUID', 'Instant', 'LocalDate', 'Long', 'int', 'BigDecimal', 'boolean', 'Boolean', 'List<CategoryResponse>', 'CategoryResponse', 'Map<String, Long>', 'Other'].map((t) => tsType(t, map)),
    ['string', 'string', 'string', 'string', 'number', 'number', 'number', 'boolean', 'boolean', 'Category[]', 'Category', null, null]);
});
