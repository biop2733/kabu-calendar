import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { buildHtml, checkSources } from '../build.js';

const SHELL = '<head><!--CSP--></head><style>/*STYLE*/</style><script>/*SCRIPT*/</script>';
const FILES = [
  { name: 'core/a.js', text: 'export function fa() { return 1; }\n' },
  { name: 'core/b.js', text: "import { fa } from './a.js';\nexport const fb = () => fa() + 1;\n" }];

test('import 行を消し export を外して1つの script にまとめる', () => {
  const html = buildHtml({ shell: SHELL, css: 'body{}', version: '2026-12-10 12:00', files: FILES });
  assert.match(html, /function fa\(\)/);
  assert.doesNotMatch(html, /^import /m);
  assert.doesNotMatch(html, /^export /m);
  assert.match(html, /body\{\}/);
  assert.match(html, /2026-12-10 12:00/);          // __APP_VERSION__ を置き換える
});

test('CSP のハッシュが script の中身と一致する', () => {
  const html = buildHtml({ shell: SHELL, css: 'body{}', version: '2026-12-10 12:00', files: FILES });
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 1);
  const hash = createHash('sha256').update(scripts[0][1], 'utf8').digest('base64');
  const m = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]*)">/);
  assert.ok(m, 'CSP の meta が無い');
  assert.equal(m[1], `default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; connect-src https://api.github.com; img-src data:; base-uri 'none'; form-action 'none'`);
  assert.doesNotMatch(html, /<!--CSP-->|\/\*STYLE\*\/|\/\*SCRIPT\*\//);   // 差し込み位置が残らない
  // 包んだ script が実際に動く（export を外した後の構文が正しい）
  assert.doesNotThrow(() => new Function(scripts[0][1]));
});

test('トップレベルの名前の重複を止める', () => {
  assert.deepEqual(checkSources([{ name: 'core/a.js', text: 'export function x() {}' }, { name: 'core/b.js', text: 'const x = 1;' }]),
    ['名前の重複: x（core/a.js, core/b.js）']);
  assert.deepEqual(checkSources(FILES), []);
});

test('innerHTML などを止める', () => {
  for (const s of ['el.innerHTML = s', 'el.outerHTML = s', 'el.insertAdjacentHTML("x", s)', 'document.write(s)'])
    assert.equal(checkSources([{ name: 'ui/x.js', text: s }]).length, 1);
});

test('複数行の import と export default を止める', () => {
  assert.equal(checkSources([{ name: 'a.js', text: 'import {\n a } from "./b.js";' }]).length, 1);
  assert.equal(checkSources([{ name: 'a.js', text: 'export default 1;' }]).length, 1);
});
