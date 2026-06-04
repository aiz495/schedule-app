# Schedule Manager

Googleカレンダーを保存先にする、PC向けの1日スケジュール管理Webアプリです。依存パッケージなしの静的SPAとして動作します。

## 起動

```bash
python3 -m http.server 8000
```

ブラウザで `http://localhost:8000` を開きます。

## GitHub Pagesで公開

このアプリはビルド不要の静的サイトです。GitHub Pagesではリポジトリのルートを公開元に指定します。

1. GitHubで `schedule-app` リポジトリを作成する
2. このフォルダをpushする
3. GitHubのリポジトリ画面で Settings > Pages を開く
4. Sourceを `Deploy from a branch` にする
5. Branchを `main`、Folderを `/ (root)` にして保存する

公開URLは通常この形式です。

```text
https://<GitHubユーザー名>.github.io/schedule-app/
```

Google Cloud Consoleでは、OAuth Client IDのAuthorized JavaScript originsに次を追加します。

```text
https://<GitHubユーザー名>.github.io
```

API KeyにHTTPリファラー制限をかける場合は、次のようにパスまで含めたリファラーを許可します。

```text
https://<GitHubユーザー名>.github.io/schedule-app/*
```

## Google連携の設定

Google Calendar API JavaScript quickstart と Google Identity Services のトークンモデルに沿った構成です。

1. Google Cloud ConsoleでGoogle Calendar APIを有効化する
2. OAuth同意画面を設定する
3. WebアプリケーションのOAuth Client IDを作成し、Authorized JavaScript originsに `http://localhost:8000` を追加する
4. API Keyを作成し、必要に応じてHTTPリファラーとCalendar APIに制限する
5. アプリ左側のGoogle連携欄にOAuth Client ID、API Key、カレンダー名を入力して保存する
6. 接続ボタンからGoogleアカウント認証を行う

初回接続時に、指定した名前の専用カレンダーがなければ自動作成します。

## 実装済み機能

- 0:00から24:00までの1日表示
- 5分単位のタイムライン
- ドラッグによる予定作成
- 予定名、開始時刻、終了時刻、メモ、通知設定
- 編集、削除
- 重複登録の防止
- 空き時間の自動表示
- Googleカレンダーからの取得、保存、更新、削除
- 繰り返しなし、毎日、毎週、曜日指定、終了日
- 繰り返し予定の「この予定のみ」「この予定以降」「すべて」操作
- 完了チェックと `[完了]` 接頭辞のGoogleカレンダー反映
- Googleカレンダー開始10分前通知
- アプリ起動中のブラウザ終了10分前通知
- Google未接続時のローカル保存フォールバック

## 注意

Google Calendar APIのイベントリマインダーは開始時刻を基準にした通知です。そのため、終了10分前通知はブラウザ通知として実装しています。ブラウザ通知はアプリを開いている間だけ動作します。

参考: Google Calendar API JavaScript quickstart、Google Identity Services token model
