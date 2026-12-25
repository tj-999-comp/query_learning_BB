# Cloudflare Pages公開方針

## 採用構成

- ホスティング: Cloudflare Pages Free
- 公開方式: `stg`ブランチのSTG環境で確認し、明示承認後に`main`へ反映してProductionへデプロイ
- PagesのRoot directory: `Apps`
- Build command: `bash scripts/build-pages.sh`
- Build output directory: `public`
- Pages configuration: `Apps/wrangler.toml`にも出力先を固定
- 認証: Pages Functionsの全体middlewareによるHTTP Basic認証
- 学習情報: Pages Functionsの`/api/progress`とCloudflare KVによる端末間同期
- 公開URL: 初期はCloudflare提供の`*.pages.dev`。カスタムドメインは後続で検討する

## 環境

- STG: `https://stg.query-learning-bb.pages.dev/`
- 本番（Production）: `https://query-learning-bb.pages.dev/`

STGと本番は別環境として扱う。本番URLでの確認だけではSTG確認の代わりにならない。

## Secret

Cloudflare Pagesの本番環境に、次の2つをSecretとして登録する。値はリポジトリ、公開ファイル、ビルドログへ保存しない。

- `BASIC_AUTH_USERNAME`
- `BASIC_AUTH_PASSWORD`

## 進捗同期の設定

v0.6.0以降、学習情報は同じBasic認証ユーザーの端末間で同期する。Pages Functionsの`/api/progress`が、認証済みリクエストのユーザー名をハッシュ化したキーでCloudflare KVへ達成状況とお気に入りだけを保存する。パスワード、SQL本文、回答履歴は保存しない。

DashboardからBindingsを追加できない場合は、Wrangler設定を正本として運用する。`Apps`ディレクトリで `npx wrangler kv namespace create PROGRESS_KV` を一度実行し、表示されたNamespace IDを`Apps/wrangler.toml`へ次の形式で追加する。

```toml
[[kv_namespaces]]
binding = "PROGRESS_KV"
id = "取得したNamespace ID"
```

その変更を承認済みのリリースとして`main`へPushすると、Git連携のPagesがWrangler設定を含むProduction deploymentを作成する。`npx wrangler pages deployment list --project-name query-learning-bb`で、対象CommitのDeploymentが`Active`になったことを確認する。KV NamespaceのIDや認証情報はリポジトリへ保存しない。バインディング未設定時はアプリがlocalStorageへフォールバックするため、公開後に同期状態が「端末間で同期されます」と表示されることを確認する。

STGをProductionと分離する場合は、STG用Namespaceを別途作成し、Wranglerの`[[env.preview.kv_namespaces]]`で`PROGRESS_KV`を上書きする。STG向けHyperdrive binding `LEARNING_DB` も `Apps/wrangler.toml` の `[[env.preview.hyperdrive]]` に設定する。Cloudflareの設定キー `env.preview` はSTG用deployment設定を指す。環境設定を上書きする場合は、Cloudflare公式の非継承キーの注意事項を確認する。既存のWrangler設定を保持するため、`npx wrangler pages download config`は実行しない。

同じBasic認証情報で利用する端末が同じ進捗を共有する。初回同期時は既存localStorageとサーバー状態を統合し、その後はサーバー状態を正本とする。通信障害時はローカル変更を保持して復旧後に再送する。

Secretが未設定の場合は認証を通さず、500で停止する。認証済みレスポンスも`private, no-store`とし、Basic認証付きのコンテンツをキャッシュさせない。

## 公開対象

`build-pages.sh`は、公開用`public/`へ次だけをコピー・生成する。

- `index.html`
- `404.html`
- `app.js`
- `styles.css`
- `problems/{problemId}/index.html`（問題定義の全件）
- `data/problems.json`
- `data/bleague.sqlite` またはPagesの上限に合わせたSQLiteチャンク
- `data/db-manifest.json`
- `_headers`

CSV、CSV取り込みスクリプト、テーブル定義、要件書などは公開成果物に含めない。SQLiteが用意されていない場合は、8つのCSVからビルド時に生成する。

確定SQLiteが25MiBを超える場合、ビルドスクリプトは20MiB以下のチャンクへ分割し、ブラウザ側で結合してからsql.jsへ渡す。これによりR2などの追加サービスを使わず、Pages Freeの1ファイル上限内で配信する。

## リリース手順と本番反映ルール

本番反映には、必ず次の順序と承認ゲートを適用する。

1. 実装用ブランチから`stg`へ反映するPull Requestを作成する。
2. `stg`へのマージ後、STG deploymentが生成されるのを待つ。
3. `https://stg.query-learning-bb.pages.dev/`で、対象変更の主要フローと必要な回帰確認を実施する。
4. 確認結果、対象コミット、STG URLを作業記録またはPull Requestへ残す。
5. ユーザーから「本番反映してよい」と明示的なOKを受けるまで、`main`へのマージ・Push、本番デプロイ、Production URLでの受入完了宣言を行わない。
6. 明示承認後にのみ、承認済みの同一コミットを`main`へ反映する。
7. Production deploymentが対象コミットで`Active`になったことを確認し、本番の最低限のスモークテスト結果を記録する。

次の操作は、STG確認だけでは承認とはみなさない。

- Pull RequestのCI成功
- STG deploymentの`Active`
- Issueや子Issueのクローズ
- 作業者自身の「受入条件を満たした」という判断
- ユーザーが明示していない「進めて」「確認した」などの文脈からの推測

本番反映の明示承認がない場合は、STG確認までで停止し、承認待ちとして報告する。本番反映を伴わないドキュメント変更や検証作業でも、この承認ゲートを迂回してはならない。

### 承認の範囲とIssueの扱い

「本番反映してよい」というユーザー承認が許可するのは、承認済みの同一コミットを`main`へ反映し、Productionへデプロイする操作だけである。次の操作は別承認が必要であり、暗黙に実行してはならない。

- Issueのクローズまたは完了扱い
- Pull Requestのクローズ、ブランチ削除、関連Issueの状態変更
- 作業記録の作成・公開要求（ユーザーから依頼された場合は、作業完了後に別途実施する）

本番デプロイ完了、Production URLの応答確認、CI成功、STG確認、PRマージ、受入条件の充足、作業者の判断は、Issueクローズの承認ではない。Issueをクローズする場合は、ユーザーが対象Issueを明示してクローズを依頼したことを確認する。

## 初回設定

1. Cloudflare DashboardでPagesプロジェクトを作成する。
2. GitHubリポジトリ`tj-999-comp/query_learning_BB`を接続する。
3. 上記のRoot directoryとBuild commandを設定する。Build output directoryが表示される場合は`public`を入力する（表示されない場合も`Apps/wrangler.toml`で固定される）。
4. Production環境へ2つのSecretを登録する。
5. `main`からデプロイする。
6. 認証なしで401、正しい認証情報で200になることを確認する。

STG deploymentにもSecretを個別に設定する。設定漏れのSTGは500で停止するため、不要なら`stg`ブランチの自動デプロイを無効にする。

## 運用確認

公開後は、認証確認に加えて次を確認する。

- SQLiteと問題定義が読み込まれる
- SQL実行・正誤判定・進捗同期（または同期失敗時のlocalStorageフォールバック）が動く
- `/data/csv/`、`/scripts/`、`/docs/`などの内部パスが存在しない
- PCとiPadで主要フローが完了する
- `main`への変更が意図した公開物だけを更新する

Cloudflare公式ドキュメント:

- [PagesのGit連携](https://developers.cloudflare.com/pages/get-started/git-integration/)
- [Pages FunctionsのWrangler configuration](https://developers.cloudflare.com/pages/functions/wrangler-configuration/)
- [Pages Functionsのmiddleware](https://developers.cloudflare.com/pages/functions/middleware/)
- [Workers KVのNamespace作成](https://developers.cloudflare.com/kv/get-started/)
- [Workers Secrets](https://developers.cloudflare.com/workers/configuration/secrets/)
