# OrcaNote

Orca の SSH ワークスペースで Jupyter Notebook を開き、プロジェクトの Python を選ぶと、同じタブでセルの編集・実行から結果の確認までできます。次に同じファイルを開いたときは、**Run All** を押すだけで、前回選んだ Python を使って新しいカーネルが起動します。

[English](README.md) · [简体中文](README.zh-CN.md) · **日本語**

![同じファイルタブで Orca 標準の Notebook から、グループ実行と変数表示を備えた OrcaNote に切り替える様子](docs/media/native-to-orcanote.gif)

*ファイルツリーで `.ipynb` を開きます。標準の Notebook が表示されたら、パスバーにあるペン先アイコンの **Jupyter Notebook** をクリックしてください。これが Orca 上でのプラグイン名です。*

## インストールしてセルを実行する

[Orca コミュニティのプラグイン一覧](https://orca.dev/plugins/Axl-zhang/OrcaNote)

Orca デスクトップ版を使う PC で、次のコマンドを実行して最新版をインストールします。

```sh
orca plugin install Axl-zhang/OrcaNote --json
```

GitHub とコミュニティ版の ID は `axl-zhang.jupyter-workbook` です。フォルダから `local.jupyter-workbook` をインストール済みの場合は、片方だけを有効にしてください。

初回インストール時は権限を確認し、Orca が表示する `--approve` 付きのコマンドを実行します。必要な Orca のバージョンは 1.4.291 以降です。Windows 版 Orca 1.4.301 で動作確認しています。

| 開きたいファイル | 初回のカーネル選択 |
| --- | --- |
| ペアリング済み SSH ワークスペースの Notebook | 既存のワークスペースのファイルツリーから開き、**Select Kernel** でプロジェクトの `venv/bin/python` を選びます。別の場所にある場合は **Browse…** でリモート側を探せます。コードの作業ディレクトリはリモートの Notebook があるフォルダーです。その Python 環境に `ipykernel` と `jupyter_client` が必要です。 |
| ローカルのサンプル | [sample.ipynb](sample.ipynb) を開き、**Select Kernel → Start on this computer → Run All** の順に選びます。PATH が通った Python 3 に `jupyter_client` をインストールしておきます。Matplotlib をインストールした登録済みの Python カーネルを選びます。最初のコードセルには `17` と式の評価結果 `289` が表示され、最後のコードセルには折れ線グラフが表示されます。 |

SSH ではファイルごとの選択が優先されます。同じホスト・同じワークスペースで新しいファイルを開いた場合は、そこで最後に手動で選んだ Python を使えます。プラグインのインストール先はデスクトップ側です。接続には Orca の既存の SSH ワークスペースを使います。

## 編集・実行・データの確認

**セルを編集する。** コードをクリックすると、行番号と Python の構文ハイライトを備えた Monaco エディターが開きます。Markdown の編集はダブルクリック、プレビューに戻るには `Esc` を使います。**+ Code** と **+ Markdown** は選択中のセルの直後に新しいセルを挿入します。`Ctrl+S` で開いているファイルに保存できます。

![Monaco で合計とその二乗の計算を編集し、セルを Group 1 に登録する様子](docs/media/edit-cell.gif)

*セルを **Group 1** に追加すると、上部の **Execute Group 1** が押せるようになります。*

**実行中のセルを追う。** `Ctrl+Enter` は現在のセルを実行し、`Shift+Enter` は実行後に次のセルへ移動します。全体を実行すると **Run All** が **Interrupt** に変わり、**Go To** で実行中のセルに移動できます。長いコードをスクロールしても、左端の回転アイコンで実行中のセルを確認できます。コードの下には経過時間が表示され、実行が終わるとステータスと所要時間に切り替わります。

![実行中に Interrupt と経過時間が表示され、完了後にカーネルから返った結果を確認する様子](docs/media/run-notebook.gif)

**変数と表を確認する。** **Jupyter Variables** で変数名・型・形状・値のプレビューを確認できます。**View data** では表の行と列をページ単位で閲覧できます。変数を調べてもセルの実行カウントは増えません。

![Jupyter Variables から weekly の表を開き、17～20 行目を表示する様子](docs/media/inspect-data.gif)

*上の 3 本の GIF は、独立した Edge セッションで配布版のエディターを開き、ローカルの Python カーネルに接続して収録しました。*

### ツールバーの使い方

| 場所 | できること |
| --- | --- |
| Notebook ツールバー | **Execute Group 1 / 2** はグループに登録したセルだけを上から順に実行します。例えばグラフだけを描き直すなら、各描画セルで **Add Group 1 / 2** を選びます。離れたセルも同じグループに登録できます。 |
| Notebook ツールバー | **Restart** は確認後にカーネルを再起動し、セッションの変数を消去します。**Clear All Outputs** は文書内の出力・実行カウント・所要時間を消去し、**… → Undo** で元に戻せます。 |
| セルツールバー | セルを個別に実行したり、長いコードを折りたたんだりできます。複製、ドラッグ、上下への移動、削除もここから操作できます。 |
| アウトラインとその他の操作 | **Outline** で Markdown の見出しに移動できます。**Go To** は直近で失敗したセルにも移動できます。ウィンドウが狭いときは **…** から収まりきらない操作を選べます。 |

## Orca 標準の Notebook との比較

| 用途 | Orca 標準の Notebook | OrcaNote |
| --- | --- | --- |
| ローカルのノートを開く | ファイルツリーから開き、Markdown の閲覧、コードの編集、保存済みのグラフの確認ができます。 | 同じタブで切り替えると、10 px のコード表示、セルごとのツールバー、検索可能なアウトラインが使えます。 |
| Python 環境を選ぶ | ローカルの候補を提示し、ファイルごとの選択を記憶します。`ipykernel` が足りない場合にはインストールを提案します。 | ペアリング済み SSH ホスト上の Python を選べます。ファイルごとに指定したり、新しいファイルでワークスペースの選択を再利用したりできます。 |
| 分析を実行する | ローカルではセル単位・全体の実行、中断、再起動、出力の消去ができます。SSH ワークツリーではノートを閲覧・編集できます。 | リモートの Python でセル単位・全体・グループ単位の実行ができます。所要時間を確認し、実行中やエラーのセルに移動できます。 |
| 結果を調べる | グラフ・エラー・実行カウントのほか、実行中のセルには回転アイコンが、ローカルでの実行後には所要時間が表示されます。 | コードの下で経過時間を確認でき、保存後に開き直すと実行時刻の記録から所要時間を復元します。まだ出力していない DataFrame も閲覧できます。 |

標準機能の詳細は [Orca の公式 Notebook ガイド（英語）](https://orca.dev/docs/editing/viewers#jupyter-notebooks)と[1.4.301 のセル実行状態の実装](https://github.com/stablyai/orca/blob/v1.4.301/src/renderer/src/components/editor/notebook/outputs/IpynbCellRun.tsx#L19-L25)を参照してください。Python の選択と、ノートを開き直したときの再利用については[カーネル選択の回帰テスト](tests/verify-native-kernel-ui.mjs)に例があります。

## 詳しい使い方

既存の Jupyter Server への接続、コマンドラインでのセル実行、ビルドの手順は[英語版 README](README.md#further-reading)にまとめています。[インストール用のプラグイン](jupyter-notebook/)、[ソースコード](src/)、[回帰テスト](tests/)も参照できます。
