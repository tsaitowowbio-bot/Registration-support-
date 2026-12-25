# 画面モック v2：UI改善メモ

v1 の課題は「1画面の情報が多すぎて、どこを見ればいいか分からない」だった。
調べた知見から5つのルールを決め、全画面に同じ形で当てた。

## 決めたルール

| # | ルール | 根拠 |
|---|---|---|
| 1 | **画面の先頭に「問い」と「答え」を1つ置く。** 結論を先に書き、詳細は後ろに回す | NN/g「Inverted Pyramid」：最も重要な情報（結論）を最初に置けば、どこで読むのをやめても要点が伝わる |
| 2 | **目立つ枠（答えカード）は1画面に1つ。強調ボタンも1つ。** 複数あるときは優先度の最も高いものだけを出す | GOV.UK Design System「Notification banner」：1ページに複数のバナーを出さず、まとめるか、最優先のものだけ出す。Material Design「Buttons」：1つのレイアウトに目立つボタンは1つ |
| 3 | **詳細は2段目まで。** 出典・照合の数値・授業計画などは、開いたときだけ見せる | NN/g「Progressive Disclosure」：最初は重要な選択肢だけ見せ、詳細は求められたときに出す。3段以上は迷いやすいので避ける |
| 4 | **色は問題があるときだけ使い、必ず記号と文字を添える。正常なものは目立たせない** | NN/g「Dashboards: preattentive」：色は他の手がかりを補強する用途に限る（色覚の多様性）。NN/g「Complex applications」：不要な要素を減らすことが、重要な情報を目立たせる最も効果的な方法になりうる |
| 5 | **見出しに結論や件数を入れる。** 見出しだけ拾い読みしても内容が分かるようにする | NN/g「Layer-cake scanning pattern」：利用者は主に見出しを拾い読みする。見出しが内容を正しく要約していることが条件 |

補足：ダッシュボードには「目的の達成に必要な情報だけを1画面に集める」（Stephen Few）。ホームはこの考え方で、残りは各画面に任せた。

## 画面ごとの変更

| 画面 | 問い | 答えの例 | 2段目に回したもの |
|---|---|---|---|
| ホーム | いま、やること | 「木2限で『生態学』と『科学哲学』が重なっています」＋「時間割で直す」 | ほかのタスク（件数だけ表示）。進捗バーは卒業進捗の画面に集約 |
| 卒業進捗 | 卒業できる？ | 「計画どおりに履修すれば、卒業要件をすべて満たします」 | アプリ計算・計画込みの列（チェックで表示）、出典、手動入力の単位。完了した区分は灰色にする |
| 履修計画 | どのプランで進める？ | 「プランA 関心重視で進めています」 | what-if・逆算・重みの調整。3案は3つの指標だけで比較する |
| 時間割 | このまま登録できる？ | 「できません。木2限で2科目が重なっています」＋外す科目の選択肢 | 科目の候補（ボタンで開く）。コマの中の区分・単位の文字は色と凡例に置き換え |
| 科目 | （曜限・単位・担当） | 科目名＋「何の単位になるか・負荷・今年の変更」の3行 | 授業計画、iCal、出典、振り返り |
| 教員 | 関心に合いそうな指導教員は？ | 「いちばん近いのは佐藤 由紀 教授」＋「逆算して計画する」 | 2位以下の教員の詳細（開閉式）、研究費・卒論・本人の特定方法 |
| 要確認リスト | 教務に確認すること | 「確認が必要なルールが3件あります」＋「まとめて質問文を作る」 | 各ルールの原文・出典・確からしさ |
| データ | 成績データは最新？ | 「2026前期までの成績を取り込み済みです」 | 共有データの検証状態 |

全体の変更：

- 上部バーから適用便覧と検証状態のタグを外した。未照合（①）のときだけ警告を出す。
- 状態タグは押せないものとし、「出典」はリンクの見た目に変えた（GOV.UK「Tag」：タグは状態の表示だけに使い、押せるようにしない）。
- 左メニューを「主な4画面／調べる／確認・設定」に分けた。赤い印は問題があるときだけ付ける。

## 出典

- [Inverted Pyramid: Writing for Comprehension — NN/G](https://www.nngroup.com/articles/inverted-pyramid/)
- [Progressive Disclosure — NN/G](https://www.nngroup.com/articles/progressive-disclosure/)
- [The Layer-Cake Pattern of Scanning Content on the Web — NN/G](https://www.nngroup.com/articles/layer-cake-pattern-scanning/)
- [Dashboards: Making Charts and Graphs Easier to Understand — NN/G](https://www.nngroup.com/articles/dashboards-preattentive/)
- [8 Design Guidelines for Complex Applications — NN/G](https://www.nngroup.com/articles/complex-application-design/)
- [Notification banner — GOV.UK Design System](https://design-system.service.gov.uk/components/notification-banner/)
- [Tag — GOV.UK Design System](https://design-system.service.gov.uk/components/tag/)
- [Question pages（one thing per page）— GOV.UK Design System](https://design-system.service.gov.uk/patterns/question-pages)
- [Buttons — Material Design](https://material.io/go/design-buttons)
- Stephen Few, *Information Dashboard Design*（ダッシュボードの定義）

注：NN/g と GOV.UK のページは作業環境のネットワーク制限で本文を開けず、検索結果の要約で内容を確認した。

---

# v3：ごちゃつきの解消と、負荷グラフの作り直し

## 1. 箱を減らし、余白で区切る

v2 の見にくさの主な原因は、枠線つきのカードが多すぎることだった。

**根拠**
- NN/g「Proximity」：近接（余白の量）によるグループ化は、色や形の手がかりより強く働く。
- NN/g「Common Region」：枠で囲むのは、余白だけでは足りないときに使う強い手がかり。使いすぎると画面が散らかる。
- NN/g「Cards」：同じ種類の項目を並べるならカードよりリストのほうが拾い読みしやすい。比べる用途には表が向く。

**変更点**
- 背景を白一色にした。枠で囲むのは時間割のマス目だけとし、それ以外は余白と細い区切り線で分けた。
- 「答え」はカードに入れず、ページ先頭の大きな文にした。
- 教員・要確認・今日の授業はリスト形式にした。行全体を押せるようにし、右端に「›」を付けた。下線つきのリンクは減らした。
- 3つの案の比較をカードから表に変えた。
- 時間割で色を付けるのは「必修」だけにした（強調の手法：1つを色付きにし、残りは灰色）。
- ページ名の見出しは画面上から外した（左メニューで分かるため。読み上げ用には残している）。所属はサイドバーの下に移した。

## 2. 負荷の棒グラフ → ブレットグラフ

学期ごとの負荷を棒で並べただけだと、「その数字が重いのか」が読み取れなかった。

ブレットグラフ（Stephen Few が、メーターやゲージの代わりとして考案）は、棒の後ろに「質的な範囲」と「比較の目印」を重ねて、1本で良し悪しが分かるようにする形式。

| 要素 | このアプリでの意味 |
|---|---|
| 棒 | その学期の負荷（推定） |
| 灰色の帯 | これまで（修得済みの学期）の自分の負荷の範囲 |
| 縦線 | これまでで一番重かった学期 |
| 右側の文 | 判定（これまでより重い／同じくらい／軽い）と、重くしている科目や出来事 |

**その他の決めごと**
- これまでの学期は帯にまとめ、グラフに並べるのはこれからの3学期だけにした。
- 目盛りは0始まりにした（棒の長さと値が比例するように）。
- 「これまでより重い」は黄色と「!」の文字で示す。黄色は背景とのコントラストが低いため、文字と数値を必ず添える（dataviz の色検証スクリプトで確認済み）。

**出典**
- [Proximity Principle in Visual Design — NN/G](https://www.nngroup.com/articles/gestalt-proximity/)
- [The Principle of Common Region — NN/G](https://www.nngroup.com/articles/common-region/)
- [Cards: UI-Component Definition — NN/G](https://www.nngroup.com/articles/cards-component/)
- Stephen Few, *Bullet Graph Design Specification*（Perceptual Edge, 2013）
