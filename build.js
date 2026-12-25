/*
 * src/ のファイルを1つの index.html にまとめる。サーバーなしで、ファイルを開くだけで動かすため。
 * node build.js demo は、架空のデータ（test/demo/data.js）で demo.html を作る。操作テスト用。
 */
import { readFileSync, writeFileSync } from 'node:fs';

const demo = process.argv[2] === 'demo';
const BANNER = demo ? '操作テスト用。科目・教員・規則・数値はすべて架空です' : '試作版。大学の公開資料から読み取った規則で計算しています。大学の公式な判定ではありません';
const output = demo ? 'demo.html' : 'index.html';

const read = name => readFileSync(new URL(`src/${name}`, import.meta.url), 'utf8');
const inline = name => read(name)
  .replace(/^import\s[\s\S]*?from\s+'[^']+';\n/gm, '')
  .replace(/^export (?=(async )?(function|const|let) )/gm, '');

const script = ['engine.js', demo ? '../test/demo/data.js' : 'data.js', 'advice.js', 'app.js'].map(inline).join('\n');
if (/^(import|export)\s/m.test(script) || script.includes('</script')) throw new Error('1つのファイルにまとめられない記述が残っています');

const html = read('index.html')
  .replace('<!--BANNER-->', BANNER)
  .replace('/*STYLE*/', () => read('style.css'))
  .replace('/*SCRIPT*/', () => `(() => {\n'use strict';\n${script}\n})();`);
writeFileSync(new URL(output, import.meta.url), html);
console.log(`${output} ${Math.round(html.length / 1024)} KB`);
