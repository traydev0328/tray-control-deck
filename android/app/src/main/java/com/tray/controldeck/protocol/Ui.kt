// GENERATED FILE — do not edit by hand.
// Source: i18n/ko.json + en + ja + zh-CN (python3 scripts/i18n-build.py).
package com.tray.controldeck.protocol

import com.tray.controldeck.BuildConfig
import java.util.Locale

/**
 * Native texts for the Android app (connection status, diagnostics, pairing errors).
 * GENERATED from i18n/{ko,en,ja,zh-CN}.json by scripts/i18n-build.py — edit the language files, not this object.
 * Keys are the Korean source sentence, so a missing translation falls back to Korean instead of showing an id.
 * Only the sentences the Kotlin sources use are included.
 */
object Ui {
    private fun part1(): Map<String, Map<String, String>> = mapOf(
        "(시스템 보고값)" to mapOf("ko" to "(시스템 보고값)", "en" to "(as reported by the system)", "ja" to "（システムの報告値）", "zh-CN" to "（系统报告值）"),
        "1. 태블릿 네트워크" to mapOf("ko" to "1. 태블릿 네트워크", "en" to "1. Tablet network", "ja" to "1. タブレットのネットワーク", "zh-CN" to "1. 平板网络"),
        "2. PC 주소 후보" to mapOf("ko" to "2. PC 주소 후보", "en" to "2. Candidate PC addresses", "ja" to "2. PC アドレスの候補", "zh-CN" to "2. 候选电脑地址"),
        "2. 페어링" to mapOf("ko" to "2. 페어링", "en" to "2. Pairing", "ja" to "2. ペアリング", "zh-CN" to "2. 配对"),
        "3. 같은 LAN" to mapOf("ko" to "3. 같은 LAN", "en" to "3. Same LAN", "ja" to "3. 同じ LAN", "zh-CN" to "3. 同一局域网"),
        "5. TLS 키 확인" to mapOf("ko" to "5. TLS 키 확인", "en" to "5. TLS key check", "ja" to "5. TLS キー確認", "zh-CN" to "5. TLS 密钥校验"),
        "5. mDNS 검색" to mapOf("ko" to "5. mDNS 검색", "en" to "5. mDNS discovery", "ja" to "5. mDNS 検索", "zh-CN" to "5. mDNS 搜索"),
        "6. 인증/세션" to mapOf("ko" to "6. 인증/세션", "en" to "6. Auth / session", "ja" to "6. 認証／セッション", "zh-CN" to "6. 认证/会话"),
        "MAC 주소 형식 오류" to mapOf("ko" to "MAC 주소 형식 오류", "en" to "Invalid MAC address format", "ja" to "MAC アドレスの形式エラー", "zh-CN" to "MAC 地址格式错误"),
        "MAC 주소 형식이 아닙니다" to mapOf("ko" to "MAC 주소 형식이 아닙니다", "en" to "That is not a MAC address", "ja" to "MAC アドレスの形式ではありません", "zh-CN" to "MAC 地址格式不正确"),
        "PC 보안 키가 저장된 값과 다릅니다. 의도한 변경이 아니면 연결하지 마세요." to mapOf("ko" to "PC 보안 키가 저장된 값과 다릅니다. 의도한 변경이 아니면 연결하지 마세요.", "en" to "The PC security key differs from the saved one. Do not connect unless you expected this change.", "ja" to "PC のセキュリティキーが保存値と異なります。意図した変更でなければ接続しないでください。", "zh-CN" to "电脑安全密钥与保存值不同。若非有意更改，请勿连接。"),
        "PC 응답이 없습니다" to mapOf("ko" to "PC 응답이 없습니다", "en" to "The PC did not answer", "ja" to "PC から応答がありません", "zh-CN" to "电脑没有响应"),
        "PC 찾는 중" to mapOf("ko" to "PC 찾는 중", "en" to "Looking for the PC", "ja" to "PC を検索中", "zh-CN" to "正在查找电脑"),
        "PC 켜짐을 확인하지 못했습니다. BIOS/NIC Wake-on-LAN 설정을 확인해 주세요." to mapOf("ko" to "PC 켜짐을 확인하지 못했습니다. BIOS/NIC Wake-on-LAN 설정을 확인해 주세요.", "en" to "The PC did not confirm it woke up. Check BIOS/NIC Wake-on-LAN settings.", "ja" to "PC の起動を確認できませんでした。BIOS/NIC の Wake-on-LAN 設定を確認してください。", "zh-CN" to "未能确认电脑已开机。请检查 BIOS/网卡的 Wake-on-LAN 设置。"),
        "PC 화면에서 '{p0}' 연결 요청을 승인해 주세요" to mapOf("ko" to "PC 화면에서 '{p0}' 연결 요청을 승인해 주세요", "en" to "Approve the connection request from '{p0}' on the PC", "ja" to "PC の画面で「{p0}」の接続要求を承認してください", "zh-CN" to "请在电脑屏幕上批准“{p0}”的连接请求"),
        "PC가 잠겨 있어 입력 명령을 실행할 수 없습니다." to mapOf("ko" to "PC가 잠겨 있어 입력 명령을 실행할 수 없습니다.", "en" to "The PC is locked, so input commands cannot run.", "ja" to "PC がロックされているため入力コマンドを実行できません。", "zh-CN" to "电脑已锁定，无法执行输入命令。"),
        "PC에 연결되어 있지 않습니다" to mapOf("ko" to "PC에 연결되어 있지 않습니다", "en" to "You are not connected to the PC", "ja" to "PC に接続されていません", "zh-CN" to "未连接到电脑"),
        "PC에 연결할 수 없습니다. 같은 Wi-Fi/LAN, PC 엔진 실행, 방화벽(개인 네트워크)을 확인해 주세요." to mapOf("ko" to "PC에 연결할 수 없습니다. 같은 Wi-Fi/LAN, PC 엔진 실행, 방화벽(개인 네트워크)을 확인해 주세요.", "en" to "Cannot reach the PC. Check the same Wi-Fi/LAN, the PC engine and the firewall (private network).", "ja" to "PC に接続できません。同じ Wi-Fi/LAN、PC エンジンの起動、ファイアウォール（プライベート）を確認してください。", "zh-CN" to "无法连接电脑。请确认同一 Wi‑Fi/局域网、电脑引擎和防火墙（专用网络）。"),
        "PC에서 연결을 거절했습니다." to mapOf("ko" to "PC에서 연결을 거절했습니다.", "en" to "The PC refused the connection.", "ja" to "PC が接続を拒否しました。", "zh-CN" to "电脑拒绝了连接。"),
        "PC에서 원격 조작이 일시 중지되었습니다." to mapOf("ko" to "PC에서 원격 조작이 일시 중지되었습니다.", "en" to "Remote control is paused on the PC.", "ja" to "PC でリモート操作が一時停止されています。", "zh-CN" to "电脑上的远程控制已暂停。"),
        "PC에서 이 기기의 연결이 해제되었습니다. 다시 페어링해 주세요." to mapOf("ko" to "PC에서 이 기기의 연결이 해제되었습니다. 다시 페어링해 주세요.", "en" to "The PC removed this device. Pair again.", "ja" to "PC でこの端末が解除されました。もう一度ペアリングしてください。", "zh-CN" to "电脑已移除本设备，请重新配对。"),
        "PC에서 조작대가 변경되었습니다. 최신 화면을 동기화한 뒤 다시 눌러 주세요." to mapOf("ko" to "PC에서 조작대가 변경되었습니다. 최신 화면을 동기화한 뒤 다시 눌러 주세요.", "en" to "The deck changed on the PC. Wait for the latest screen, then tap again.", "ja" to "PC でデッキが変更されました。最新の画面を同期してから再度押してください。", "zh-CN" to "电脑上的面板已更改。请同步最新画面后再按一次。"),
        "PC와 연결되어 있지 않아 실행하지 않았습니다." to mapOf("ko" to "PC와 연결되어 있지 않아 실행하지 않았습니다.", "en" to "Not run — the tablet is not connected to the PC.", "ja" to "PC と接続していないため実行しませんでした。", "zh-CN" to "未连接电脑，因此未执行。"),
        "PC와 태블릿 앱 버전이 호환되지 않습니다. 두 프로그램을 업데이트해 주세요." to mapOf("ko" to "PC와 태블릿 앱 버전이 호환되지 않습니다. 두 프로그램을 업데이트해 주세요.", "en" to "The PC and tablet app versions are not compatible. Update both.", "ja" to "PC とタブレットアプリのバージョンが互換ではありません。両方を更新してください。", "zh-CN" to "电脑与平板应用版本不兼容，请更新两者。"),
        "PC의 Wake-on-LAN 정보가 없습니다. PC가 켜진 상태에서 한 번 연결해 주세요." to mapOf("ko" to "PC의 Wake-on-LAN 정보가 없습니다. PC가 켜진 상태에서 한 번 연결해 주세요.", "en" to "This PC has no Wake-on-LAN information. Connect once while the PC is on.", "ja" to "PC の Wake-on-LAN 情報がありません。PC が起動している状態で一度接続してください。", "zh-CN" to "没有这台电脑的 Wake-on-LAN 信息。请在电脑开机时先连接一次。"),
        "QR 코드가 만료되었습니다. PC에서 새 QR을 만들어 주세요." to mapOf("ko" to "QR 코드가 만료되었습니다. PC에서 새 QR을 만들어 주세요.", "en" to "The QR code expired. Create a new one on the PC.", "ja" to "QR コードの有効期限が切れました。PC で新しい QR を作成してください。", "zh-CN" to "QR 码已过期，请在电脑上生成新的 QR 码。"),
        "TRAY Control Deck QR 코드가 아닙니다" to mapOf("ko" to "TRAY Control Deck QR 코드가 아닙니다", "en" to "This is not a TRAY Control Deck QR code", "ja" to "TRAY Control Deck の QR コードではありません", "zh-CN" to "这不是 TRAY Control Deck 的 QR 码"),
        "host certificate expired — 재페어링 필요" to mapOf("ko" to "host certificate expired — 재페어링 필요", "en" to "host certificate expired — pair again", "ja" to "host 証明書の有効期限切れ — 再ペアリングが必要", "zh-CN" to "主机证书已过期 — 需要重新配对"),
        "median %.0f ms · p95 %.0f ms (%d 샘플, 응용 계층 ping)" to mapOf("ko" to "median %.0f ms · p95 %.0f ms (%d 샘플, 응용 계층 ping)", "en" to "median %.0f ms · p95 %.0f ms (%d samples, application-layer ping)", "ja" to "median %.0f ms · p95 %.0f ms（%d サンプル、アプリ層 ping）", "zh-CN" to "median %.0f ms · p95 %.0f ms（%d 个样本，应用层 ping）"),
        "{p0} MiB 사용 · 여유 {p1} MiB" to mapOf("ko" to "{p0} MiB 사용 · 여유 {p1} MiB", "en" to "{p0} MiB used · {p1} MiB free", "ja" to "{p0} MiB 使用 · 空き {p1} MiB", "zh-CN" to "已用 {p0} MiB · 可用 {p1} MiB"),
        "{p0} 에 연결 중…" to mapOf("ko" to "{p0} 에 연결 중…", "en" to "Connecting to {p0}…", "ja" to "{p0} に接続中…", "zh-CN" to "正在连接 {p0}…"),
        "△ 서브넷이 다릅니다 — 게스트 Wi‑Fi/다른 공유기일 수 있음" to mapOf("ko" to "△ 서브넷이 다릅니다 — 게스트 Wi‑Fi/다른 공유기일 수 있음", "en" to "△ Different subnet — possibly a guest Wi‑Fi or another router", "ja" to "△ サブネットが異なります — ゲスト Wi‑Fi／別のルーターの可能性", "zh-CN" to "△ 子网不同 — 可能是访客 Wi‑Fi 或另一个路由器"),
        "✓ 같은 서브넷(/24 기준)" to mapOf("ko" to "✓ 같은 서브넷(/24 기준)", "en" to "✓ Same subnet (based on /24)", "ja" to "✓ 同じサブネット（/24 基準）", "zh-CN" to "✓ 同一子网（按 /24）"),
        "✓ 발견: {p0} — 자동으로 새 주소를 사용합니다" to mapOf("ko" to "✓ 발견: {p0} — 자동으로 새 주소를 사용합니다", "en" to "✓ Found: {p0} — the new address is used automatically", "ja" to "✓ 発見: {p0} — 新しいアドレスを自動で使います", "zh-CN" to "✓ 已发现：{p0} — 会自动使用新地址"),
        "✓ 열림 (%.0f ms)" to mapOf("ko" to "✓ 열림 (%.0f ms)", "en" to "✓ Open (%.0f ms)", "ja" to "✓ 開いています（%.0f ms）", "zh-CN" to "✓ 已开放（%.0f ms）"),
        "✓ 저장된 PC 보안 키와 일치" to mapOf("ko" to "✓ 저장된 PC 보안 키와 일치", "en" to "✓ Matches the saved PC security key", "ja" to "✓ 保存された PC のセキュリティキーと一致", "zh-CN" to "✓ 与已保存的电脑安全密钥一致"),
        "✕ PC 보안 키가 다릅니다 — 재페어링 필요 (경고를 무시하지 마세요)" to mapOf("ko" to "✕ PC 보안 키가 다릅니다 — 재페어링 필요 (경고를 무시하지 마세요)", "en" to "✕ The PC security key is different — pair again (do not ignore this warning)", "ja" to "✕ PC のセキュリティキーが異なります — 再ペアリングが必要（警告を無視しないでください）", "zh-CN" to "✕ 电脑安全密钥不同 — 需要重新配对（请勿忽略此警告）"),
        "✕ Wi‑Fi 주소 없음 — Wi‑Fi에 연결해 주세요" to mapOf("ko" to "✕ Wi‑Fi 주소 없음 — Wi‑Fi에 연결해 주세요", "en" to "✕ No Wi‑Fi address — connect to Wi‑Fi", "ja" to "✕ Wi‑Fi アドレスなし — Wi‑Fi に接続してください", "zh-CN" to "✕ 没有 Wi‑Fi 地址 — 请连接 Wi‑Fi"),
        "✕ {p0} — PC 엔진 실행, Windows 방화벽(개인 네트워크 허용), AP 격리 확인" to mapOf("ko" to "✕ {p0} — PC 엔진 실행, Windows 방화벽(개인 네트워크 허용), AP 격리 확인", "en" to "✕ {p0} — check the PC engine, the Windows firewall (private network) and AP isolation", "ja" to "✕ {p0} — PC エンジンの起動、Windows ファイアウォール（プライベート）、AP アイソレーションを確認", "zh-CN" to "✕ {p0} — 请检查电脑引擎、Windows 防火墙（专用网络）与 AP 隔离"),
        "✕ 찾지 못함 (멀티캐스트 차단/AP 격리 가능)" to mapOf("ko" to "✕ 찾지 못함 (멀티캐스트 차단/AP 격리 가능)", "en" to "✕ Not found (multicast blocked / AP isolation possible)", "ja" to "✕ 見つかりません（マルチキャスト遮断／AP アイソレーションの可能性）", "zh-CN" to "✕ 未找到（可能屏蔽了组播或启用了 AP 隔离）"),
        "✕ 페어링된 PC 없음" to mapOf("ko" to "✕ 페어링된 PC 없음", "en" to "✕ No paired PC", "ja" to "✕ ペアリングされた PC がありません", "zh-CN" to "✕ 没有已配对的电脑"),
        "계속할까요?" to mapOf("ko" to "계속할까요?", "en" to "Continue?", "ja" to "続けますか？", "zh-CN" to "要继续吗？"),
        "구성 받는 중" to mapOf("ko" to "구성 받는 중", "en" to "Fetching the layout", "ja" to "構成を受信中", "zh-CN" to "正在获取布局"),
        "권한 필요" to mapOf("ko" to "권한 필요", "en" to "Permission required", "ja" to "権限が必要", "zh-CN" to "需要权限"),
        "네트워크에서 PC를 찾지 못했습니다. AP 격리/게스트 Wi-Fi 여부를 확인해 주세요." to mapOf("ko" to "네트워크에서 PC를 찾지 못했습니다. AP 격리/게스트 Wi-Fi 여부를 확인해 주세요.", "en" to "The PC was not found on the network. Check AP isolation or guest Wi‑Fi.", "ja" to "ネットワークで PC が見つかりません。AP アイソレーション／ゲスト Wi‑Fi を確認してください。", "zh-CN" to "在网络上未找到电脑。请检查 AP 隔离或访客 Wi‑Fi。"),
        "동기화 중" to mapOf("ko" to "동기화 중", "en" to "Syncing", "ja" to "同期中", "zh-CN" to "正在同步"),
        "동기화에 실패했습니다. 이전 조작대를 유지합니다." to mapOf("ko" to "동기화에 실패했습니다. 이전 조작대를 유지합니다.", "en" to "Sync failed. The previous deck stays.", "ja" to "同期に失敗しました。以前のデッキを保持します。", "zh-CN" to "同步失败，保留之前的面板。"),
        "매직 패킷 전송 완료 ({p0}) — 부팅 확인 대기 중" to mapOf("ko" to "매직 패킷 전송 완료 ({p0}) — 부팅 확인 대기 중", "en" to "Magic packet sent ({p0}) — waiting for the PC to confirm boot", "ja" to "マジックパケット送信完了（{p0}）— 起動確認待ち", "zh-CN" to "魔术包已发送（{p0}）— 等待确认开机"),
        "버전 불일치" to mapOf("ko" to "버전 불일치", "en" to "Version mismatch", "ja" to "バージョン不一致", "zh-CN" to "版本不匹配"),
        "보안 지문이 일치하지 않습니다" to mapOf("ko" to "보안 지문이 일치하지 않습니다", "en" to "The security fingerprint does not match", "ja" to "セキュリティ指紋が一致しません", "zh-CN" to "安全指纹不一致"),
        "보안 키 변경됨" to mapOf("ko" to "보안 키 변경됨", "en" to "Security key changed", "ja" to "セキュリティキー変更", "zh-CN" to "安全密钥已变更"),
        "승인 대기 시간이 초과되었습니다" to mapOf("ko" to "승인 대기 시간이 초과되었습니다", "en" to "Timed out waiting for approval", "ja" to "承認待ちがタイムアウトしました", "zh-CN" to "等待批准超时"),
        "아직 PC의 활성 창을 받지 못했습니다" to mapOf("ko" to "아직 PC의 활성 창을 받지 못했습니다", "en" to "The PC has not reported an active window yet", "ja" to "PC のアクティブウィンドウをまだ受信していません", "zh-CN" to "尚未收到电脑的前台窗口"),
        "연결 불안정" to mapOf("ko" to "연결 불안정", "en" to "Connection unstable", "ja" to "接続不安定", "zh-CN" to "连接不稳定"),
        "연결 중" to mapOf("ko" to "연결 중", "en" to "Connecting", "ja" to "接続中", "zh-CN" to "正在连接"),
        "연결 해제됨" to mapOf("ko" to "연결 해제됨", "en" to "Unpaired", "ja" to "接続解除", "zh-CN" to "已解除连接"),
        "연결됨" to mapOf("ko" to "연결됨", "en" to "Connected", "ja" to "接続済み", "zh-CN" to "已连接"),
        "연결이 끊겨 결과를 확인하지 못했습니다. 자동으로 다시 실행하지 않습니다." to mapOf("ko" to "연결이 끊겨 결과를 확인하지 못했습니다. 자동으로 다시 실행하지 않습니다.", "en" to "The connection dropped before the result arrived. It is not re-run automatically.", "ja" to "接続が切れたため結果を確認できませんでした。自動で再実行はしません。", "zh-CN" to "连接中断，未能确认结果。不会自动重新执行。"),
        "오프라인" to mapOf("ko" to "오프라인", "en" to "Offline", "ja" to "オフライン", "zh-CN" to "离线"),
        "올바르지 않은 페어링 정보입니다." to mapOf("ko" to "올바르지 않은 페어링 정보입니다.", "en" to "The pairing information is not valid.", "ja" to "正しくないペアリング情報です。", "zh-CN" to "配对信息无效。"),
        "요청이 너무 많습니다. 잠시 후 다시 시도해 주세요." to mapOf("ko" to "요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.", "en" to "Too many requests. Try again in a moment.", "ja" to "リクエストが多すぎます。しばらくしてからお試しください。", "zh-CN" to "请求过多，请稍后再试。"),
        "응답이 없어 결과를 확인하지 못했습니다" to mapOf("ko" to "응답이 없어 결과를 확인하지 못했습니다", "en" to "No response — the result could not be confirmed", "ja" to "応答がないため結果を確認できませんでした", "zh-CN" to "没有响应，无法确认结果"),
        "이 기기에서 재생할 수 없는 영상 형식입니다." to mapOf("ko" to "이 기기에서 재생할 수 없는 영상 형식입니다.", "en" to "This device cannot play that video format.", "ja" to "この端末では再生できない映像形式です。", "zh-CN" to "本设备无法播放此视频格式。"),
        "이미 사용된 QR 코드입니다. 새 QR을 만들어 주세요." to mapOf("ko" to "이미 사용된 QR 코드입니다. 새 QR을 만들어 주세요.", "en" to "This QR code was already used. Create a new one.", "ja" to "すでに使用された QR コードです。新しい QR を作成してください。", "zh-CN" to "此 QR 码已被使用，请生成新的。"),
        "인증 중" to mapOf("ko" to "인증 중", "en" to "Authenticating", "ja" to "認証中", "zh-CN" to "正在认证"),
        "인증이 필요합니다. 다시 페어링해 주세요." to mapOf("ko" to "인증이 필요합니다. 다시 페어링해 주세요.", "en" to "Authentication required. Pair again.", "ja" to "認証が必要です。もう一度ペアリングしてください。", "zh-CN" to "需要认证，请重新配对。"),
        "재연결 중" to mapOf("ko" to "재연결 중", "en" to "Reconnecting", "ja" to "再接続中", "zh-CN" to "正在重新连接"),
        "저장된 MAC 주소가 없습니다" to mapOf("ko" to "저장된 MAC 주소가 없습니다", "en" to "No MAC address is stored yet", "ja" to "保存された MAC アドレスがありません", "zh-CN" to "尚未保存 MAC 地址"),
        "저장된 인증 정보를 읽을 수 없습니다 (Keystore)" to mapOf("ko" to "저장된 인증 정보를 읽을 수 없습니다 (Keystore)", "en" to "Could not read the stored credentials (Keystore)", "ja" to "保存された認証情報を読み取れません（Keystore）", "zh-CN" to "无法读取已保存的凭据（Keystore）"),
        "전송된 파일이 손상되었습니다." to mapOf("ko" to "전송된 파일이 손상되었습니다.", "en" to "The transferred file is damaged.", "ja" to "転送されたファイルが破損しています。", "zh-CN" to "传输的文件已损坏。"),
        "조작대 백업 저장" to mapOf("ko" to "조작대 백업 저장", "en" to "Save deck backup", "ja" to "デッキのバックアップを保存", "zh-CN" to "保存面板备份"),
        "측정 없음" to mapOf("ko" to "측정 없음", "en" to "No measurements", "ja" to "測定なし", "zh-CN" to "无测量数据"),
        "태블릿" to mapOf("ko" to "태블릿", "en" to "tablet", "ja" to "タブレット", "zh-CN" to "平板"),
        "태블릿 저장 공간이 부족합니다." to mapOf("ko" to "태블릿 저장 공간이 부족합니다.", "en" to "The tablet is low on storage.", "ja" to "タブレットの空き容量が不足しています。", "zh-CN" to "平板存储空间不足。"),
        "토큰 없음" to mapOf("ko" to "토큰 없음", "en" to "No token", "ja" to "トークンがありません", "zh-CN" to "没有令牌"),
        "파일 받는 중" to mapOf("ko" to "파일 받는 중", "en" to "Downloading files", "ja" to "ファイル受信中", "zh-CN" to "正在下载文件"),
        "페어링 필요" to mapOf("ko" to "페어링 필요", "en" to "Pairing required", "ja" to "ペアリングが必要", "zh-CN" to "需要配对"),
        "폰 전용" to mapOf("ko" to "폰 전용", "en" to "phone", "ja" to "スマホ専用", "zh-CN" to "手机专用"),
        "프로토콜 v1" to mapOf("ko" to "프로토콜 v1", "en" to "protocol v1", "ja" to "プロトコル v1", "zh-CN" to "协议 v1"),
        "필요 {p0}MiB, 여유 {p1}MiB" to mapOf("ko" to "필요 {p0}MiB, 여유 {p1}MiB", "en" to "Needs {p0} MiB, {p1} MiB free", "ja" to "{p0} MiB 必要、空き {p1} MiB", "zh-CN" to "需要 {p0} MiB，可用 {p1} MiB"),
        "확인이 필요한 동작입니다." to mapOf("ko" to "확인이 필요한 동작입니다.", "en" to "This action needs confirmation.", "ja" to "確認が必要な動作です。", "zh-CN" to "此动作需要确认。"),
    )

    private val TABLE: Map<String, Map<String, String>> = part1()

    /** Build default language, else the system locale. */
    @Volatile
    var lang: String = when (BuildConfig.DEFAULT_LANG) {
        "ko", "en", "ja", "zh-CN" -> BuildConfig.DEFAULT_LANG
        else -> when (Locale.getDefault().language.lowercase()) {
            "ko" -> "ko"; "ja" -> "ja"; "zh" -> "zh-CN"; else -> "en"
        }
    }

    fun t(key: String): String = TABLE[key]?.get(lang) ?: TABLE[key]?.get("ko") ?: key

    fun t(lang: String, key: String): String = TABLE[key]?.get(lang) ?: TABLE[key]?.get("ko") ?: key

    /** Fills {name} placeholders. */
    fun f(key: String, vararg args: Pair<String, Any?>): String {
        var s = t(key)
        for ((k, v) in args) s = s.replace("{" + k + "}", v?.toString() ?: "")
        return s
    }
}
