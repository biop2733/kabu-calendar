// src/ の各ファイルを1つの index.html にまとめる。`node build.js` で実行する。
// - JS は FILES の順につなぎ、import 行を消し、export を外して、(() => { 'use strict'; … })(); で包む
// - CSP の script-src には、つないだ script の sha256 を入れる
// - checkSources にエラーがあれば index.html を書かずに終了コード1
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

// つなぐ順（src/ からの相対）。ui/app.js を常に最後に置く
export const FILES = [
  'core/util.js',
  'core/holidays.js',
  'core/market.js',
  'core/daterule.js',
  'core/model.js',
  'core/stocks.js',
  'core/merge.js',
  'core/search.js',
  'core/export.js',
  'core/daily.js',
  'store/github.js',
  'store/local.js',
  'store/sync.js',
  'ui/dom.js',
  'ui/view-settings.js',
  'ui/view-detail.js',
  'ui/view-stocks.js',
  'ui/view-month.js',
  'ui/view-notes.js',
  'ui/view-home.js',
  'ui/view-reviews.js',
  'ui/view-search.js',
  'ui/app.js',
];

// build が script の先頭で定義する名前（ソースでは定義しない）
const RESERVED = ['APP_VERSION'];

// 1行の import { a, b } from './x.js'; だけを許す
const IMPORT_LINE = /^import\s*\{[^}\n]*\}\s*from\s*(['"])[^'"\n]+\1\s*;?[ \t]*$/;
const IMPORT_LINE_G = new RegExp(IMPORT_LINE.source, 'gm');
const EXPORT_DECL = /^export\s+(?=(?:async\s+)?function\b|const\b|let\b|class\b)/gm;
// トップレベルの名前：行頭の function／async function／const／let／class（export 付きを含む）
const NAME_DECL = /^(?:export\s+)?(?:(?:async\s+)?function\b\s*\*?\s*|(?:const|let|class)\s+)([A-Za-z_$][\w$]*)/;
const FORBIDDEN = [
  [/\.\s*innerHTML\b/, 'innerHTML'],
  [/\.\s*outerHTML\b/, 'outerHTML'],
  [/\binsertAdjacentHTML\b/, 'insertAdjacentHTML'],
  [/\bdocument\s*\.\s*write(?:ln)?\s*\(/, 'document.write'],
];

const normalize = s => String(s).replace(/^﻿/, '').replace(/\r\n?/g, '\n');

export function checkSources(files) {
  const errors = [];
  const where = new Map(RESERVED.map(n => [n, ['build.js']]));
  for (const { name, text } of files) {
    normalize(text).split('\n').forEach((line, i) => {
      const at = `${name} ${i + 1}行目`;
      if (/^import\b/.test(line) && !IMPORT_LINE.test(line)) errors.push(`import は1行の「import { a } from './x.js';」で書く（${at}）`);
      if (/^export\s+default\b/.test(line)) errors.push(`export default は使わない（${at}）`);
      else if (/^export\b/.test(line) && !/^export\s+(?:async\s+function|function|const|let|class)\b/.test(line)) errors.push(`export は function／const／let／class に付ける（${at}）`);
      for (const [re, label] of FORBIDDEN) if (re.test(line)) errors.push(`${label} は使わない（${at}）`);
      if (/<\/script/i.test(line)) errors.push(`</script を書かない（${at}）`);
      const m = line.match(NAME_DECL);
      if (m) {
        if (!where.has(m[1])) where.set(m[1], []);
        where.get(m[1]).push(name);
      }
    });
  }
  for (const [n, list] of where) if (list.length > 1) errors.push(`名前の重複: ${n}（${list.join(', ')}）`);
  return errors;
}

function stripModule(text) {
  return normalize(text).replace(IMPORT_LINE_G, '').replace(EXPORT_DECL, '');
}

export function buildHtml({ shell, css, files, version }) {
  const v = String(version);
  const body = files.map(f => `// ---- ${f.name} ----\n${stripModule(f.text)}`).join('\n');
  const script = `(() => {\n'use strict';\nconst APP_VERSION = ${JSON.stringify(v)};\n${body}\n})();\n`.replaceAll('__APP_VERSION__', () => v);
  const hash = createHash('sha256').update(script, 'utf8').digest('base64');
  const csp = `default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; connect-src https://api.github.com; img-src data:; base-uri 'none'; form-action 'none'`;
  const fill = {
    '<!--CSP-->': `<meta http-equiv="Content-Security-Policy" content="${csp}">`,
    '/*STYLE*/': normalize(css),
    '/*SCRIPT*/': script,
  };
  // 差し込み位置はそれぞれ1回だけ。差し込んだ中身に同じ文字列があっても二重に置き換えない
  const parts = normalize(shell).split(/(<!--CSP-->|\/\*STYLE\*\/|\/\*SCRIPT\*\/)/);
  for (const k of Object.keys(fill)) {
    const n = parts.filter((p, i) => i % 2 === 1 && p === k).length;
    if (n !== 1) throw new Error(`shell.html の ${k} が ${n} 個（1個にする）`);
  }
  return parts.map((p, i) => (i % 2 === 1 ? fill[p] : p.replaceAll('__APP_VERSION__', () => v))).join('');
}

// 日本時間の 'YYYY-MM-DD HH:MM'
function stamp(now) {
  return new Date(now.getTime() + 9 * 3600 * 1000).toISOString().slice(0, 16).replace('T', ' ');
}

function main() {
  const root = path.dirname(fileURLToPath(import.meta.url));
  const read = p => readFileSync(path.join(root, 'src', p), 'utf8');
  const files = FILES.map(name => ({ name, text: read(name) }));
  const errors = checkSources(files);
  if (errors.length) {
    console.error(errors.join('\n'));
    console.error(`エラー ${errors.length} 件。index.html は書いていない`);
    process.exitCode = 1;
    return;
  }
  const html = buildHtml({ shell: read('shell.html'), css: read('style.css'), files, version: stamp(new Date()) });
  writeFileSync(path.join(root, 'index.html'), html, 'utf8');
  console.log(`index.html を書いた（JS ${files.length} ファイル、${Buffer.byteLength(html, 'utf8')} バイト）`);
}

const self = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]).toLowerCase() === self.toLowerCase()) main();
