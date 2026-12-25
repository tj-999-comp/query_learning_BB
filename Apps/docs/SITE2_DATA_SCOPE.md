# Site2 学習データの範囲と接続判断

## 現在確認できる範囲

このリポジトリには、CSV 8ファイルから生成する SQLite スナップショット（`Apps/data/bleague.sqlite`）と、学習問題定義（`Apps/data/problem-topics.json`）がある。現行画面はこのSQLiteをブラウザへ読み込み、回答SQLと採点SQLを同じスナップショットに対して実行する。

SQLiteに含まれるテーブルは `games`、`game_team_stats`、`player_affiliations`、`player_game_stats`、`player_name_history`、`players`、`team_name_history`、`teams`。ローカルSQLiteでは `games` が6,264行、2016-17〜2025-26の10シーズン、試合日2016-09-22〜2026-05-26を含む。`game_team_stats` は12,518行。これは手元のスナップショットの観測値であり、PostgreSQLの現行状態やSite1の反映状態を示すものではない。

列と型のローカル正本は `Apps/table_definition.md`。問題ごとの利用テーブル、解答例、採点SQL、比較仕様は `Apps/data/problem-topics.json` と生成済み `Apps/data/problems.json` にある。CSV監査上、全行NULLの集計列があるため、最新DBへ移行する問題の候補から除外するか、値の供給状況を別途確認する必要がある（詳細は `Apps/data/DATA_AUDIT.md`）。

## PostgreSQLとの対応

PostgreSQLへの接続情報、スキーマ一覧、権限、データ時点をこのリポジトリや作業環境では確認できていない。したがって、SQLiteのテーブル・列がスタッツ用PostgreSQLのどのスキーマ／オブジェクトに対応するか、行数・更新時刻・欠損が一致するかは未確定。SQLite名をPostgreSQL名と同一だと仮定して接続設定や教材SQLを確定しない。

確定に必要な読み取り専用の棚卸しは次のとおり。

1. DB管理者からSTG用の読み取り専用接続を受け取り、秘密値はCloudflare側のSecret/Bindingだけに登録する。
2. 利用可能なスキーマ、テーブル／ビュー、列名・型、主キー／参照関係を読み取り専用メタデータ問い合わせで採取する。
3. Site1で反映確認済みの代表試合キーを共有し、試合日・得点・主要集計・更新時刻をSQLiteとSTG PostgreSQLで突合する。
4. 対応表をこの文書に追記し、教材対象スキーマ、テーブル、列、対象期間、鮮度基準、NULLの扱いを確定する。

## 接続方式の判断

学習画面からDBへ直接接続させず、既存Basic認証の内側にPages Functions APIを置く。APIからCloudflare Hyperdrive等のサーバー側接続を使い、アプリ側・DB側の両方で読み取り専用、単一文、実行時間、返却行数、同時実行を制限する。接続方式は、管理者が提供するSTG接続方式、Cloudflareの利用可能なランタイム、DBネットワーク到達性を確認してから固定する。接続失敗時は明示的なエラーにし、SQLite結果へフォールバックしない。

## 未完了の外部確認

- DB管理者によるSTG接続・権限・負荷試験の承認
- PostgreSQLとSQLiteのオブジェクト対応表、およびデータ時点の照合
- 代表試合キーと「最新」の鮮度基準
- CloudflareからSTG DBへのネットワーク到達性とSecret/Binding設定

これらが揃うまでは、最新データへの実接続、権限・負荷の実測、STG受入結果を完了済みとして扱わない。
