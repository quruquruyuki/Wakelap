# ウェイクアップタイマー

毎朝5:30にライトがついてから、体を起こすまで何分かかったかを記録するWebアプリ。

- 記録: Apple Watchのショートカット「起きた」を押すと、その時刻がSupabaseに入る（10分以内の2回目は無視）
- 画面: GitHub Pages（index.html）。今日の分数、この7日の平均と最短、2週間の棒グラフ（水・日はジムの日で緑）、記録の一覧（手入力・削除）
- サーバー: Supabase Edge Function `wakeup`（quruquruyuki's Project）
  - ショートカットから: ヘッダー `x-wakeup-key` が `wu_config.shortcut_key` と同じときだけ記録
  - アプリから: ログイン済み・ALLOWED_EMAIL のアカウントのみ（list / add / remove / key / rotate）
- 表: `wu_wakeups`（起き上がった時刻）/ `wu_config`（合言葉 shortcut_key、ライトの時刻 light_time = 05:30）
- 1日に何回か記録があるときは、いちばん早い時刻をその日の分にする
- 使うシークレット: ALLOWED_EMAIL（ほかのアプリと共通）

## 動き
全アプリ共通の動き（https://quruquruyuki.github.io/motion/）を読み込んでいます。ボタンの押し心地、読み込み中の文字、一覧の出方などが自動でつきます。止めたいときは `<html data-motion="off">`。
