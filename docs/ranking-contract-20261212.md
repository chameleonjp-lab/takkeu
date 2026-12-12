# 2026年12月12日　ランキングとプレイ回数の公開前検査

対象はタッケウの変更案 #42 です。旧版の照合基準で functions が一致しなかったため、公開を止めたまま、処理の本文・引数・権限を再照合しました。データベースを変更する手順はありません。この変更に公開の承認は含まれません。

## どこを確認したか

比較元の expected-contract.json と production-baseline.json、10月の統計変更、照合用の SQL、GET と HEAD の検査を維持しています。12月分は元の処理を名前・引数・変更前の SHA-256 で限定し、本文の期待値だけを差し替えます。起動時にサーバーから比較基準を作る動作はありません。

実験場の [集計用 SQL 一式](https://github.com/chameleonjp-lab/chameleonjp_lab/tree/75bcba43cbc2a2cfab8cfb8689054d8033d6a6f8/docs/chameleonjp-lab/sql) と [順位の引き継ぎ用 SQL 一式](https://github.com/chameleonjp-lab/chameleonjp_lab/tree/48adcfa2d5976e5b2e0b12a7b7c3c5744640803b/docs/chameleonjp-lab/sql) を使用しました。

|対象|確認方法|
|---|---|
|get_best_score_ranking と get_first_try_ranking|receipt-rank-baseline-v1.sql の指定に従い、順位の参照元を元の game_scores に戻した本文の SHA-256 が旧基準と一致しました。|
|submit_score_idempotent_v1|同じファイルで指定した、受付済み記録の確認2か所と記録復元の呼び出し1か所のみを戻すと旧基準と一致しました。|
|get_takkeu_player_position_v1|restrict-archived-player-lookup-v1.sql の最終定義に一致しました。現行の掲載者を特定してから順位を計算します。|
|get_game_player_counts_v1|tsunawataru-player-aliases-v1.sql の定義に receipt-rank-baseline-v1.sql と dedicated-rank-receipts-v1.sql の参照先変更を順に適用し、全文を照合しました。|
|get_game_play_stats|lab-counted-totals-v1.sql の定義に一致しました。隔離テストで名前ありの回数と匿名の回数、まとめて記録する方式での二重加算の有無を確認しました。|

対象の22処理と読み取り用の8処理を全項目で比較しました。上の6件は本文だけが変わり、権限や引数、所有者には差がありません。呼び出し先の lab_resume_score_v1、lab_scores_for_read_v1、lab_lift_read_v1 もこの調査時点で SQL と本文が一致し、一般利用者から直接実行できないことを確認しました。この3件は今回の個別確認で、従来の自動検査の対象には含まれません。

## 再検査

`npm run test:release-guards` で、変更前の定義、未知の本文、実行権限の変更を一つずつ拒否することを確認します。元の10月版の照合も残しています。実環境の確認には同じコミットの Production release readiness を使い、失敗・未実施のまま公開しません。

今回の照合ではプレイヤーの行の取得、実際の得点送信、公開用の設定変更、#41 の試験機能の有効化を行っていません。

## Supabase の通知処理2件の追加照合

上記6件の照合後、構造変更を通知する event_triggers の差で検査が停止しました。7件のうち pgrst_ddl_watch と pgrst_drop_watch の本文だけが異なりました。[Supabase の公式変更ファイル](https://github.com/supabase/postgres/blob/f401c5198dbb5cf12188fe274af78d5ea40394ac/migrations/db/migrations/20260923021047_update_pgrst_watch_triggers.sql) から各関数の $$ で囲まれた部分を取り出し、前後の空白も含めて SHA-256 を計算し、本番の本文と照合しました。トリガーやルールの対象テーブルに基づいて再読込の通知対象を絞る更新です。

所有者、関数の実行権限の扱い、検索先、対象イベント、有効状態は元の基準と同じです。通知処理7件を引き続き完全一致で検査します。上記 SQL は確認資料です。本番に適用する操作はありません。
