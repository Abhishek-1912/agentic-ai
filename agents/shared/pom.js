// The model may change which libraries the backend uses, and nothing else about the build.
export const POM = 'backend/pom.xml';

const VALUE = '[\\w.\\-${}\\[\\](),]+';
const DEPENDENCY = `\\s*<dependency>(?:\\s*<(groupId|artifactId|version|scope|optional)>${VALUE}</\\1>)+\\s*</dependency>`;
const ONLY_DEPENDENCIES = new RegExp(`^(?:${DEPENDENCY})*\\s*$`);

/** Comments blanked out, positions unchanged. */
const masked = (xml) => xml.replace(/<!--[\s\S]*?-->/g, (c) => c.replace(/[^\n]/g, ' '));

/** Where the one list of dependencies of the project itself begins and ends, or null. */
function block(xml) {
  const code = masked(xml);
  const opened = [...code.matchAll(/<dependencies\b/g)];
  const from = code.indexOf('<dependencies>');
  const to = code.indexOf('</dependencies>');
  if (opened.length !== 1 || from < 0 || to < from) return null;
  const head = code.slice(0, from);
  const nested = ['dependencyManagement', 'profiles', 'build'].some((tag) => head.split(`<${tag}>`).length !== head.split(`</${tag}>`).length);
  if (nested) return null;
  const start = from + '<dependencies>'.length;
  return { inner: code.slice(start, to), before: xml.slice(0, start), after: xml.slice(to) };
}

export function checkPom(before, after) {
  if (/<!DOCTYPE|<!\[CDATA\[/i.test(after)) return ['pom.xml may not use DOCTYPE or CDATA.'];
  const was = block(before);
  const now = block(after);
  if (!was || !now) return ['pom.xml must keep exactly one <dependencies> list directly in the project.'];
  if (was.before !== now.before || was.after !== now.after) return ['Only the entries inside <dependencies> may change. Keep every other character of pom.xml as it is.'];
  if (!ONLY_DEPENDENCIES.test(now.inner)) return ['Inside <dependencies> only <dependency> entries with groupId, artifactId, version, scope and optional are allowed.'];
  if (/<scope>system<\/scope>/.test(now.inner) || /\$\{(env|settings)\./.test(now.inner)) return ['A dependency may not use system scope or values from the environment or settings.'];
  return [];
}
