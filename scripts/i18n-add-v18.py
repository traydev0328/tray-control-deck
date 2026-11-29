#!/usr/bin/env python3
"""One-off catalogue patch for v2.0.0 (kept in the repo so the strings are reviewable next to the feature)."""
import json, os, sys
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

K = {}
def add(key, ko, en, ja, zh):
    K[key] = {'ko': ko, 'en': en, 'ja': ja, 'zh-CN': zh}

# ── foreground app ──
add('deck.v18.fg.title', 'PC 실행 앱', 'PC foreground app', 'PC 実行アプリ', '电脑前台应用')
add('deck.v18.fg.hint', 'PC에서 활성 창이 바뀌면 자동 전환 규칙이 이 조작대의 페이지를 바로 바꿉니다. 규칙은 자동 프로필에서 관리합니다.',
    'When the active window changes on the PC, your auto-switch rules move this deck to the matching page. Rules live in Auto profile.',
    'PC でアクティブなウィンドウが変わると、自動切替ルールに合わせてこのデッキのページが切り替わります。ルールは自動プロファイルで管理します。',
    '电脑上活动窗口变化时，自动切换规则会把这块面板切到对应页面。规则在自动配置中管理。')
add('deck.v18.fg.none', '활성 창 없음', 'No foreground window', 'アクティブなウィンドウなし', '没有前台窗口')
add('deck.v18.fg.rules', '자동 전환 규칙 열기', 'Open auto-switch rules', '自動切替ルールを開く', '打开自动切换规则')
add('deck.v18.close', '닫기', 'Close', '閉じる', '关闭')

# ── trackpad ──
add('deck.v18.pad.title', '트랙패드 · 키보드', 'Trackpad & keyboard', 'トラックパッド・キーボード', '触控板与键盘')
add('deck.v18.pad.hint', '한 손가락으로 움직이고 탭하면 클릭, 두 손가락 탭은 오른쪽 클릭, 두 손가락으로 밀면 스크롤입니다. 길게 누른 채 움직이면 드래그합니다.',
    'Move with one finger and tap to click, tap with two fingers for right click, slide two fingers to scroll. Hold, then move, to drag.',
    '1本指で動かしてタップでクリック、2本指タップで右クリック、2本指でスライドするとスクロールします。長押ししたまま動かすとドラッグします。',
    '单指移动，轻点即单击，双指轻点为右键，双指滑动为滚动。按住后移动可拖拽。')
add('deck.v18.pad.close', '트랙패드 닫기', 'Close trackpad', 'トラックパッドを閉じる', '关闭触控板')
add('deck.v18.pad.sent', '전송 {n}회', '{n} sent', '送信 {n} 回', '已发送 {n} 次')
add('deck.v18.pad.moving', '이동', 'move', '移動', '移动')
add('deck.v18.pad.dragOn', '드래그 중', 'Dragging', 'ドラッグ中', '拖拽中')
add('deck.v18.pad.keySent', '보냄: {key}', 'Sent: {key}', '送信: {key}', '已发送：{key}')
add('deck.v18.pad.typePh', 'PC로 보낼 텍스트 (한글 그대로)', 'Text for the PC (any language)', 'PC へ送るテキスト（そのまま）', '发送到电脑的文本（原样）')
add('deck.v18.pad.send', '텍스트 보내기', 'Send text', 'テキスト送信', '发送文本')

# ── mixer ──
add('deck.v18.mixer.title', '앱별 볼륨 믹서', 'Per-app volume mixer', 'アプリ別音量ミキサー', '按应用音量混音器')
add('deck.v18.mixer.master', 'PC 마스터 볼륨', 'PC master volume', 'PC マスター音量', '电脑主音量')
add('deck.v18.mixer.apps', '재생 중인 앱', 'Apps playing audio', '再生中のアプリ', '正在播放的应用')
add('deck.v18.mixer.empty', '볼륨을 조절할 앱이 없습니다.', 'No app is playing audio.', '音量を調整できるアプリがありません。', '没有可调节音量的应用。')
add('deck.v18.mixer.note', '앱 슬라이더는 곧바로 PC에 적용되고, 실제 값으로 다시 읽어 표시합니다. 음소거는 앱별로 따로 동작합니다.',
    'A slider applies to the PC immediately and the value shown is read back from Windows. Mute works per app.',
    'スライダーはすぐ PC に反映され、表示は実際の値を読み直します。ミュートはアプリごとに独立しています。',
    '滑块会立即作用到电脑，显示值来自 Windows 的读回。静音按应用独立生效。')
add('deck.v18.mixer.muted', '음소거', 'Muted', 'ミュート', '已静音')
add('deck.v18.mixer.mute', '음소거', 'Mute', 'ミュート', '静音')
add('deck.v18.mixer.unmute', '음소거 해제', 'Unmute', 'ミュート解除', '取消静音')
add('deck.v18.mixer.live', '실시간 · {time}', 'Live · {time}', 'リアルタイム · {time}', '实时 · {time}')
add('deck.v18.mixer.failed', '적용하지 못했습니다: {error}', 'Could not apply: {error}', '適用できませんでした: {error}', '应用失败：{error}')
add('deck.v18.mixer.unsupported', '이 PC에서는 앱별 볼륨을 읽을 수 없습니다.', 'This PC does not expose per-app volume.', 'この PC ではアプリ別音量を取得できません。', '这台电脑无法读取按应用音量。')

# ── clipboard ──
add('deck.v18.clip.title', '클립보드 · 이미지', 'Clipboard & image', 'クリップボード・画像', '剪贴板与图片')
add('deck.v18.clip.text', '텍스트', 'Text', 'テキスト', '文本')
add('deck.v18.clip.image', '이미지', 'Image', '画像', '图片')
add('deck.v18.clip.placeholder', 'PC로 보낼 텍스트를 입력하세요.', 'Type the text to send to the PC.', 'PC へ送るテキストを入力してください。', '输入要发送到电脑的文本。')
add('deck.v18.clip.send', 'PC로 보내기', 'Send to PC', 'PC へ送る', '发送到电脑')
add('deck.v18.clip.receive', 'PC에서 가져오기', 'Get from PC', 'PC から取得', '从电脑获取')
add('deck.v18.clip.sent', 'PC 클립보드에 복사했습니다.', 'Copied to the PC clipboard.', 'PC のクリップボードにコピーしました。', '已复制到电脑剪贴板。')
add('deck.v18.clip.received', 'PC 클립보드에서 가져왔습니다.', 'Fetched from the PC clipboard.', 'PC のクリップボードから取得しました。', '已从电脑剪贴板获取。')
add('deck.v18.clip.sendImage', '이미지 보내기', 'Send image', '画像を送る', '发送图片')
add('deck.v18.clip.receiveImage', '이미지 가져오기', 'Get image', '画像を取得', '获取图片')
add('deck.v18.clip.imageSent', 'PC 클립보드에 이미지를 넣었습니다.', 'Image placed on the PC clipboard.', 'PC のクリップボードに画像を入れました。', '图片已放入电脑剪贴板。')
add('deck.v18.clip.imageReceived', 'PC 클립보드의 이미지를 가져왔습니다.', 'Fetched the image from the PC clipboard.', 'PC のクリップボードから画像を取得しました。', '已获取电脑剪贴板中的图片。')
add('deck.v18.clip.imageEmpty', 'PC 클립보드에 이미지가 없습니다.', 'The PC clipboard has no image.', 'PC のクリップボードに画像がありません。', '电脑剪贴板中没有图片。')
add('deck.v18.clip.tooLarge', '이미지는 4MB까지 보낼 수 있습니다.', 'Images up to 4 MB can be sent.', '画像は 4MB まで送れます。', '图片最大可发送 4MB。')
add('deck.v18.clip.unsupported', '이 PC에서는 클립보드에 접근할 수 없습니다.', 'This PC does not allow clipboard access.', 'この PC ではクリップボードにアクセスできません。', '这台电脑不允许访问剪贴板。')
add('deck.v18.clip.lastSync', '마지막 동기화 {time}', 'Last sync {time}', '最終同期 {time}', '上次同步 {time}')
add('deck.v18.clip.note', '텍스트는 64KB, 이미지는 4MB까지입니다. PC가 잠겨 있으면 클립보드가 비어 있을 수 있습니다.',
    'Text up to 64 KB, images up to 4 MB. While the PC is locked the clipboard can be empty.',
    'テキストは 64KB、画像は 4MB までです。PC がロック中はクリップボードが空のことがあります。',
    '文本最大 64KB，图片最大 4MB。电脑锁屏时剪贴板可能为空。')

# ── mini view ──
add('deck.v18.view.title', 'PC 화면 미니뷰', 'PC screen mini-view', 'PC 画面ミニビュー', '电脑屏幕小窗')
add('deck.v18.view.hint', 'PC 화면을 초당 5~15프레임으로 받아옵니다. 조작은 하지 않습니다.', 'Streams the PC screen at 5–15 fps. It never controls the PC.', 'PC 画面を毎秒 5〜15 フレームで受信します。操作はしません。', '以每秒 5–15 帧接收电脑画面，不进行任何操作。')
add('deck.v18.view.fps', '프레임', 'Frames', 'フレーム', '帧率')
add('deck.v18.view.quality', '화질', 'Quality', '画質', '画质')
add('deck.v18.view.pause', '일시정지', 'Pause', '一時停止', '暂停')
add('deck.v18.view.resume', '다시 보기', 'Resume', '再開', '继续')
add('deck.v18.view.connecting', 'PC 화면을 기다리는 중…', 'Waiting for the PC screen…', 'PC 画面を待っています…', '正在等待电脑画面…')
add('deck.v18.view.unsupported', '이 PC에서는 화면 캡처를 켤 수 없습니다.', 'Screen capture is not available on this PC.', 'この PC では画面キャプチャを有効にできません。', '这台电脑无法开启屏幕捕获。')

# ── goodnight ──
add('deck.v18.gn.title', '원탭 굿나잇', 'One-tap goodnight', 'ワンタップおやすみ', '一键晚安')
add('deck.v18.gn.hint', '잠들기 전에 한 번에 정리합니다. 실행할 항목만 남기세요.', 'Tidy up the PC in one go. Keep only what you want to run.', '寝る前にまとめて片付けます。実行する項目だけ残してください。', '睡前一次整理。只保留需要执行的项目。')
add('deck.v18.gn.mute', '소리 끄기', 'Mute audio', '音を消す', '关闭声音')
add('deck.v18.gn.muteHint', '마스터 볼륨을 0으로 내리고 음소거합니다.', 'Sets master volume to 0 and mutes.', 'マスター音量を 0 にしてミュートします。', '将主音量调至 0 并静音。')
add('deck.v18.gn.monitors', '모니터 끄기', 'Monitors off', 'モニターを切る', '关闭显示器')
add('deck.v18.gn.monitorsHint', '화면 신호만 끄고 PC는 켜 둡니다.', 'Turns the display signal off; the PC keeps running.', '画面信号だけを切り、PC は起動したままにします。', '只关闭显示信号，电脑保持运行。')
add('deck.v18.gn.lock', 'PC 잠금', 'Lock the PC', 'PC をロック', '锁定电脑')
add('deck.v18.gn.lockHint', '다음에 누가 만져도 잠금 화면부터 나옵니다.', 'The next person sees the lock screen first.', '次に触った人はロック画面からになります。', '下次操作会先看到锁屏。')
add('deck.v18.gn.shutdown', '종료 예약', 'Scheduled shutdown', '終了予約', '定时关机')
add('deck.v18.gn.shutdownHint', '예약하면 종료 취소로 언제든 취소할 수 있습니다.', 'Any schedule can be cancelled with Cancel shutdown.', '予約は「終了キャンセル」でいつでも取り消せます。', '预定后可用“取消关机”随时取消。')
add('deck.v18.gn.off', '안 함', 'Off', 'なし', '不执行')
add('deck.v18.gn.min', '{n}분 뒤', 'in {n} min', '{n} 分後', '{n} 分钟后')
add('deck.v18.gn.start', '굿나잇', 'Goodnight', 'おやすみ', '晚安')
add('deck.v18.gn.confirmTitle', '굿나잇을 실행할까요?', 'Run goodnight?', 'おやすみを実行しますか?', '要执行晚安吗？')
add('deck.v18.gn.confirmBody', '소리·모니터·잠금을 정리합니다. 종료 예약: {min}분 (0이면 종료하지 않음)',
    'Audio, monitors and lock are tidied up. Shutdown: in {min} min (0 = no shutdown).',
    '音・モニター・ロックを整えます。終了予約: {min} 分（0 なら終了しません）',
    '整理声音、显示器和锁定。关机：{min} 分钟后（0 表示不关机）')
add('deck.v18.gn.running', 'PC에 요청하는 중…', 'Asking the PC…', 'PC に要求しています…', '正在请求电脑…')
add('deck.v18.gn.done', '정리했습니다. 잘 자요!', 'All set. Good night!', '整いました。おやすみなさい!', '已整理好，晚安！')
add('deck.v18.gn.partial', '일부만 적용했습니다: {detail}', 'Only part of it applied: {detail}', '一部だけ適用しました: {detail}', '仅部分生效：{detail}')
add('deck.v18.gn.failed', 'PC에 연결할 수 없습니다.', 'Cannot reach the PC.', 'PC に接続できません。', '无法连接电脑。')
add('deck.v18.gn.cancel', '종료 취소', 'Cancel shutdown', '終了キャンセル', '取消关机')
add('deck.v18.gn.cancelled', '종료 예약을 취소했습니다.', 'The shutdown was cancelled.', '終了予約を取り消しました。', '已取消关机。')

# ── WOL ──
add('deck.v18.wol.title', 'PC 켜기 (Wake-on-LAN)', 'Wake the PC (Wake-on-LAN)', 'PC を起動 (Wake-on-LAN)', '唤醒电脑 (Wake-on-LAN)')
add('deck.v18.wol.hint', 'PC가 꺼져 있어도 같은 네트워크에서 매직 패킷을 보내 켤 수 있습니다. MAC 주소는 PC가 켜져 있을 때 한 번 연결하면 자동으로 저장됩니다.',
    'Send a magic packet on the same network even while the PC is off. The MAC address is saved automatically the first time you connect while the PC is on.',
    'PC の電源が切れていても、同じネットワークからマジックパケットを送って起動できます。MAC アドレスは PC が起動中に一度接続すると自動で保存されます。',
    '即使电脑已关机，也能在同一网络发送魔术包唤醒。电脑开机时连接一次后会自动保存 MAC 地址。')
add('deck.v18.wol.mac', 'MAC 주소', 'MAC address', 'MAC アドレス', 'MAC 地址')
add('deck.v18.wol.broadcast', '브로드캐스트 주소', 'Broadcast address', 'ブロードキャストアドレス', '广播地址')
add('deck.v18.wol.save', '저장', 'Save', '保存', '保存')
add('deck.v18.wol.saved', '저장했습니다.', 'Saved.', '保存しました。', '已保存。')
add('deck.v18.wol.invalid', 'MAC 주소 형식이 아닙니다. AA:BB:CC:DD:EE:FF처럼 입력하세요.', 'That is not a MAC address. Use AA:BB:CC:DD:EE:FF.', 'MAC アドレスの形式ではありません。AA:BB:CC:DD:EE:FF のように入力してください。', 'MAC 地址格式不正确，请按 AA:BB:CC:DD:EE:FF 输入。')
add('deck.v18.wol.noInfo', '저장된 MAC 주소가 없습니다. 직접 입력하거나 PC에 한 번 연결해 주세요.', 'No MAC address stored yet. Enter it here or connect to the PC once.', '保存された MAC アドレスがありません。入力するか、PC に一度接続してください。', '尚未保存 MAC 地址。请手动输入或先连接一次电脑。')
add('deck.v18.wol.stored', '저장된 MAC: {mac}', 'Stored MAC: {mac}', '保存済み MAC: {mac}', '已保存的 MAC：{mac}')
add('deck.v18.wol.wake', '지금 켜기', 'Wake now', '今すぐ起動', '立即唤醒')
add('deck.v18.wol.sending', '매직 패킷을 보내는 중…', 'Sending the magic packet…', 'マジックパケットを送信中…', '正在发送魔术包…')
add('deck.v18.wol.sent', '매직 패킷을 보냈습니다 ({targets}). 부팅 확인을 기다립니다.', 'Magic packet sent ({targets}). Waiting for the PC to boot.', 'マジックパケットを送信しました ({targets})。起動を待っています。', '已发送魔术包（{targets}），正在等待电脑启动。')
add('deck.v18.wol.confirmed', 'PC가 켜졌습니다 — 연결을 확인했습니다.', 'The PC is up — the connection was confirmed.', 'PC が起動しました — 接続を確認しました。', '电脑已启动 — 已确认连接。')
add('deck.v18.wol.unconfirmed', '패킷은 보냈지만 부팅을 확인하지 못했습니다. PC 전원과 공유기 설정을 확인하세요.', 'The packet was sent but the boot could not be confirmed. Check the PC power and the router settings.', 'パケットは送信しましたが起動を確認できませんでした。PC の電源とルーター設定を確認してください。', '魔术包已发送，但无法确认启动。请检查电脑电源和路由器设置。')

# ── gaming ──
add('deck.v18.game.title', 'PC 게이밍 계기판', 'PC gaming dashboard', 'PC ゲーミング計器盤', '电脑游戏仪表盘')
add('deck.v18.game.cpu', 'CPU', 'CPU', 'CPU', 'CPU')
add('deck.v18.game.gpu', 'GPU', 'GPU', 'GPU', 'GPU')
add('deck.v18.game.temp', 'GPU 온도', 'GPU temp', 'GPU 温度', 'GPU 温度')
add('deck.v18.game.ram', 'RAM', 'RAM', 'RAM', '内存')
add('deck.v18.game.fps', 'FPS', 'FPS', 'FPS', 'FPS')
add('deck.v18.game.frametime', '프레임타임', 'Frame time', 'フレームタイム', '帧时间')
add('deck.v18.game.vram', 'VRAM', 'VRAM', 'VRAM', '显存')
add('deck.v18.game.net', '네트워크', 'Network', 'ネットワーク', '网络')
add('deck.v18.game.down', '다운로드', 'Down', 'ダウンロード', '下载')
add('deck.v18.game.up', '업로드', 'Up', 'アップロード', '上传')
add('deck.v18.game.top', '프로세스 상위', 'Top processes', '上位プロセス', '高占用进程')
add('deck.v18.game.low', '1% Low', '1% low', '1% Low', '1% Low')
add('deck.v18.game.power', 'GPU 전력', 'GPU power', 'GPU 電力', 'GPU 功耗')
add('deck.v18.game.live', '실시간', 'Live', 'リアルタイム', '实时')
add('deck.v18.game.noData', 'FPS 데이터 없음 (게임 중 PresentMon 필요)', 'No FPS data (PresentMon needed while gaming)', 'FPS データなし (ゲーム中は PresentMon が必要)', '没有 FPS 数据（游戏中需要 PresentMon）')

# ── plugins ──
add('deck.v18.plug.title', '플러그인', 'Plugins', 'プラグイン', '插件')
add('deck.v18.plug.hint', 'plugins 폴더의 플러그인이 버튼으로 나타납니다. 각 버튼은 엔진이 허용한 동작만 실행합니다.',
    'Plugins from the plugins folder appear here as buttons. Each button only runs engine actions that are allowed for plugins.',
    'plugins フォルダーのプラグインがボタンとして並びます。各ボタンはエンジンが許可した動作だけを実行します。',
    'plugins 文件夹中的插件会显示为按钮。每个按钮只执行引擎允许的动作。')
add('deck.v18.plug.none', '설치된 플러그인이 없습니다.', 'No plugins installed.', 'インストールされたプラグインがありません。', '没有已安装的插件。')
add('deck.v18.plug.ignored', '플러그인 {count}개를 건너뛰었습니다 (형식 오류).', 'Skipped {count} plugin(s) with a manifest error.', '形式エラーのプラグインを {count} 件スキップしました。', '已跳过 {count} 个格式错误的插件。')
add('deck.v18.plug.buttons', '버튼 {n}개', '{n} buttons', 'ボタン {n} 個', '{n} 个按钮')
add('deck.v18.plug.done', '{name} 실행 완료', '{name} finished', '{name} を実行しました', '{name} 已执行')
add('deck.v18.plug.failed', '{error}에서 멈췄습니다.', 'Stopped at {error}.', '{error} で停止しました。', '在 {error} 处停止。')
add('deck.v18.plug.sdk', '플러그인 SDK', 'Plugin SDK', 'プラグイン SDK', '插件 SDK')
add('deck.v18.plug.sdkHint', 'docs/PLUGIN_SDK.md 형식대로 plugin.json을 만들고 scripts/plugins-build.py를 실행하면 다음 화면 번들에 포함됩니다.',
    'Write a plugin.json as described in docs/PLUGIN_SDK.md, run scripts/plugins-build.py, and it ships with the next screen bundle.',
    'docs/PLUGIN_SDK.md の形式で plugin.json を作り scripts/plugins-build.py を実行すると、次の画面バンドルに含まれます。',
    '按 docs/PLUGIN_SDK.md 的格式编写 plugin.json，运行 scripts/plugins-build.py，就会包含在下一个界面包中。')

# ── pairing extras ──
add('deck.v18.pair.otaTitle', '화면 업데이트 확인', 'Check for screen updates', '画面アップデートを確認', '检查界面更新')
add('deck.v18.pair.check', '확인', 'Check', '確認', '检查')
add('deck.v18.pair.checking', '업데이트를 확인하는 중…', 'Checking for updates…', 'アップデートを確認しています…', '正在检查更新…')
add('deck.v18.pair.upToDate', '이미 최신 화면입니다.', 'The screen is up to date.', 'すでに最新の画面です。', '界面已是最新。')
add('deck.v18.pair.available', 'v{version} 화면을 받을 수 있습니다 ({size} KB).', 'v{version} is available ({size} KB).', 'v{version} の画面を取得できます ({size} KB)。', '可获取 v{version} 界面（{size} KB）。')
add('deck.v18.pair.apply', '지금 적용', 'Apply now', '今すぐ適用', '立即应用')
add('deck.v18.pair.applied', 'v{version} 적용 완료 — 새로 고칩니다.', 'v{version} applied — reloading.', 'v{version} を適用しました — 再読み込みします。', 'v{version} 已应用 — 正在刷新。')
add('deck.v18.pair.needApp', '앱 v{version} 이상이 필요합니다.', 'Needs app v{version} or newer.', 'アプリ v{version} 以上が必要です。', '需要 v{version} 或更新的应用。')
add('deck.v18.pair.failed', '확인하지 못했습니다: {error}', 'Could not check: {error}', '確認できませんでした: {error}', '检查失败：{error}')
add('deck.v18.pair.website', '웹사이트에서 받기', 'Get it from the website', 'ウェブサイトから入手', '从网站获取')
add('deck.v18.pair.releaseNotes', '릴리스 노트', 'Release notes', 'リリースノート', '发行说明')
add('deck.v18.pair.stateLine', '앱 {native} · 화면 {bundle}', 'App {native} · screen {bundle}', 'アプリ {native} · 画面 {bundle}', '应用 {native} · 界面 {bundle}')
add('deck.v18.pair.builtin', '기본 화면', 'built-in screen', '基本画面', '内置界面')

# ── patch notes v2.0.0 ──
P = 'patchnotes.v2_0_0.'
add(P + 'eyebrow', 'v2.0.0 라이브 PC', 'v2.0.0 LIVE PC', 'v2.0.0 ライブ PC', 'v2.0.0 实时电脑')
add(P + 'title', 'PC의 모든 것을 손안에서', 'All of the PC, in your hand', 'PC のすべてを手のひらに', '把电脑的一切握在手中')
add(P + 'subtitle', '{version} — 새 화면과 함께 찾아온 9가지', '{version} — nine new things, no reinstall', '{version} — 再インストール不要の9つの新機能', '{version} — 无需重装，九项新功能')
add(P + 'card1.title', 'PC 실행 앱 자동 전환', 'Foreground app auto-switch', '実行アプリで自動切替', '前台应用自动切换')
add(P + 'card1.body', 'PC에서 창을 바꾸면 규칙에 맞춰 조작대 페이지가 슬라이드로 넘어갑니다. 어떤 앱이 앞에 있는지 상단에 항상 표시됩니다.',
    'Change windows on the PC and the deck slides to the page your rule chose — the active app is always shown in the top bar.',
    'PC でウィンドウを変えると、ルールに合わせてデッキのページがスライドします。前面のアプリは常に上部に表示されます。',
    '在电脑上切换窗口，面板会按规则滑到对应页面，前台应用始终显示在顶栏。')
add(P + 'card2.title', '트랙패드 · 무선 키보드', 'Trackpad & wireless keyboard', 'トラックパッド・ワイヤレスキーボード', '触控板与无线键盘')
add(P + 'card2.body', '화면 전체 트랙패드로 클릭·스크롤·드래그하고, 키보드로 한글까지 그대로 보냅니다. 침대에서 PC를 다루는 용도입니다.',
    'A full-screen trackpad for click, scroll and drag, plus a keyboard that sends any language as-is. Made for using the PC from bed.',
    '全画面トラックパッドでクリック・スクロール・ドラッグ、キーボードはそのままの文字を送ります。ベッドから PC を操作するための機能です。',
    '全屏触控板完成点击、滚动和拖拽，键盘原样发送多语言文本。为在床上操作电脑而做。')
add(P + 'card3.title', '클립보드 · 이미지 · 미니뷰', 'Clipboard, image & mini-view', 'クリップボード・画像・ミニビュー', '剪贴板、图片与小窗')
add(P + 'card3.body', '텍스트와 이미지를 원탭으로 주고받고, PC 화면을 작게 띄워 게임 로딩이나 렌더 진행을 확인합니다. 캡처는 5~15fps로 조절됩니다.',
    'Text and images go both ways in one tap, and the PC screen stays in a small live view for loading screens or renders at 5–15 fps.',
    'テキストと画像をワンタップでやり取りし、PC 画面を小さく表示して読み込みやレンダーを確認できます。キャプチャは 5〜15fps で調整できます。',
    '文本与图片一键双向传输，小窗实时查看电脑屏幕，用于加载或渲染进度，帧率可在 5–15fps 调整。')
add(P + 'card4.title', '앱별 볼륨 · 게이밍 계기판', 'Mixer & gaming dashboard', 'アプリ別音量・ゲーミング計器盤', '应用音量与游戏仪表盘')
add(P + 'card4.body', '앱마다 실시간 볼륨과 음소거를 맞추고, CPU·GPU·VRAM·FPS·프레임타임을 게이지와 그래프로 한 화면에서 봅니다.',
    'Live per-app volume and mute, plus CPU, GPU, VRAM, FPS and frame time as gauges and a graph on one screen.',
    'アプリごとのリアルタイム音量とミュート、CPU・GPU・VRAM・FPS・フレームタイムをゲージとグラフで一画面に表示します。',
    '按应用实时调节音量与静音，并在一个屏幕用仪表和曲线查看 CPU、GPU、显存、FPS 与帧时间。')
add(P + 'card5.title', '굿나잇 · WOL · 플러그인', 'Goodnight, WOL & plugins', 'おやすみ・WOL・プラグイン', '晚安、唤醒与插件')
add(P + 'card5.body', '한 번에 소리·모니터·잠금을 정리하고, 꺼진 PC를 매직 패킷으로 켜고, 플러그인으로 내 버튼을 늘립니다.',
    'Tidy audio, monitors and lock in one tap, wake a sleeping PC with a magic packet, and grow your own buttons with plugins.',
    '音・モニター・ロックをワンタップで整え、電源の切れた PC をマジックパケットで起動し、プラグインでボタンを増やせます。',
    '一键整理声音、显示器与锁定，用魔术包唤醒已关机的电脑，并通过插件扩展自己的按钮。')
add(P + 'cta', '사용해 보기', 'Try it', '使ってみる', '试试看')
add(P + 'lang.ko', '한국어', 'Korean', '韓国語', '韩语')
add(P + 'lang.en', 'English', 'English', '英語', '英语')
add(P + 'lang.ja', '日本語', 'Japanese', '日本語', '日语')
add(P + 'lang.zh', '简体中文', 'Chinese', '中国語', '中文')


def main():
    files = {}
    for lang in ('ko', 'en', 'ja', 'zh-CN'):
        p = os.path.join(ROOT, 'i18n', lang + '.json')
        with open(p, encoding='utf-8') as f:
            files[lang] = json.load(f)
    added = 0
    for key, vals in K.items():
        for lang, v in vals.items():
            if key not in files[lang]:
                added += 1
            files[lang][key] = v
    for lang, d in files.items():
        ordered = {k: d[k] for k in sorted(d)}
        with open(os.path.join(ROOT, 'i18n', lang + '.json'), 'w', encoding='utf-8') as f:
            json.dump(ordered, f, ensure_ascii=False, indent=2)
            f.write('\n')
    print('keys:', len(K), 'entries written:', added)

if __name__ == '__main__':
    main()
