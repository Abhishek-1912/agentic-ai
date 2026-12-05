// The known changes from Spring Boot 3.5 to 4.0, in plain code. Planning reads the project and writes nothing.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { posix, walk } from '../../shared/paths.js';

export const TARGET = '4.0.10';
const POM = 'backend/pom.xml';
const PROPS = 'backend/src/main/resources/application.properties';
const BOOT = 'org.springframework.boot';
const OLD_MOCKMVC = 'org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc';
const NEW_MOCKMVC = 'org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc';
const NULL_PRIMITIVES = 'spring.jackson.deserialization.fail-on-null-for-primitives';
const PRIMITIVE = /^(?:int|long|double|float|boolean|short|byte|char)\s+\w+$/;

const blank = (text) => text.replace(/[^\n]/g, ' ');
const read = (project, file) => (existsSync(path.join(project, file)) ? readFileSync(path.join(project, file), 'utf8') : null);

/** Comments and the sections that are not the project's own dependencies, blanked; positions unchanged. */
const masked = (xml) => xml.replace(/<!--[\s\S]*?-->/g, blank).replace(/<(dependencyManagement|profiles|build)>[\s\S]*?<\/\1>/g, blank);

function parentVersion(xml) {
  const parent = /<parent>[\s\S]*?<\/parent>/.exec(masked(xml));
  if (!parent || !/<artifactId>\s*spring-boot-starter-parent\s*<\/artifactId>/.test(parent[0])) return null;
  const version = /<version>\s*([^<\s]+)\s*<\/version>/.exec(parent[0]);
  if (!version) return null;
  const start = parent.index + version.index + version[0].indexOf(version[1]);
  return { value: version[1], start, end: start + version[1].length };
}

export function bootVersion(project) {
  const xml = read(project, POM);
  return xml === null ? null : (parentVersion(xml)?.value ?? null);
}

/** Where one dependency of the project is written, whole lines included, or null. */
function find(xml, groupId, artifactId) {
  for (const match of masked(xml).matchAll(/[ \t]*<dependency>[\s\S]*?<\/dependency>[ \t]*\n?/g)) {
    const has = (tag, value) => new RegExp(`<${tag}>\\s*${value.replaceAll('.', '\\.')}\\s*</${tag}>`).test(match[0]);
    if (has('groupId', groupId) && has('artifactId', artifactId)) return { start: match.index, end: match.index + match[0].length };
  }
  return null;
}

const splice = (text, { start, end }, piece) => text.slice(0, start) + piece + text.slice(end);

function add(xml, artifactId, scope) {
  if (find(xml, BOOT, artifactId)) return xml;
  const close = masked(xml).indexOf('</dependencies>');
  if (close < 0) throw new Error(`${POM} has no <dependencies> list to add ${artifactId} to.`);
  const at = xml.lastIndexOf('\n', close) + 1;
  const lines = ['        <dependency>', `            <groupId>${BOOT}</groupId>`, `            <artifactId>${artifactId}</artifactId>`, ...(scope ? [`            <scope>${scope}</scope>`] : []), '        </dependency>'];
  return splice(xml, { start: at, end: at }, `${lines.join('\n')}\n`);
}

/** Renames a dependency; if the new one is already there, the old one is just removed. */
function replace(xml, [groupId, artifactId], replacement) {
  const at = find(xml, groupId, artifactId);
  if (!at) return xml;
  if (find(xml, BOOT, replacement)) return splice(xml, at, '');
  const block = xml
    .slice(at.start, at.end)
    .replace(/<groupId>[^<]*<\/groupId>/, `<groupId>${BOOT}</groupId>`)
    .replace(/<artifactId>[^<]*<\/artifactId>/, `<artifactId>${replacement}</artifactId>`)
    .replace(/\n[ \t]*<version>[^<]*<\/version>/, ''); // the old version number belongs to the old library
  return splice(xml, at, block);
}

const javaFiles = (project, folder) => walk(path.join(project, folder)).filter((f) => f.endsWith('.java')).map((f) => posix(path.relative(project, f))).sort();

/** True if some record has a component of a primitive type. */
function hasPrimitiveRecord(source) {
  const code = source.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ' ').replace(/"(?:\\.|[^"\\\n])*"/g, '""');
  for (const match of code.matchAll(/\brecord\s+\w+\s*(?:<[^(]*>)?\s*\(/g)) {
    let depth = 1;
    let angle = 0;
    let component = '';
    const components = [];
    for (let i = match.index + match[0].length; i < code.length && depth > 0; i++) {
      const c = code[i];
      if (c === '(') depth++;
      else if (c === ')') depth--;
      else if (c === '<') angle++;
      else if (c === '>') angle--;
      if (c === ',' && depth === 1 && angle === 0) {
        components.push(component);
        component = '';
      } else if (depth > 0) component += c;
    }
    components.push(component);
    const bare = (text) => text.replace(/@[\w.]+(?:\s*\((?:[^()]|\([^()]*\))*\))?/g, ' ').replace(/\bfinal\b/g, ' ').trim();
    if (components.some((text) => PRIMITIVE.test(bare(text)))) return true;
  }
  return false;
}

const setting = (properties, key) => new RegExp(`^[ \\t]*${key.replaceAll('.', '\\.')}[ \\t]*[=:][ \\t]*(.*?)[ \\t\\r]*$`, 'm').exec(properties)?.[1];

export function planUpgrade(project) {
  const originalPom = read(project, POM);
  const version = originalPom === null ? null : parentVersion(originalPom);
  if (!version) throw new Error(`${POM} has no spring-boot-starter-parent version.`);
  const properties = read(project, PROPS) ?? '';
  const applied = [];
  const files = new Map();
  let xml = originalPom;
  const rule = (id, what) => applied.push({ id, what });

  xml = splice(xml, version, TARGET);
  rule('version', `Spring Boot ${version.value} → ${TARGET}`);

  if (find(xml, BOOT, 'spring-boot-starter-web')) {
    xml = replace(xml, [BOOT, 'spring-boot-starter-web'], 'spring-boot-starter-webmvc');
    rule('webmvc', 'spring-boot-starter-web → spring-boot-starter-webmvc (the old name is deprecated)');
  }
  if (find(xml, 'org.flywaydb', 'flyway-core')) {
    xml = replace(xml, ['org.flywaydb', 'flyway-core'], 'spring-boot-starter-flyway');
    rule('flyway', 'flyway-core → spring-boot-starter-flyway (without it, migrations no longer run)');
  }
  if (setting(properties, 'spring.h2.console.enabled') === 'true' && !find(xml, BOOT, 'spring-boot-h2console')) {
    xml = add(xml, 'spring-boot-h2console');
    rule('h2console', 'add spring-boot-h2console (without it, /h2-console answers 404)');
  }

  const tests = javaFiles(project, 'backend/src/test/java').filter((file) => read(project, file).includes(`import ${OLD_MOCKMVC};`));
  if (tests.length) {
    xml = add(xml, 'spring-boot-starter-webmvc-test', 'test');
    for (const file of tests) files.set(file, read(project, file).replaceAll(`import ${OLD_MOCKMVC};`, `import ${NEW_MOCKMVC};`));
    rule('mockmvc', `add spring-boot-starter-webmvc-test and update the AutoConfigureMockMvc import in ${tests.length} test file(s)`);
  }
  const records = javaFiles(project, 'backend/src/main/java').some((file) => hasPrimitiveRecord(read(project, file)));
  if (records && setting(properties, NULL_PRIMITIVES) === undefined) {
    const gap = properties && !properties.endsWith('\n') ? '\n' : '';
    files.set(PROPS, `${properties}${gap}${NULL_PRIMITIVES}=false\n`);
    rule('primitives', 'keep the old answer for a missing number or true/false field (Jackson 3 would reject it before validation)');
  }

  return { applied, files: new Map([[POM, xml], ...files]) };
}
