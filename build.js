/* src/ のファイルを1つの index.html にまとめる。サーバーなしで、ファイルを開くだけで動かすため。 */
import { readFileSync, writeFileSync } from 'node:fs';

const read = name => readFileSync(new URL(`src/${name}`, import.meta.url), 'utf8');
const inline = name => read(name)
  .replace(/^import\s[\s\S]*?from\s+'[^']+';\n/gm, '')
  .replace(/^export (?=(async )?(function|const|let) )/gm, '');

const script = ['engine.js', 'data.js', 'advice.js', 'app.js'].map(inline).join('\n');
if (/^(import|export)\s/m.test(script) || script.includes('</script')) throw new Error('1つのファイルにまとめられない記述が残っています');

const html = read('index.html')
  .replace('/*STYLE*/', () => read('style.css'))
  .replace('/*SCRIPT*/', () => `(() => {\n'use strict';\n${script}\n})();`);
writeFileSync(new URL('index.html', import.meta.url), html);
console.log(`index.html ${Math.round(html.length / 1024)} KB`);
