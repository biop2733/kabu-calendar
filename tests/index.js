// `node --test tests/` を Node 22 以降でも動かすための入口。
// Node 21 からフォルダを渡しても中の試験を探さなくなり、`tests/` はモジュールとして読まれる（→ この index.js）。
// ここで tests/*.test.js を名前順にすべて読み込む。試験を足しても、このファイルは直さなくてよい。
import { readdirSync } from 'node:fs';

const dir = new URL('./', import.meta.url);
for (const f of readdirSync(dir).filter(f => f.endsWith('.test.js')).sort()) await import(new URL(f, dir));
