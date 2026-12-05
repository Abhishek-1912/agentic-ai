import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readJava } from '../src/java.js';
import { readApi } from '../src/snapshot.js';
import { controller, fakeProject, put, record, RECORD } from './helpers.js';

const one = (code, path = 'A.java') => readJava([{ path, code }]);

test('recordFieldsSurviveCommentsAnnotationArgumentsAndGenerics', () => {
  const api = one(`/** A (thing), with commas. */
public record Thing(
        // the name, shown first
        @Size(max = 80, message = "a, b) // c") String name,
        Map<String, List<Long>> tags /* (x, y) */) {
}`);
  assert.deepEqual(api.records.Thing.fields.map((f) => `${f.name}:${f.type}`), ['name:String', 'tags:Map<String, List<Long>>']);
  assert.deepEqual(api.records.Thing.fields[0].annotations, ['@Size(max = 80, message = "a, b) // c")']);
});

test('mappingsCombineClassAndMethodPaths', () => {
  const api = one(`@RestController
@RequestMapping("/api/products")
public class P {
    private final S s;
    @GetMapping
    public List<ProductResponse> list() { return null; }
    @PutMapping("/{id}")
    @ResponseStatus(HttpStatus.OK)
    public ResponseEntity<ProductResponse> update(@PathVariable Long id, @Valid @RequestBody ProductRequest r) { return null; }
    @RequestMapping(value = "/old", method = RequestMethod.DELETE)
    public void gone() {}
}`);
  assert.deepEqual(api.endpoints.map((e) => `${e.method} ${e.path} ${e.returns} ${e.body}`), [
    'GET /api/products List<ProductResponse> null',
    'PUT /api/products/{id} ProductResponse ProductRequest',
    'DELETE /api/products/old void null',
  ]);
  assert.deepEqual(api.problems, []);
});

test('whatCannotBeReadIsAProblem', () => {
  const constant = one('@RestController\npublic class P {\n  @GetMapping(Paths.ALL)\n  public String all() { return ""; }\n}', 'P.java');
  assert.match(constant.problems.join(), /P\.java.*GetMapping/);
  const dto = readJava([
    { path: 'Dto.java', code: 'public class Dto { private String a; }' },
    { path: 'C.java', code: '@RestController\npublic class C {\n  @GetMapping("/x")\n  public Dto x() { return null; }\n}' },
  ]);
  assert.match(dto.problems.join(), /Dto is not a record/);
});

test('theRefIsReadFromGitAndDiskShowsUncommittedWork', () => {
  const root = fakeProject();
  put(root, RECORD, record('Long id,\n        int quantity,\n        String label'));
  const names = (api) => api.records.ItemResponse.fields.map((f) => f.name);
  assert.deepEqual(names(readApi(root, 'HEAD')), ['id', 'stock', 'label']);
  assert.deepEqual(names(readApi(root)), ['id', 'quantity', 'label']);
  assert.equal(readApi(root).endpoints.length, 2);
  assert.equal(controller().includes('@RestController'), true);
});

test('anUnknownOrOptionLikeRefFailsClearly', () => {
  const root = fakeProject();
  for (const ref of ['nope', '--all']) assert.throws(() => readApi(root, ref), /base/);
});
