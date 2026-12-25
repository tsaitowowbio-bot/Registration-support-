/* 本物のデータの index.html を、実際のブラウザで操作して確かめる。Playwright が必要: npm run test:screens */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const require = createRequire(`${execSync('npm root -g').toString().trim()}/`);
const { chromium } = require('playwright');
const url = new URL('../index.html', import.meta.url).href;
const ROUTES = ['home', 'progress', 'plan', 'plan/compare', 'plan/if', 'timetable', 'timetable/2028b', 'timetable/2030a', 'courses', 'courses/past', 'course/l-morph', 'course/l-mol', 'course/k-hum-aw2', 'course/f-info', 'course/t-a', 'teachers', 'questions', 'check', 'settings', 'settings/official', 'feedback/R-sel3', 'feedback', 'more', 'teacher/x', 'nope'];
const browser = await chromium.launch();
const PC = { width: 1280, height: 860 }, PHONE = { width: 390, height: 844 };
let failed = 0;
const waiting = [];
const check = (name, viewport, today, run) => waiting.push(async () => {
  const context = await browser.newContext({ viewport, acceptDownloads: true });
  const page = await context.newPage();
  await page.clock.setFixedTime(new Date(`${today}T09:00:00`));
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const go = async r => { await page.goto(`${url}#${r}`); await page.waitForFunction(() => !document.body.innerText.includes('計算しています…')); };
  const title = () => page.locator('.answer h1 span:last-child').innerText();
  const body = () => page.locator('#page').innerText();
  const start = async (term = '2027a') => { await page.goto(url); await page.selectOption('#start', term); await page.click('[data-act=start]'); };
  try { await run({ page, go, title, body, start }); assert.deepEqual(errors, []); console.log(`ok   ${name}`); }
  catch (e) { failed++; console.log(`FAIL ${name}\n     ${e.message}`); }
  await context.close();
});

for (const [label, size] of [['PC', PC], ['スマホ', PHONE], ['小さいスマホ', { width: 340, height: 640 }]])
  check(`${label}：全画面がエラーなしで出て、横にはみ出さず、強調ボタンは1つまで`, size, '2026-12-25', async ({ page, go, start }) => {
    await start();
    for (const r of ROUTES) {
      await go(r);
      assert.equal(await page.locator('#page h1').count(), 1, r);
      assert.ok(await page.locator('#page .btn.pri').count() <= 1, `${r} 強調ボタン`);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${r} 横はみ出し`);
      assert.ok(!/undefined|NaN|\[object|架空|null/.test(await page.locator('body').innerText()), `${r} 値の抜け`);
    }
  });

check('最初は受け始める学期だけを聞き、次の学期を選んでおく', PHONE, '2026-12-25', async ({ page, go, title }) => {
  await go('timetable');
  assert.match(await title(), /いつから受けますか/);
  assert.equal(await page.inputValue('#start'), '2027a');
  assert.equal(await page.locator('#bottom').isVisible(), false);
  await page.click('[data-act=start]');
  assert.match(await title(), /自分で抽選に申し込む必要がありそう/);
  await page.reload();
  assert.match(await title(), /自分で抽選に申し込む必要がありそう/);
});

check('卒業の見込みは参考と示し、在学年数を添える。全部見比べると参考が外れる', PC, '2026-12-25', async ({ page, go, title, body, start }) => {
  await start(); await go('progress');
  assert.match(await title(), /2031年3月に卒業できます/);
  assert.match(await body(), /この結果は参考です/);
  assert.match(await body(), /4年以上の在学/);
  await go('check');
  const n = await page.locator('#page [data-act=rule]').count();
  for (let i = 0; i < n; i++) { await page.locator('#page [data-act=rule]').nth(i).click(); await page.click('#sheet [data-act=check]'); }
  assert.match(await title(), /すべて見比べました/);
  await go('progress');
  assert.doesNotMatch(await body(), /この結果は参考です/);
});

check('続きの科目はまとめて動かせて、外すと足りないものが出て、直した案で戻せる', PC, '2026-12-25', async ({ page, go, title, start }) => {
  await start(); await go('plan');
  await page.locator('.term summary').first().click();
  await page.click('[data-arg="b-cell1,b-cell2"]'); await page.click('#sheet [data-act=remove]');
  assert.match(await title(), /条件に届きません/);
  await page.click('[data-act=repair]'); await page.click('#sheet [data-act=adoptSheet]');
  assert.match(await title(), /卒業できます/);
});

check('時間割はクォーターごとに見られ、空きマスから足せて、重なりはどちらかを選んで直せる', PHONE, '2026-12-25', async ({ page, go, title, body, start }) => {
  await start(); await go('timetable');
  assert.match(await body(), /細胞生物学基礎1/); assert.doesNotMatch(await page.locator('.grid').innerText(), /細胞生物学基礎2/);
  await page.click('[data-act=quarter][data-arg="2"]');
  assert.match(await page.locator('.grid').innerText(), /細胞生物学基礎2/);
  await page.click('[data-act=quarter][data-arg="1"]');
  await page.click('[data-act=pickSlot][data-arg="2027a,1,4,1"]');
  await page.click('#sheet [data-arg="p-m1,2027a"]');
  assert.match(await page.locator('.grid').innerText(), /力学基礎1/);
  await go('course/m-c1'); await page.click('#page [data-act=course]'); await page.click('#sheet details summary').catch(() => {}); await page.click('#sheet [data-arg="m-c1,2027a"]');
  await go('timetable');
  assert.match(await title(), /火曜2限（第1クォーター）で、2科目が重なっています/);
  await page.click('[data-act=keep] >> nth=0');
  assert.match(await title(), /重なりも上限超えもありません/);
});

check('申し込み方は、教務の回答で変わる', PC, '2026-12-25', async ({ page, go, body, start }) => {
  await start(); await go('timetable');
  assert.match(await body(), /12科目は、学期が始まる前の3月に抽選/);
  await go('questions'); await page.click('[data-act=rule][data-arg=R-retake]'); await page.click('#sheet [data-arg="R-retake,other"]');
  await go('timetable');
  assert.match(await body(), /大学が登録する/);
  assert.doesNotMatch(await body(), /12科目は/);
});

check('気になる科目に印を付けると、優先した案を選べる', PC, '2026-12-25', async ({ page, go, body, title, start }) => {
  await start(); await go('plan/compare');
  assert.doesNotMatch(await body(), /気になる科目を優先/);
  await go('course/l-ecoenv'); await page.click('[data-act=star]');
  await go('plan/compare'); await page.click('text=気になる科目を優先');
  await page.click('[data-act=adoptCompare]');
  assert.match(await title(), /卒業できます/);
  await go('course/l-ecoenv');
  assert.match(await title(), /に取る計画です/);
});

check('学期が終わると結果を聞き、次の学期へ進む', PHONE, '2027-10-05', async ({ page, go, title, body, start }) => {
  await start('2027a'); await go('home');
  assert.match(await title(), /2027年前期の結果を入れてください/);
  await page.click('#page .btn.pri');
  await page.click('[data-act=closeTerm]');
  await page.selectOption('[data-result="b-cell1"]', 'failed');
  await page.click('[data-act=saveTerm]');
  await go('progress');
  assert.match(await title(), /条件に届きません/);
  assert.match(await body(), /細胞生物学基礎1/);
  await go('plan'); await page.click('[data-act=repair]'); await page.click('[data-act=adoptSheet]');
  assert.match(await title(), /卒業できます/);
});

check('前に取った科目を入れられ、書き出して戻せる', PC, '2026-12-25', async ({ page, go, body, start }) => {
  await start(); await go('settings');
  await page.click('#page [data-act=earlier]'); await page.click('#sheet summary:has-text("英語")'); await page.check('#sheet input[value=e-ca1]'); await page.click('[data-act=saveEarlier]');
  await go('courses/past'); assert.match(await body(), /1科目を修得/);
  await go('settings');
  const [file] = await Promise.all([page.waitForEvent('download'), page.click('[data-act=export]')]);
  const saved = readFileSync(await file.path());
  await page.click('[data-act=reset]');
  await page.setInputFiles('input[type=file]', { name: 'plan.json', mimeType: 'application/json', buffer: saved });
  await go('courses/past'); assert.match(await body(), /1科目を修得/);
});

await Promise.all(Array.from({ length: 4 }, async () => { while (waiting.length) await waiting.shift()(); }));
await browser.close();
console.log(failed ? `${failed}件 失敗` : 'すべて成功');
process.exit(failed ? 1 : 0);
