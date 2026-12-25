# 最新DBモードの画面動作

画面の「実行データ」選択肢は通常SQLiteスナップショットで起動する。PostgreSQL互換性検証済みIDだけが最新DBモードを選べる。`postgres-problem-status.json` に登録されない問題はSQLiteのまま実行する。

最新DBモードでは、SQL実行は認証付き `POST /api/query`、補完候補のスキーマは認証付き `GET /api/query` から取得する。採点時には回答SQLと採点SQLを同じPOSTへ送り、APIは同一の読み取り専用repeatable-read transaction内で評価する。実行中表示、結果表示、入力・timeout・過大結果・接続エラーを分けて示す。接続失敗時にSQLiteを呼び出さず、エラーを表示する。

既存の問題文、利用テーブル、必要カラム、解答表示、進捗保存は問題データと現行進捗機能を利用する。最新モードで正解した場合も同じ問題IDで進捗を保存する。SQLiteモードへ戻すとSQLiteスキーマから補完候補を再取得する。

最新DBモードの利用可否とPostgreSQL問題の対応表は、STGで互換性検証を実行するまで空にする。空の状態では最新DBの選択肢は無効であり、接続先がない状態を検証済みとして表示しない。


画面スモークは `playwright-browser-verify` でローカルSQLite実行と最新DB接続失敗時の表示を確認する。最新DB成功時のブラウザ採点はSTG Hyperdrive接続後に行う。
