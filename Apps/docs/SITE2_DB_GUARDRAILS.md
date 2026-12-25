# Site2 学習DB接続の権限・実行制限

## 実装するガードレール

- 学習用の専用DBロールを使い、必要な教材スキーマの必要オブジェクトに `SELECT` だけを許可する。既定スキーマや将来追加テーブルに暗黙アクセスできないよう、PUBLIC権限も確認する。
- 接続資格情報はCloudflareのサーバー側Binding/Secretで管理する。ブラウザ応答、ビルド成果物、ログ、エラー本文に接続先や資格情報を含めない。
- APIで `SELECT` または `WITH ... SELECT` の単一文だけを許可し、コメント／文字列／引用識別子を考慮したパーサーで文の終端を判定する。DBロールも読み取り専用にし、アプリ側検査だけに依存しない。
- DB statement timeout、driver query timeout、結果行数と列数の上限を設定する。同時実行枠はPostgreSQLのtransaction-level advisory lockで4枠に制限し、Cloudflare Workerの複数インスタンス間でも共有する。上限超過やtimeout時は部分結果を成功として返さない。
- エラーは入力不正、timeout、接続不能、実行失敗に分類した汎用メッセージで返す。SQL本文、DBホスト、内部例外はログに出さず、予期しない実行失敗を調べる場合も形式を検証した5文字のPostgreSQL SQLSTATEだけを記録する。

具体的な閾値はDB性能とCloudflareの実行制約を測定してから調整する。初期値はstatement timeout 3秒、返却最大500行・100列、APIインスタンスあたり4件、PostgreSQL全体で共有するadvisory lock枠4件。計測結果に応じて管理者と調整する。

## STG検証手順

承認済みのSTG専用接続が利用可能になった後、隔離できる時間帯に次を実施する。

1. `information_schema`等からロールが参照できるオブジェクトを列挙し、許可リスト外のテーブル・スキーマが見えないことを確認する。
2. 対象表のSELECTが成功し、INSERT/UPDATE/DELETE、DDL、複数文、許可外スキーマ参照が拒否されることを確認する。
3. 遅い問い合わせ、行数上限超過、大きな結果、並列要求を実行し、設定したdeadline・件数・同時実行上限で停止または拒否されることを確認する。
4. DB接続pool/CPU/待機数、Site1のAPI latency/error rate、DBの負荷指標を実行前後で記録する。負荷またはSite1への影響が閾値を超えたら即時にSTG bindingを無効化する。
5. レスポンスとログを点検し、SQL全文・資格情報・DB内部エラーが露出しないことを確認する。
6. 代表問題の実行と採点が同じデータスナップショット／トランザクション内で処理されることを確認する。

## 現時点の検証状態

未実施。接続情報、権限、STGの観測情報はこの実行環境から利用できない。この文書は検証計画であり、DB側の読み取り専用権限、範囲外データの遮断、実行時間・件数・同時実行制御、Site1影響の受入証跡を代替しない。DB管理者の承認後に実測値と日時、環境識別子、結果、残リスクを追記する。

検証結果はJobChange #36/#37の一般公開・AWS移行設計に引き継ぐ。DBがSite1と共有の場合、接続poolと負荷影響を継続観測できる運用条件を明記する。

## Query API実装の接続前提

`POST /api/query` は既存のBasic認証middlewareの配下で動き、STG向けCloudflare設定のHyperdrive binding `LEARNING_DB` を参照する。binding未設定・接続不能時は503の `database_unavailable` を返し、SQLiteには切り替えない。binding IDは接続文字列やパスワードではなく環境ごとのHyperdrive設定IDであり、`Apps/wrangler.toml` の `[[env.preview.hyperdrive]]` にSTG用IDを設定する。資格情報はHyperdrive側で保持し、Wrangler設定、アプリ、ログへ接続文字列を置かない。STGブランチのデプロイ後も、実DBへの接続・権限・負荷確認が終わるまでは受け入れ完了としない。

APIは読み取り専用トランザクション、PostgreSQL statement timeout、500行／100列の出力上限、入力サイズ上限、同時実行上限を適用する。Cloudflare側のHyperdrive origin connection limitも同時に調整する。これらのコード上の制御がDBロールの最小権限を代替することはない。


## サービス全体の同時実行枠

APIは、各リクエストがread-only transaction内で固定namespaceの4つのPostgreSQL transaction-level advisory lockのどれかを獲得した場合だけSQLを実行する。ロックはcommit/rollback時に解放されるため、異なるCloudflare Worker isolateからの要求も同じDB上の枠を共有する。枠が満杯なら429を返す。DBロールが `pg_try_advisory_xact_lock(integer, integer)` を実行できること、Cloudflare経由の複数接続間でロックが共有されること、ロック取得がread-only transactionで許可されることをSTGで確認する。実測前は受入完了としない。
