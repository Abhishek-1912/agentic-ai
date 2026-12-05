// One test for each serious finding of the final review.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { checkFrontend } from '../src/check.js';
import { compare } from '../src/compare.js';
import { readJava } from '../src/java.js';
import { readApi } from '../src/snapshot.js';
import { applyEdits, buildEdits, drift } from '../src/types.js';
import { clientCalls, unmatched } from '../src/urls.js';
import { workspaceFor } from '../src/workspace.js';
import { CARD, CLIENT, controller, CONTROLLER, fakeProject, put } from './helpers.js';

const one = (code, file = 'P.java') => readJava([{ path: file, code }]);
const rest = (body, head = '@RequestMapping("/api/p")\n') => `@RestController\n${head}public class P {\n${body}\n}\n`;
const routes = (api) => api.endpoints.map((e) => `${e.method} ${e.path}`);
const green = { exitCode: 0, output: '' };

test('aShortSecondEndpointSurvivesTrailingWhitespaceAndComments', () => {
  const api = one(`${rest('@GetMapping("/a") List<P> a() { return s.a(); }\n@GetMapping("/b") List<P> b() { return s.b(); }')}\n${"\n".repeat(200)}`);
  assert.deepEqual(routes(api), ['GET /api/p/a', 'GET /api/p/b']);
});

test('aReturnTypeWithoutANameIsAProblem', () => {
  for (const type of ['ResponseEntity<?>', 'ResponseEntity<Object>', 'ResponseEntity', 'Object']) {
    assert.match(one(rest(`@GetMapping\npublic ${type} get() { return null; }`)).problems.join(), /GET \/api\/p.*not compared/, type);
  }
});

test('callsUnderAnUnreadableMappingAreUncheckedNotStale', async () => {
  const constant = one(rest('@GetMapping\npublic String a() { return ""; }', '@RequestMapping(ApiPaths.P)\n'));
  const method = one(rest('@DeleteMapping({"/a", "/b"})\npublic void d() {}'));
  const calls = clientCalls("request<A>('/api/p/a', { method: 'DELETE' });\nrequest<A>('/api/other');\n").calls;
  assert.deepEqual(unmatched(calls, constant.endpoints, constant.unread), []);
  assert.equal(unmatched(calls, method.endpoints, method.unread).length, 1);
  const root = fakeProject();
  put(root, CONTROLLER, controller().replace('"/api/items"', 'Paths.ITEMS'));
  const api = readApi(root);
  const result = await checkFrontend({ project: root, endpoints: api.endpoints, unread: api.unread, execute: async () => green });
  assert.equal(result.passed, true, result.summary);
  assert.match(result.summary, /could not be checked/);
});

test('controllersTheReaderSkipsAreReported', () => {
  const plain = one('@Controller\n@RequestMapping("/api/p")\npublic class P {\n@GetMapping\n@ResponseBody\npublic String a() { return ""; }\n}');
  assert.match(plain.problems.join(), /P\.java.*not compared/);
  assert.deepEqual(plain.unread, ['/api/p']);
  assert.match(one('@RestController\npublic class P implements Api {\n}').problems.join(), /P\.java.*not compared/);
  assert.deepEqual(one('@ControllerAdvice\npublic class P {\n}').problems, []);
});

test('boundedGenericAndDuplicateRecordsAreReported', () => {
  assert.match(one('public record Page<T extends Comparable<T>>(List<T> items) {}').problems.join(), /Page is generic/);
  const twice = readJava([{ path: 'a/X.java', code: 'public record X(int a) {}' }, { path: 'b/X.java', code: 'public record X(int b) {}' }]);
  assert.match(twice.problems.join(), /two records named X/);
  assert.equal(twice.records.X, undefined);
});

test('everyListedRequestMethodIsAnEndpoint', () => {
  const api = one(rest('@RequestMapping(value = "/a", method = {RequestMethod.GET, RequestMethod.HEAD})\npublic String a() { return ""; }'));
  assert.deepEqual(routes(api), ['GET /api/p/a', 'HEAD /api/p/a']);
});

test('aNestedObjectTypeIsNotMistakenForTheInterface', () => {
  const source = 'export interface Item {\n  id: number;\n  size: {\n    width: number;\n  };\n  name: string;\n}\n';
  const out = applyEdits(source, [{ iface: 'Item', field: 'name', action: 'remove' }, { iface: 'Item', field: 'quantity', action: 'add', type: 'number' }]);
  assert.deepEqual(out.problems, []);
  assert.equal(out.source, 'export interface Item {\n  id: number;\n  size: {\n    width: number;\n  };\n  quantity: number;\n}\n');
  assert.equal(applyEdits(source, [{ iface: 'Item', field: 'width', action: 'remove' }]).problems.length, 1);
});

test('windowsLineEndingsAreKept', () => {
  const source = 'export interface Item {\r\n  id: number;\r\n  stock: number;\r\n}\r\n';
  const out = applyEdits(source, [{ iface: 'Item', field: 'stock', action: 'remove' }, { iface: 'Item', field: 'quantity', action: 'add', type: 'number' }]);
  assert.deepEqual(out.problems, []);
  assert.equal(out.source, source.replace('stock', 'quantity'));
  const api = { endpoints: [{ body: null, returns: 'R' }], records: { R: { fields: [{ name: 'id', type: 'int' }, { name: 'stock', type: 'int' }] } } };
  assert.deepEqual(drift(api, source, { R: 'Item' }), []);
});

test('aFieldWrittenOverSeveralLinesIsNotHalfRemoved', () => {
  const source = "export interface Item {\n  status:\n    | 'A'\n    | 'B';\n}\n";
  for (const action of ['remove', 'set']) {
    const out = applyEdits(source, [{ iface: 'Item', field: 'status', action, type: 'string' }]);
    assert.match(out.problems.join(), /several lines/);
    assert.equal(out.source, source);
  }
});

test('aChangedJacksonAnnotationIsBreakingAndNotWritten', async () => {
  const api = (field) => one(`public record R(${field}) {}\n@RestController\nclass C {\n@GetMapping("/r")\npublic R r() { return null; }\n}`);
  for (const after of ['@JsonProperty("qty") int stock', '@JsonIgnore int stock']) {
    const changes = compare(api('int stock'), api(after));
    assert.equal(changes[0]?.severity, 'breaking', after);
    assert.match(changes[0].text, /@Json/);
  }
  const changes = compare(api('int id'), api('int id, @JsonProperty("qty") int stock'));
  const built = await buildEdits({ after: api('int id, @JsonProperty("qty") int stock'), changes, map: { R: 'Item' }, source: 'export interface Item {\n  id: number;\n}\n', askNullable: async () => true });
  assert.deepEqual(built.edits, []);
  assert.match(built.notes.join(), /by hand/);
});

test('aMethodHiddenInASpreadOrVariableIsUnchecked', () => {
  const found = clientCalls("request<A>('/api/p', { ...POST, body });\nrequest<A>('/api/p', post(p));\nrequest<A>('/api/p', { method });\nrequest<A>('/api/p', { headers: { ...h } });\n");
  assert.deepEqual(found.unchecked, [1, 2, 3]);
  assert.deepEqual(found.calls.map((c) => `${c.line} ${c.method}`), ['4 GET']);
});

test('aClientWithNoRecognisedCallsIsNotCalledChecked', async () => {
  const root = fakeProject();
  put(root, CLIENT, "export const list = () => api.get('/api/items');\n");
  const result = await checkFrontend({ project: root, endpoints: readApi(root).endpoints, execute: async () => green });
  assert.match(result.summary, /URLs were NOT checked/);
  assert.doesNotMatch(result.summary, /and URL check/);
});

test('theBuildWritesOutsideTheProject', async () => {
  const root = fakeProject();
  const commands = [];
  await checkFrontend({ project: root, endpoints: null, execute: async (c) => (commands.push(c), green) });
  const build = commands[2].args;
  const out = build[build.indexOf('--outDir') + 1];
  assert.ok(build.includes('--outDir') && path.isAbsolute(out) && !out.startsWith(root), build.join(' '));
});

test('aForcedCastIsRefused', () => {
  const workspace = workspaceFor(fakeProject(), [CARD]);
  for (const bad of ['const a = x as unknown as Item;', 'const b = x as never;']) {
    assert.match(workspace.write(CARD, `${bad}\n`).join(), /cast/, bad);
  }
});
