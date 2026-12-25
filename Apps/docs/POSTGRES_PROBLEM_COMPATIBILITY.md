# PostgreSQL問題互換性の検証

## 現在の区分

`Apps/data/problems.json` の100問は、CSV由来のSQLiteに対して生成・検証された問題であり、現時点では全件SQLite専用として扱う。SQL本文に明らかなSQLite専用関数が見当たらないことだけを根拠に、PostgreSQL対応済みとは判定しない。

最新DBモードへ初期移行できる問題は、PostgreSQL上で解答例SQLと採点SQLの両方を実行し、同じread-only repeatable-read transactionのデータ時点で比較条件を満たしたものに限る。その他は既存SQLiteモードを維持する。接続できない場合もSQLite結果を最新値として扱わない。

## 再現可能な検証

依存関係を `Apps/` でインストールした後、DB管理者が用意したSTG専用の読み取り専用接続を環境変数 `LEARNING_DATABASE_URL` に安全に設定する。URLをコマンド引数やログへ書かない。

```sh
cd Apps
node scripts/validate_postgres_problems.mjs
node scripts/validate_postgres_problems.mjs mvp-001 mvp-002
node scripts/validate_postgres_problems.mjs --write-status
```

テストは `node --test Apps/tests/postgres-result-comparison.test.mjs Apps/tests/postgres-problem-validator.test.mjs` で実行する。全問題または指定問題について、スクリプトは1つのread-only repeatable-read transaction内で回答SQL・採点SQLを順に実行する。列数、行数、NULL、数値許容差、行順の問題別仕様を比較し、列名の違いは許容する。構文・権限エラーはSQLSTATEだけを記録し、内部メッセージや接続情報を出さない。全対象が成功した場合に限り、`--write-status` が成功IDと検証日時を `Apps/data/postgres-problem-status.json` に記録し、Issue #137の最新DBモードで有効化する。部分成功時はファイルを書き換えない。

## 比較上の注意

- PostgreSQL `numeric` はnode-postgresで文字列になることがあるため、比較器は有限数値として安全に解釈できる値にのみ許容差を適用する。
- `NULL` は `NULL` 同士だけ一致させる。
- `rowOrder: "sensitive"` は位置ごとに比較し、それ以外は重複行を保った多重集合として比較する。
- 日付型の返却形式とタイムゾーン、集計のNULL動作、整数／numeric型変換を、代表問題の結果で人が確認する。
- 問題の期待列名は画面仕様として別途確認する。回答と採点結果の列名差だけでは不正解にしない。
