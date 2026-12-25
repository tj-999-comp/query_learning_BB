# Site2 学習データの範囲と接続判断

## 現在確認できる範囲

このリポジトリには、CSV 8ファイルから生成する SQLite スナップショット（`Apps/data/bleague.sqlite`）と、学習問題定義（`Apps/data/problem-topics.json`）がある。現行画面はこのSQLiteをブラウザへ読み込み、回答SQLと採点SQLを同じスナップショットに対して実行する。

SQLiteに含まれるテーブルは `games`、`game_team_stats`、`player_affiliations`、`player_game_stats`、`player_name_history`、`players`、`team_name_history`、`teams`。ローカルSQLiteでは `games` が6,264行、2016-17〜2025-26の10シーズン、試合日2016-09-22〜2026-05-26を含む。`game_team_stats` は12,518行。これは手元のスナップショットの観測値であり、PostgreSQLの現行状態やSite1の反映状態を示すものではない。

列と型のローカル正本は `Apps/table_definition.md`。問題ごとの利用テーブル、解答例、採点SQL、比較仕様は `Apps/data/problem-topics.json` と生成済み `Apps/data/problems.json` にある。CSV監査上、全行NULLの集計列があるため、最新DBへ移行する問題の候補から除外するか、値の供給状況を別途確認する必要がある（詳細は `Apps/data/DATA_AUDIT.md`）。

## PostgreSQLとの対応

DB管理者が共有したSTGカタログ一覧には、SQLiteと同名の8つの `BASE TABLE` が記載されている。教材表の候補は次の8表とする。

| SQLite表 | STG側の候補 | 候補として確認できた情報 |
| --- | --- | --- |
| `games` | `games` | 同名の `BASE TABLE` |
| `game_team_stats` | `game_team_stats` | 同名の `BASE TABLE` |
| `player_affiliations` | `player_affiliations` | 同名の `BASE TABLE` |
| `player_game_stats` | `player_game_stats` | 同名の `BASE TABLE` |
| `player_name_history` | `player_name_history` | 同名の `BASE TABLE` |
| `players` | `players` | 同名の `BASE TABLE` |
| `team_name_history` | `team_name_history` | 同名の `BASE TABLE` |
| `teams` | `teams` | 同名の `BASE TABLE` |

これは名前が一致する教材候補の確認であり、正確なスキーマ、列名・型、行内容、制約、データ鮮度、実効権限まで同等だと確認したものではない。DB管理者からSTG専用ロール作成と権限付与の完了報告を受けているが、接続経由での実効権限確認は未実施。`data_patch_*` のバックアップ表やSQLiteにない別オブジェクトは教材候補に含めない。

確定に必要な次の棚卸しは、承認されたSTG確認時に読み取り専用で行う。

1. 接続先のスキーマと、専用ロールから見える表・列・型を採取する。接続文字列やパスワードはチャット、Issue、リポジトリへ記載しない。
2. 8つの候補表それぞれについて主キー・参照関係と必要列を確認する。
3. Site1で反映確認済みの代表試合キーを共有し、試合日・得点・主要集計・更新時刻をSQLiteとSTG PostgreSQLで突合する。
4. 対応表に実測結果を追記し、教材対象スキーマ、列、対象期間、鮮度基準、NULLの扱いを確定する。

## 接続方式の判断

学習画面からDBへ直接接続させず、既存Basic認証の内側にPages Functions APIを置く。APIからCloudflare Hyperdrive等のサーバー側接続を使い、アプリ側・DB側の両方で読み取り専用、単一文、実行時間、返却行数、同時実行を制限する。接続方式は、管理者が提供するSTG接続方式、Cloudflareの利用可能なランタイム、DBネットワーク到達性を確認してから固定する。接続失敗時は明示的なエラーにし、SQLite結果へフォールバックしない。

## 未完了の外部確認

- STG専用ロールの実効権限と、8つの候補表以外へアクセスできないこと
- PostgreSQLとSQLiteの列・型・参照関係、およびデータ時点の照合
- 代表試合キーと「最新」の鮮度基準
- Hyperdrive経由の読み取り接続、実測負荷、Site1への影響

これらが揃うまでは、最新データへの実接続、権限・負荷の実測、STG受入結果を完了済みとして扱わない。
