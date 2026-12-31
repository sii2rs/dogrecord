# いぬのきろく

犬の成長と健康を記録し、招待した利用者と共有できるアプリです。

## 起動

Node.js 22.12 以上（または 24 以上）を使用してください。

```bash
npm install
npm run dev
```

ブラウザで http://localhost:5173 を開きます。GitHub Codespaces では「ポート」タブの 5173 を開いてください。開発サーバーは `0.0.0.0` で待ち受けます。
ポート 5173 が使用中の場合、別のポートへ自動変更せずエラーを表示します。

```bash
npm run test
npm run build
npm run preview
```

PWA のオフライン動作はビルド後の `npm run preview` で確認できます。インストールには HTTPS または localhost が必要です。

## URL で公開する

`main` ブランチに push すると GitHub Actions が GitHub Pages に自動デプロイします。アプリは https://sii2rs.github.io/dogrecord/ で利用できます。GitHub リポジトリの Settings → Pages で公開元に GitHub Actions を選択してください。

## 記録・写真を招待した人と共有する

共有には Supabase プロジェクトが必要です。

1. Supabase でプロジェクトを作成し、SQL Editor で [`supabase/migrations/20261231220000_shared_records.sql`](./supabase/migrations/20261231220000_shared_records.sql) を実行します。共有テーブルのRLS、招待処理、非公開写真バケットが設定されます。
2. Supabase の Authentication でメール認証を有効にし、URL Configuration の Site URL を `https://sii2rs.github.io/dogrecord/`、Redirect URLs に `https://sii2rs.github.io/dogrecord/**` と `http://localhost:5173/**` を登録します。
3. Supabase の Project URL と公開用 anon/publishable key を、GitHub リポジトリの Settings → Secrets and variables → Actions → Variables に `VITE_SUPABASE_URL`、`VITE_SUPABASE_ANON_KEY` として登録します。これらの値がビルド時にアプリへ設定されます。サービスロールキーは絶対に登録・公開しないでください。
4. `main` に push すると共有機能つきアプリがデプロイされます。ローカル開発では `.env.example` を `.env.local` にコピーして値を設定します。
5. アプリでアカウントを作成して共有スペースを作ると、そのブラウザの既存記録と写真が移行されます。設定画面からメールアドレスを指定して招待リンクを作成し、招待先に安全な方法で送ってください。招待リンクは7日間有効で、登録・確認済みメールアドレスが招待先と一致する必要があります。

招待された利用者は記録と写真の閲覧・追加・編集・個別削除ができます。一括削除は管理者のみです。招待できるのは管理者のみで、設定画面からメンバーのアクセスを解除できます。招待リンク自体はメール送信されないため、作成後に手動で共有してください。アカウントは共有スペース1つに参加できます。

Supabase の認証・データベース・Storage に記録を保存し、写真は非公開バケットと期限付きURLで表示します。共有機能の設定がないビルドは従来どおり端末内だけに保存されます。異なるブラウザにあるローカル記録は自動統合されません。

## データと通知

- 共有機能を使わない場合、記録と写真は端末・ブラウザごとの IndexedDB に保存されます。ブラウザのデータ削除や端末の故障に備え、設定画面から定期的に JSON バックアップを保存してください。復元は現在の共有スペースの全データを置き換え、参加者全員に反映されます。バックアップには写真や健康情報が含まれますので安全に保管してください。
- 通知はアプリを開いている間に画面内に表示されます。アプリを閉じている間の Web Push や OS 通知は提供しません。再度開いたとき、直近30日以内に通知時刻を過ぎた予定を表示します。
- 繰り返し予定の編集・削除はシリーズ全体に適用されます。投薬の実施状況は各回ごとに管理します。
- 端末内保存は `src/storage.ts`、共有保存と認証は `src/sharing.ts`、データ型は `src/model.ts` に分離しています。共有のアクセス制御はSupabaseのRLSとStorageポリシーで行います。

医療上の判断は獣医師に相談してください。
