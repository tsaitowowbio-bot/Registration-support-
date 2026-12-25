# 計算エンジンの約束事（src/engine.js）

画面に出す判定と数字は、すべてここの純粋関数から作る。LLM・日付・DOM・乱数には触れない。
同じ入力には必ず同じ結果を返す。引数は書き換えない。文章は作らず、種類と数値だけを返す。

## 学期

`TermId` は `'2026a'`（前期）か `'2026b'`（後期）。文字列の大小が時間の前後と一致する。

- `nextTerm(term)`：次の学期。
- `termRange(from, to)`：両端を含む配列。
- `gradeLabel(term, entryYear)`：`'3年後期'`。4年を超えたら `'5年前期'` のように続ける。
- `graduationMonth(term)`：その学期の終わりに卒業する年月 `{year, month}`。前期は同年9月、後期は翌年3月。

## 共有データ `World`

```
World  { model: Model, courses: Record<CourseId, Course> }
Model  { totalMin, cap,                         // cap は1学期の履修上限（単位）
         categories: Category[],
         mandatory: CourseId[][],               // 必修。内側の配列は「この中から1つ」
         thesis: { courseIds: CourseId[], minCredits,
                   categoryIds?: CategoryId[] } } // 着手条件に数える区分。省略時はすべて
Category { id, name, min, max?, ruleId }         // max を超えた分は卒業単位に数えない
Course { id, name, categoryId | null,           // null は資格課程など、卒業単位に数えない科目
         credits, countsTowardCap?,             // 省略時 true
         halves: ('a'|'b')[],                   // 開講する学期
         slots: { day: 0..4, period: 1..5 }[],  // 空なら集中講義（重複も通学日も数えない）
         prereqs?: CourseId[], hours,           // hours は授業外学習の推定（時間/週）
         interest,                              // 0..1
         lottery?: boolean }
```

## 本人のデータ `State`

```
State { entryYear, currentTerm: TermId,
        results: { courseId, term, outcome: 'passed' | 'failed' }[],   // currentTerm より前
        placements: Record<CourseId, TermId>,                          // currentTerm 以後の計画
        official: { credits: Record<CategoryId, number> } | null,      // 大学発行の区分別単位
        manual: { id, name, credits, categoryId, posted? }[],          // 本人が入力した単位。posted は公式に反映済み
        reflections: Record<CourseId, { hours: number }>,              // 受講後に記録した実際の時間
        capOverride: Record<TermId, number> }                          // 個別に認められた上限
```

## 関数

- `earnedByCategory(world, state)` → `Record<CategoryId, number>`。合格した科目だけを数える自前計算。
  同じ科目に合格が複数あっても1回だけ数える。
  手動の単位は、posted のものだけを含める。
- `reconcile(world, state)` → `{ categoryId, official, own, diff }[]`。`diff = own - official`。差があるものだけ。
  `official` が null なら空配列。
- `mismatchCandidates(world, state)` → `{ courseId, from, to }[]`。
  `from` で自前が多く `to` で自前が少なく、その科目1つを移すと両方の差の絶対値が減るもの。
  移すと両方の差が 0 になるものを先に並べる。同順位は id 順。
- `creditsBeforeTerm(world, state, term)`：term が始まる前の単位の見込み。thesis の判定と同じ数え方
  （区分の max を超えた分と、下の「余分な必修」は数えない。thesis.categoryIds があればその区分だけ）。
  thesis の Issue の `credits` は、この値と必ず一致する。
- `calibration(world, state)` → `{ factor, count }`。記録した時間 ÷ 推定時間 の中央値。
  記録が3件未満か、推定が 0 の科目しかないときは factor 1（count は件数のまま）。
- `courseHours(world, state, courseId)`：記録があればその値、なければ 推定×factor。
- `termHours(world, state, term)`：その学期の科目の合計。過去は results（不合格も含む）、今後は placements。
- `pastHoursRange(world, state)` → `{ min, max } | null`。results のある学期ごとの合計から。
- `termCredits(world, state, term)`：CAP に数える単位（今後の学期）。
- `termDays(world, state, term)`：授業のある曜日の数。
- `planIssues(world, state)` → `Issue[]`。学期順。
  - `{ kind:'conflict', term, day, period, courseIds }`（1コマにつき1件）
  - `{ kind:'cap', term, credits, cap }`（capOverride があればそれを使う）
  - `{ kind:'notOffered', term, courseId }`
  - `{ kind:'prereq', term, courseId, missing }`（先修科目は、合格済みか、より前の学期に計画済みなら満たす）
  - `{ kind:'repeat', term, courseId }`（合格済みの科目を計画している）
  - `{ kind:'thesis', term, credits, minCredits, missing }`
    thesis.courseIds のうち最も早い学期について、その前の学期末の単位数（基準の修得単位＋手動＋それ以前の計画。
    categoryId が null の科目は除く）が minCredits 未満、または thesis 以外の必修グループが未履修なら出す。
    `missing` は未履修グループの配列（CourseId[][]）。
- `progress(world, state)` →
  `{ basis:'official'|'own', rows, total:{ earned, manual, planned, counted, min, short }, missingMandatory }`
  - 修得済みの値は official があれば official、なければ自前計算。
  - `rows[]`：`{ categoryId, min, max, earned, manual, planned, counted, short, status }`。
    `counted = min(earned+manual+planned, max ?? ∞)`、`short = max(0, min - counted)`。
    status は、earned だけで min 以上なら `'done'`、counted が min 以上なら `'planned'`、それ以外は `'short'`。
    合格済みの科目を計画していても planned には足さない。
  - manual は posted でないものだけ。posted は公式（または自前計算）の側に入っているため。
  - 余分な必修：「この中から1つ」のグループでは、計画の科目を2つ目以降は planned に足さない
    （グループの1科目に合格していれば、計画の分は足さない。複数を計画していれば、早い学期、次に id 順の1つだけ）。
    余りが卒業単位になるかは便覧から断定できないので、少ないほうで計算する。solve も同じ数え方をする。
  - `total.counted` は rows の counted の合計、`total.short = max(0, totalMin - counted)`。
  - `missingMandatory`：合格も計画もされていない必修グループ（CourseId[][]）。
- `assess(world, state)` → `{ verdict, progress, issues, mismatches }`。verdict は次の順で最初に当てはまるもの。
  `'mismatch'`（公式と不一致）→ `'short'`（単位か必修が不足）→ `'issues'`（足りるが計画が実行できない）→
  `'complete'`（計画がなくても要件を満たす）→ `'meets'`。
- `graduationTerm(world, state)`：計画の最後の学期（計画が空なら currentTerm の前の学期）。verdict は見ない。
- `planMetrics(world, state)` →
  `{ interest, peak:{ term, hours }|null, days: Record<TermId, number>, credits: Record<TermId, number> }`。
  interest は、必修と thesis と categoryId null を除く計画科目の、単位で重みづけした平均（なければ 0）。
- `solve(world, state, options)` → `{ placements, state, feasible }`
  - `options { terms: TermId[], weights:{ interest, balance, days, stay? }, locked?: TermId[], forced?: CourseId[], exclude?: CourseId[] }`
  - locked の学期は今の計画のまま動かさない。forced は必ずどこかの学期に入れる。exclude は新しく入れない。
  - feasible は「assess の verdict が 'meets' か 'complete'（mismatch は無視して判断）で、forced が全部入っている」。
  - `stay`（省略時 0）は、`state.placements` からの変更（追加・削除・移動）を少なくする重み。
    もしも の試算で使う。stay が他より十分大きいときは、必要な変更だけをした案になること。
  - `terms` に含まれない学期の計画は、そのまま残して単位・先修・重複の判断に使う。
  - feasible な案の中で、重みに応じて 関心を高く・最も重い学期を軽く・通学日を少なく する。
    必要以上に単位を増やさない。重み 0 の項目は結果に影響しない。
  - 学期は最大6つ、候補科目は約40。1回 300ms 以内。最適の保証はしないが、小さな問題では総当たりと一致すること。
- `earliestPlan(world, state, options)` →
  `{ graduation: TermId, placements, state } | null`。options は solve と同じで、terms の代わりに
  `from, latest, blocked?: TermId[]`。from から1学期ずつ終わりを延ばし、最初に feasible になった案を返す。
- `afterFailing(world, state, courseId)`：currentTerm のその科目を落とした State。
  results に failed を足し、placements から外す。その学期の残りの科目は placements に残す。
  （currentTerm に failed がある科目は、同じ学期に入れ直せない。solve もこれを守る。）
- `lotteryFallbacks(world, state, courseId)` → `{ courseId, verdict }[]`。
  抽選に落ちたときの代わり。同じ学期に開講し、同じ区分で、入れても planIssues が増えない未履修の科目。
  元の科目が「この中から1つ」の必修なら、同じグループの科目を先に並べる。次に verdict の良い順、関心の高い順。
  verdict は差し替えた後の assess の結果。
- `diffPlacements(before, after)` → `{ added:[{courseId, term}], removed:[{courseId, term}], moved:[{courseId, from, to}] }`。

## 実在の便覧に合わせた拡張（すべて省略できる。省略時の結果は、上の約束事と1つも変わらない）

神戸大学理学部生物学科 2025年度入学者の規則を表すために要るもの。

### 時間割
- `Course.slots[].q?: 1 | 2`：学期の前半（1）か後半（2）のクォーターだけの授業。省略時は両方。
  同じ曜限でも、クォーターが違えば重ならない。1科目が前半と後半で別の曜限を持つこともある。
- `conflict` の Issue は `quarters: (1|2)[]` を持つ（省略時の科目どうしなら [1,2]）。
  前半と後半で重なる科目の組が同じなら1件にまとめ、違えば別の Issue にする。
- `termDays` は、どちらかのクォーターに授業がある曜日の数。

### 学年
- `State.firstYear?: number`：1年次として数え始める年度。省略時は entryYear。休学した人は entryYear より後になる。
- `Course.year?: number`：配当年次。`学期の年度 - firstYear + 1 < year` の学期には置けない。
  planIssues は `{ kind:'tooEarly', term, courseId, year }` を返し、solve は置かない。
- `studyYear(state, term)`：その学期の年次（数）。`gradeLabel` は今のまま（呼ぶ側が firstYear を渡す）。

### 履修上限
- `Model.capYear?: number`：1年度（前期＋後期）に登録できる単位。
  `{ kind:'capYear', term, year, credits, cap }`。term は、その年度で計画のある最後の学期。
  currentTerm が後期のときは、同じ年度の前期の results（不合格も、CAP に数える科目だけ）を足す。
- `capOverride` のキーに年度（`'2027'`）を書くと、capYear を上書きする。
- `yearCredits(world, state, year)`：その年度に登録する単位。

### 区分
- `Model.groups?: { id, name, categoryIds, min, max?, ruleId }[]`：複数の区分を合わせた下限と上限。
  区分ごとの counted を足してから、max で頭打ちにする。1つの区分は、多くても1つの group に入る。
  - `progress().groups`：`{ groupId, min, max, counted, raw, short }[]`（raw は頭打ちにする前）。省略時は空配列。
  - `total.counted` は、group に入る区分については group の counted を使う。
  - group の short があれば verdict は 'short'。
- `Model.exclusive?: CourseId[][]`：同じ組からは1つだけ卒業単位に数える（合格済みを優先し、次に早い学期、次に id 順）。
  - 修得単位の自前計算（earnedByCategory）でも1つだけ数える（単位の大きいもの、同じなら id 順）。
  - 計画で2つ目以降になる科目について `{ kind:'exclusive', term, courseId, with }` を出す（with は数えるほうの科目）。
    「この中から1つ」の必修グループと同じ組が両方に書かれることがある。
- `Model.atLeast?: { id, name, courseIds, minCredits, ruleId }[]`：この科目の中から minCredits 以上。
  exclusive で数えない科目は足さない。`progress().atLeast`：`{ id, minCredits, credits, short }[]`。short があれば verdict は 'short'。

### 特別研究の着手条件
- `thesis.minCredits` は省略できる（省略時 0）。
- `thesis.minByCategory?: Record<CategoryId, number>` と `thesis.minByGroup?: Record<GroupId, number>`：
  着手する学期の前までに要る単位。thesis の Issue に `shortfalls: { categoryId? , groupId?, credits, min }[]` を足す（なければ空配列）。
  shortfalls が空でなければ Issue を出す。
- thesis の科目どうしの順番は、これまでどおり prereqs で表す。

### solve と earliestPlan
- 上のすべてを制約として守る。exclusive の2つ目は入れない。
- 学期は最大 12、候補科目は約 110 を想定する。ブラウザで1回 500ms 以内を目標にする。
- 今の計画を残す重み（stay）が大きいときは、これまでどおり変更の少ない案にする。
- `Course.halves` が空の科目（その年度に開講のない科目）は、計画に入れない。
- `options.hold?: CourseId[]`：今の置き場所のまま動かさない科目。解く学期に置いてある科目は、locked の学期の科目と同じく固定し、同じ学期の他の科目は動かせる。置いていない、合格済み、今の学期に落として今の学期に置いたままの科目は、固定しない。earliestPlan も同じで、固定する科目の学期より前は卒業の候補にしない（blocked の学期に置いた科目は固定しない）。

### afterFailing・lotteryFallbacks・diffPlacements
- 新しい制約の下でも同じ意味で動く。lotteryFallbacks は exclusive の相手も候補にしてよい。
