; TRAY Control Deck — Windows installer (NSIS 3, Unicode). Spec §21.1.
; Build (Linux or Windows):  makensis -DAPPDIR=<publish dir> -DOUTFILE=<exe> installer/setup.nsi
; English edition (English shown first in the language dialog): add -DEN_EDITION
;
; Languages: Korean, English, Japanese, Simplified Chinese. Every user-facing string is a LangString,
; so the installer follows the language the user picks at the very start (MUI_LANGDLL_DISPLAY).
Unicode true
ManifestDPIAware true
SetCompressor /SOLID lzma
SetCompressorDictSize 64
RequestExecutionLevel admin          ; needed for Program Files + firewall rule. The Engine itself always runs non-elevated.

!ifndef APPDIR
  !define APPDIR "..\windows\out\app"
!endif
!ifndef OUTFILE
  !define OUTFILE "..\dist\TRAY_Control_Deck_Setup.exe"
!endif
!define PRODUCT "TRAY Control Deck"
!define VERSION "2.0.0"
!define PUBLISHER "TRAY"
!define UNINSTKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\TRAYControlDeck"
!define RUNKEY "Software\Microsoft\Windows\CurrentVersion\Run"
!define PORT "43728"

Name "${PRODUCT}"
OutFile "${OUTFILE}"
InstallDir "$PROGRAMFILES64\TRAY Control Deck"
InstallDirRegKey HKLM "${UNINSTKEY}" "InstallLocation"
BrandingText "TRAY Control Deck ${VERSION}"
VIProductVersion "2.0.0.0"
VIAddVersionKey "ProductName" "${PRODUCT}"
VIAddVersionKey "FileDescription" "TRAY Control Deck Setup"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "CompanyName" "${PUBLISHER}"
VIAddVersionKey "LegalCopyright" "TRAY"

!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "x64.nsh"
!include "FileFunc.nsh"

!define MUI_ICON "..\assets\icons\traydeck.ico"
!define MUI_UNICON "..\assets\icons\traydeck.ico"
!define MUI_WELCOMEFINISHPAGE_BITMAP "..\assets\icons\installer-side.bmp"
!define MUI_HEADERIMAGE
!define MUI_HEADERIMAGE_BITMAP "..\assets\icons\installer-header.bmp"
!define MUI_HEADERIMAGE_RIGHT
!define MUI_ABORTWARNING
; dark welcome/finish pages that match the side artwork and the HTML Studio
!define MUI_BGCOLOR "0B0F1A"
!define MUI_TEXTCOLOR "EEF2FB"
!define MUI_INSTFILESPAGE_COLORS "C9D3EA 0B0F1A"
!define MUI_INSTFILESPAGE_PROGRESSBAR "smooth"
!define MUI_COMPONENTSPAGE_SMALLDESC

; ── language strings ───────────────────────────────────────────────────────────
; Text is kept short enough for the standard MUI pages in every language.
LangString S_WELCOME_TITLE ${LANG_KOREAN}      "TRAY Control Deck ${VERSION} 설치"
LangString S_WELCOME_TITLE ${LANG_ENGLISH}     "Install TRAY Control Deck ${VERSION}"
LangString S_WELCOME_TITLE ${LANG_JAPANESE}    "TRAY Control Deck ${VERSION} のインストール"
LangString S_WELCOME_TITLE ${LANG_SIMPCHINESE} "安装 TRAY Control Deck ${VERSION}"

LangString S_WELCOME_TEXT ${LANG_KOREAN}      "Windows PC를 Android 태블릿 스트림덱·실시간 모니터로 조작하는 TRAY Control Deck을 설치합니다.$\r$\n$\r$\n• Control Deck Engine (트레이 상주, 일반 사용자 권한)$\r$\n• Control Deck Studio (HTML 조작대 편집기)$\r$\n$\r$\n외부 서버·회원가입 없이 같은 Wi-Fi/LAN에서 직접 연결합니다. 이 설치 파일은 코드 서명되지 않은 개인용 빌드일 수 있으며, 배포처의 SHA256SUMS.txt로 확인해 주세요."
LangString S_WELCOME_TEXT ${LANG_ENGLISH}     "Installs TRAY Control Deck, which turns a Windows PC into a wireless stream deck and live monitor for an Android tablet.$\r$\n$\r$\n• Control Deck Engine (runs in the tray, normal user rights)$\r$\n• Control Deck Studio (HTML deck editor)$\r$\n$\r$\nIt connects directly over the same Wi-Fi/LAN with no outside server and no sign-up. This installer may be an unsigned personal build — verify it against the publisher's SHA256SUMS.txt."
LangString S_WELCOME_TEXT ${LANG_JAPANESE}    "Windows PC を Android タブレットのワイヤレスストリームデッキ・ライブモニターにする TRAY Control Deck をインストールします。$\r$\n$\r$\n• Control Deck Engine（タスクトレイ常駐、通常ユーザー権限）$\r$\n• Control Deck Studio（HTML デッキエディター）$\r$\n$\r$\n外部サーバーも登録も不要で、同じ Wi-Fi/LAN で直接接続します。このインストーラーは署名されていない個人向けビルドの場合があります。配布元の SHA256SUMS.txt で確認してください。"
LangString S_WELCOME_TEXT ${LANG_SIMPCHINESE} "安装 TRAY Control Deck，把 Windows 电脑变成 Android 平板的无线控制面板与实时监视器。$\r$\n$\r$\n• Control Deck Engine（驻留托盘，普通用户权限）$\r$\n• Control Deck Studio（HTML 面板编辑器）$\r$\n$\r$\n无需外部服务器和注册，在同一 Wi-Fi/局域网内直接连接。此安装包可能是未签名的个人版本 — 请用发布方的 SHA256SUMS.txt 核对。"

LangString S_FINISH_TITLE ${LANG_KOREAN}      "설치가 완료되었습니다"
LangString S_FINISH_TITLE ${LANG_ENGLISH}     "Installation complete"
LangString S_FINISH_TITLE ${LANG_JAPANESE}    "インストールが完了しました"
LangString S_FINISH_TITLE ${LANG_SIMPCHINESE} "安装完成"

LangString S_FINISH_TEXT ${LANG_KOREAN}      "태블릿에 TRAY Control Deck 앱(APK)을 설치한 뒤, Studio의 '연결 · 기기'에서 QR 코드로 한 번만 연결하면 다음부터 자동으로 이어집니다.$\r$\n$\r$\nStudio 화면은 Windows에 기본 포함된 WebView2로 표시되며, WebView2가 없는 PC에서는 기존(클래식) 화면으로 자동 실행됩니다."
LangString S_FINISH_TEXT ${LANG_ENGLISH}     "Install the TRAY Control Deck app (APK) on the tablet, then pair once with a QR code from Connect · devices in Studio — after that it connects automatically.$\r$\n$\r$\nStudio is drawn with WebView2, which ships with Windows; on a PC without it the classic screen opens instead."
LangString S_FINISH_TEXT ${LANG_JAPANESE}    "タブレットに TRAY Control Deck アプリ（APK）をインストールし、Studio の「接続 · デバイス」で QR コードを使って一度だけペアリングすれば、以後は自動で接続します。$\r$\n$\r$\nStudio の画面は Windows に含まれる WebView2 で表示され、WebView2 がない PC では従来（クラシック）画面で起動します。"
LangString S_FINISH_TEXT ${LANG_SIMPCHINESE} "在平板安装 TRAY Control Deck 应用（APK），再用 Studio 的「连接 · 设备」扫描 QR 码配对一次，之后会自动连接。$\r$\n$\r$\nStudio 使用 Windows 自带的 WebView2 显示；没有 WebView2 的电脑会自动使用经典界面。"

LangString S_RUN_STUDIO ${LANG_KOREAN}      "TRAY Control Deck Studio 실행"
LangString S_RUN_STUDIO ${LANG_ENGLISH}     "Run TRAY Control Deck Studio"
LangString S_RUN_STUDIO ${LANG_JAPANESE}    "TRAY Control Deck Studio を起動"
LangString S_RUN_STUDIO ${LANG_SIMPCHINESE} "运行 TRAY Control Deck Studio"

LangString S_OPEN_README ${LANG_KOREAN}      "사용 설명서 열기"
LangString S_OPEN_README ${LANG_ENGLISH}     "Open the user guide"
LangString S_OPEN_README ${LANG_JAPANESE}    "ユーザーガイドを開く"
LangString S_OPEN_README ${LANG_SIMPCHINESE} "打开用户指南"

LangString S_ONLY_X64 ${LANG_KOREAN}      "TRAY Control Deck은 64비트(x64) Windows 10/11 전용입니다."
LangString S_ONLY_X64 ${LANG_ENGLISH}     "TRAY Control Deck runs only on 64-bit (x64) Windows 10/11."
LangString S_ONLY_X64 ${LANG_JAPANESE}    "TRAY Control Deck は 64 ビット（x64）Windows 10/11 専用です。"
LangString S_ONLY_X64 ${LANG_SIMPCHINESE} "TRAY Control Deck 仅支持 64 位（x64）Windows 10/11。"

LangString S_STOPPING ${LANG_KOREAN}      "실행 중인 엔진/Studio를 정상 종료하는 중…"
LangString S_STOPPING ${LANG_ENGLISH}     "Closing the running engine and Studio…"
LangString S_STOPPING ${LANG_JAPANESE}    "実行中のエンジン/Studio を終了しています…"
LangString S_STOPPING ${LANG_SIMPCHINESE} "正在关闭运行中的引擎与 Studio…"

LangString S_DB_BACKUP ${LANG_KOREAN}      "기존 데이터베이스를 백업했습니다 (pre-update)."
LangString S_DB_BACKUP ${LANG_ENGLISH}     "Backed up the existing database (pre-update)."
LangString S_DB_BACKUP ${LANG_JAPANESE}    "既存のデータベースをバックアップしました（pre-update）。"
LangString S_DB_BACKUP ${LANG_SIMPCHINESE} "已备份现有数据库（pre-update）。"

LangString S_COPY_FAILED ${LANG_KOREAN}      "파일을 복사하지 못했습니다 (디스크 공간/권한 확인). 설치를 중단합니다."
LangString S_COPY_FAILED ${LANG_ENGLISH}     "Could not copy the files (check disk space and permissions). The installation stops."
LangString S_COPY_FAILED ${LANG_JAPANESE}    "ファイルをコピーできませんでした（空き容量/権限を確認）。インストールを中止します。"
LangString S_COPY_FAILED ${LANG_SIMPCHINESE} "无法复制文件（请检查磁盘空间与权限）。安装已中止。"

LangString S_FW_FAILED ${LANG_KOREAN}      "방화벽 규칙을 등록하지 못했습니다 (코드 $0). Studio > 연결 > 네트워크 진단에서 확인해 주세요."
LangString S_FW_FAILED ${LANG_ENGLISH}     "Could not add the firewall rule (code $0). Check Studio > Connect > Network diagnostics."
LangString S_FW_FAILED ${LANG_JAPANESE}    "ファイアウォール規則を追加できませんでした（コード $0）。Studio > 接続 > ネットワーク診断で確認してください。"
LangString S_FW_FAILED ${LANG_SIMPCHINESE} "无法添加防火墙规则（代码 $0）。请在 Studio > 连接 > 网络诊断中检查。"

LangString S_ENGINE_LINK ${LANG_KOREAN}      "TRAY Control Deck 엔진 시작"
LangString S_ENGINE_LINK ${LANG_ENGLISH}     "Start TRAY Control Deck engine"
LangString S_ENGINE_LINK ${LANG_JAPANESE}    "TRAY Control Deck エンジンを起動"
LangString S_ENGINE_LINK ${LANG_SIMPCHINESE} "启动 TRAY Control Deck 引擎"

LangString S_UNINSTALL_LINK ${LANG_KOREAN}      "제거"
LangString S_UNINSTALL_LINK ${LANG_ENGLISH}     "Uninstall"
LangString S_UNINSTALL_LINK ${LANG_JAPANESE}    "アンインストール"
LangString S_UNINSTALL_LINK ${LANG_SIMPCHINESE} "卸载"

LangString S_HELPER_NOTE ${LANG_KOREAN}      "센서 도우미는 Studio > 센서 화면에서 '도우미 설치/시작'으로 활성화합니다 (로그인 작업 등록)."
LangString S_HELPER_NOTE ${LANG_ENGLISH}     "Enable the sensor helper from Studio > Sensors with Install/start helper (it registers a sign-in task)."
LangString S_HELPER_NOTE ${LANG_JAPANESE}    "センサーヘルパーは Studio > センサー画面の「ヘルパーをインストール/起動」で有効にします（サインインタスクを登録）。"
LangString S_HELPER_NOTE ${LANG_SIMPCHINESE} "在 Studio > 传感器 页面用「安装/启动助手」启用传感器助手（会注册登录任务）。"

; component names
LangString S_SEC_CORE ${LANG_KOREAN}      "TRAY Control Deck (엔진 + Studio)"
LangString S_SEC_CORE ${LANG_ENGLISH}     "TRAY Control Deck (engine + Studio)"
LangString S_SEC_CORE ${LANG_JAPANESE}    "TRAY Control Deck（エンジン + Studio）"
LangString S_SEC_CORE ${LANG_SIMPCHINESE} "TRAY Control Deck（引擎 + Studio）"

LangString S_SEC_FW ${LANG_KOREAN}      "개인 네트워크 방화벽 허용 (TCP ${PORT}, 로컬 서브넷만)"
LangString S_SEC_FW ${LANG_ENGLISH}     "Allow on the private network firewall (TCP ${PORT}, local subnet only)"
LangString S_SEC_FW ${LANG_JAPANESE}    "プライベートネットワークのファイアウォールを許可（TCP ${PORT}、ローカルサブネットのみ）"
LangString S_SEC_FW ${LANG_SIMPCHINESE} "允许专用网络防火墙（TCP ${PORT}，仅本地子网）"

LangString S_SEC_AUTOSTART ${LANG_KOREAN}      "Windows 로그인 시 엔진 자동 시작"
LangString S_SEC_AUTOSTART ${LANG_ENGLISH}     "Start the engine at Windows sign-in"
LangString S_SEC_AUTOSTART ${LANG_JAPANESE}    "Windows サインイン時にエンジンを自動起動"
LangString S_SEC_AUTOSTART ${LANG_SIMPCHINESE} "Windows 登录时自动启动引擎"

LangString S_SEC_PM ${LANG_KOREAN}      "게임 FPS 측정 도구 (Intel PresentMon, MIT)"
LangString S_SEC_PM ${LANG_ENGLISH}     "Game FPS tool (Intel PresentMon, MIT)"
LangString S_SEC_PM ${LANG_JAPANESE}    "ゲーム FPS 計測ツール（Intel PresentMon、MIT）"
LangString S_SEC_PM ${LANG_SIMPCHINESE} "游戏 FPS 工具（Intel PresentMon，MIT）"

LangString S_SEC_HELPER ${LANG_KOREAN}      "관리자 권한 센서 도우미 (CPU 온도·전력·팬)"
LangString S_SEC_HELPER ${LANG_ENGLISH}     "Elevated sensor helper (CPU temperature, power, fans)"
LangString S_SEC_HELPER ${LANG_JAPANESE}    "管理者権限のセンサーヘルパー（CPU 温度・電力・ファン）"
LangString S_SEC_HELPER ${LANG_SIMPCHINESE} "管理员权限传感器助手（CPU 温度、功耗、风扇）"

LangString S_SEC_DESKTOP ${LANG_KOREAN}      "바탕 화면 바로 가기"
LangString S_SEC_DESKTOP ${LANG_ENGLISH}     "Desktop shortcut"
LangString S_SEC_DESKTOP ${LANG_JAPANESE}    "デスクトップのショートカット"
LangString S_SEC_DESKTOP ${LANG_SIMPCHINESE} "桌面快捷方式"

; descriptions
LangString S_DESC_CORE ${LANG_KOREAN}      "백그라운드 엔진(트레이)과 Studio 편집기. .NET 런타임 포함(별도 설치 불필요)."
LangString S_DESC_CORE ${LANG_ENGLISH}     "Background engine (tray) and the Studio editor. The .NET runtime is included, nothing else to install."
LangString S_DESC_CORE ${LANG_JAPANESE}    "バックグラウンドエンジン（トレイ）と Studio エディター。.NET ランタイム同梱（別途インストール不要）。"
LangString S_DESC_CORE ${LANG_SIMPCHINESE} "后台引擎（托盘）与 Studio 编辑器。已包含 .NET 运行时，无需另行安装。"

LangString S_DESC_FW ${LANG_KOREAN}      "태블릿이 이 PC에 연결할 수 있도록 '개인' 네트워크의 같은 서브넷에서만 TCP ${PORT}를 허용합니다. 공용 네트워크는 열지 않습니다."
LangString S_DESC_FW ${LANG_ENGLISH}     "Allows TCP ${PORT} only from the same subnet on the Private network so the tablet can connect. Public networks stay closed."
LangString S_DESC_FW ${LANG_JAPANESE}    "タブレットが接続できるよう、プライベートネットワークの同じサブネットからのみ TCP ${PORT} を許可します。パブリックネットワークは開きません。"
LangString S_DESC_FW ${LANG_SIMPCHINESE} "仅允许专用网络同一子网通过 TCP ${PORT}，以便平板连接。公用网络不会开放。"

LangString S_DESC_AUTOSTART ${LANG_KOREAN}      "Windows에 로그인하면 엔진을 트레이에서 자동 실행합니다 (Studio 설정에서 언제든 끌 수 있음)."
LangString S_DESC_AUTOSTART ${LANG_ENGLISH}     "Starts the engine in the tray at Windows sign-in (turn it off any time in Studio settings)."
LangString S_DESC_AUTOSTART ${LANG_JAPANESE}    "Windows サインイン時にエンジンをトレイで自動起動します（Studio の設定でいつでもオフにできます）。"
LangString S_DESC_AUTOSTART ${LANG_SIMPCHINESE} "Windows 登录时在托盘中自动启动引擎（可随时在 Studio 设置中关闭）。"

LangString S_DESC_PM ${LANG_KOREAN}      "FPS·프레임타임·1% LOW 측정용 Intel PresentMon 2.4.1. 측정 시 관리자 권한 또는 'Performance Log Users' 그룹이 필요할 수 있습니다."
LangString S_DESC_PM ${LANG_ENGLISH}     "Intel PresentMon 2.4.1 for FPS, frametime and 1% LOW. Measuring may need administrator rights or the Performance Log Users group."
LangString S_DESC_PM ${LANG_JAPANESE}    "FPS・フレームタイム・1% LOW 計測用の Intel PresentMon 2.4.1。計測には管理者権限または Performance Log Users グループが必要な場合があります。"
LangString S_DESC_PM ${LANG_SIMPCHINESE} "用于 FPS、帧时间与 1% LOW 的 Intel PresentMon 2.4.1。测量可能需要管理员权限或 Performance Log Users 组。"

LangString S_DESC_HELPER ${LANG_KOREAN}      "LibreHardwareMonitor 기반 읽기 전용 센서 도우미 파일을 설치합니다. 실제 실행 등록은 Studio에서 UAC 승인 후 진행합니다."
LangString S_DESC_HELPER ${LANG_ENGLISH}     "Installs the read-only LibreHardwareMonitor-based sensor helper. It is registered to run only after you approve UAC in Studio."
LangString S_DESC_HELPER ${LANG_JAPANESE}    "LibreHardwareMonitor ベースの読み取り専用センサーヘルパーをインストールします。実行の登録は Studio で UAC を承認した後に行います。"
LangString S_DESC_HELPER ${LANG_SIMPCHINESE} "安装基于 LibreHardwareMonitor 的只读传感器助手。只有在 Studio 中批准 UAC 后才会注册运行。"

LangString S_DESC_DESKTOP ${LANG_KOREAN}      "바탕 화면에 Studio 바로 가기를 만듭니다."
LangString S_DESC_DESKTOP ${LANG_ENGLISH}     "Creates a Studio shortcut on the desktop."
LangString S_DESC_DESKTOP ${LANG_JAPANESE}    "デスクトップに Studio のショートカットを作成します。"
LangString S_DESC_DESKTOP ${LANG_SIMPCHINESE} "在桌面创建 Studio 快捷方式。"

; uninstall
LangString S_UN_SEC_CORE ${LANG_KOREAN}      "프로그램 제거"
LangString S_UN_SEC_CORE ${LANG_ENGLISH}     "Uninstall the program"
LangString S_UN_SEC_CORE ${LANG_JAPANESE}    "プログラムの削除"
LangString S_UN_SEC_CORE ${LANG_SIMPCHINESE} "卸载程序"

LangString S_UN_SEC_DATA ${LANG_KOREAN}      "사용자 데이터 삭제 (프로필·백업·기기 인증·센서 기록)"
LangString S_UN_SEC_DATA ${LANG_ENGLISH}     "Delete user data (profiles, backups, device trust, sensor history)"
LangString S_UN_SEC_DATA ${LANG_JAPANESE}    "ユーザーデータを削除（プロファイル・バックアップ・端末認証・センサー履歴）"
LangString S_UN_SEC_DATA ${LANG_SIMPCHINESE} "删除用户数据（配置、备份、设备信任、传感器记录）"

LangString S_UN_SEC_CACHE ${LANG_KOREAN}      "Studio 화면 캐시"
LangString S_UN_SEC_CACHE ${LANG_ENGLISH}     "Studio screen cache"
LangString S_UN_SEC_CACHE ${LANG_JAPANESE}    "Studio 画面キャッシュ"
LangString S_UN_SEC_CACHE ${LANG_SIMPCHINESE} "Studio 界面缓存"

LangString S_CONFIRM_WIPE ${LANG_KOREAN}      "조작대 프로필, 백업, 페어링 정보, 센서 기록을 모두 삭제합니다. 되돌릴 수 없습니다. 계속할까요?"
LangString S_CONFIRM_WIPE ${LANG_ENGLISH}     "This deletes every deck profile, backup, pairing and sensor record. It cannot be undone. Continue?"
LangString S_CONFIRM_WIPE ${LANG_JAPANESE}    "デッキのプロファイル、バックアップ、ペアリング情報、センサー履歴をすべて削除します。元に戻せません。続けますか？"
LangString S_CONFIRM_WIPE ${LANG_SIMPCHINESE} "将删除全部面板配置、备份、配对信息和传感器记录，无法恢复。要继续吗？"

LangString S_DESC_UN_CORE ${LANG_KOREAN}      "프로그램 파일, 자동 시작, 방화벽 규칙, 센서 도우미 작업을 제거합니다."
LangString S_DESC_UN_CORE ${LANG_ENGLISH}     "Removes the program files, autostart entry, firewall rules and the sensor helper task."
LangString S_DESC_UN_CORE ${LANG_JAPANESE}    "プログラムファイル、自動起動、ファイアウォール規則、センサーヘルパーのタスクを削除します。"
LangString S_DESC_UN_CORE ${LANG_SIMPCHINESE} "删除程序文件、自动启动项、防火墙规则和传感器助手任务。"

LangString S_DESC_UN_DATA ${LANG_KOREAN}      "기본적으로 사용자 데이터는 보존됩니다. 선택하면 모든 데이터를 삭제합니다."
LangString S_DESC_UN_DATA ${LANG_ENGLISH}     "User data is kept by default. Selecting this deletes all of it."
LangString S_DESC_UN_DATA ${LANG_JAPANESE}    "既定ではユーザーデータを保持します。選択するとすべて削除します。"
LangString S_DESC_UN_DATA ${LANG_SIMPCHINESE} "默认保留用户数据。勾选后将全部删除。"

; ── MUI page text ─────────────────────────────────────────────────────────────
!define MUI_WELCOMEPAGE_TITLE "$(S_WELCOME_TITLE)"
!define MUI_WELCOMEPAGE_TEXT "$(S_WELCOME_TEXT)"
!define MUI_FINISHPAGE_TITLE "$(S_FINISH_TITLE)"
!define MUI_FINISHPAGE_TEXT "$(S_FINISH_TEXT)"
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_TEXT "$(S_RUN_STUDIO)"
!define MUI_FINISHPAGE_RUN_FUNCTION LaunchStudio
!define MUI_FINISHPAGE_SHOWREADME "$INSTDIR\README.md"
!define MUI_FINISHPAGE_SHOWREADME_TEXT "$(S_OPEN_README)"
!define MUI_FINISHPAGE_SHOWREADME_NOTCHECKED
!define MUI_LANGDLL_ALLLANGUAGES

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_LICENSE "..\LICENSES\THIRD_PARTY_NOTICES.md"
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_COMPONENTS
!insertmacro MUI_UNPAGE_INSTFILES

; Korean is the source language; the English edition inserts English first, so it is the default
; choice of the language dialog while every other language stays selectable.
!ifdef EN_EDITION
  !insertmacro MUI_LANGUAGE "English"
  !insertmacro MUI_LANGUAGE "Korean"
!else
  !insertmacro MUI_LANGUAGE "Korean"
  !insertmacro MUI_LANGUAGE "English"
!endif
!insertmacro MUI_LANGUAGE "Japanese"
!insertmacro MUI_LANGUAGE "SimpChinese"

; ───────────────────────── helpers ─────────────────────────
!macro StopEngine
  DetailPrint "$(S_STOPPING)"
  nsExec::Exec 'taskkill /IM TrayControlDeck.Studio.exe'
  nsExec::Exec 'taskkill /IM TrayControlDeck.Engine.exe'
  Sleep 2500
  nsExec::Exec 'taskkill /F /IM TrayControlDeck.Studio.exe'
  nsExec::Exec 'taskkill /F /IM TrayControlDeck.Engine.exe'
  nsExec::Exec 'taskkill /F /IM TrayControlDeck.SensorHelper.exe'
  nsExec::Exec 'taskkill /F /IM PresentMon.exe'
!macroend

Function .onInit
  ; Ask for the language first; the choice is remembered for the uninstaller too.
  !insertmacro MUI_LANGDLL_DISPLAY
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "$(S_ONLY_X64)"
    Abort
  ${EndIf}
  SetRegView 64
FunctionEnd

Function LaunchStudio
  ; launch through Explorer so Studio/Engine start with the user's normal (non-elevated) token
  Exec '"$WINDIR\explorer.exe" "$INSTDIR\TrayControlDeck.Studio.exe"'
FunctionEnd

; ───────────────────────── sections ─────────────────────────
Section "$(S_SEC_CORE)" SecCore
  SectionIn RO
  SetShellVarContext current
  !insertmacro StopEngine
  ; update: back up the user's database before replacing binaries (data itself is never touched)
  ${If} ${FileExists} "$LOCALAPPDATA\TRAY\ControlDeck\db\deck.db"
    CreateDirectory "$LOCALAPPDATA\TRAY\ControlDeck\backups"
    ${GetTime} "" "L" $0 $1 $2 $3 $4 $5 $6
    CopyFiles /SILENT "$LOCALAPPDATA\TRAY\ControlDeck\db\deck.db" "$LOCALAPPDATA\TRAY\ControlDeck\backups\pre-update-$2$1$0-$4$5$6.db"
    DetailPrint "$(S_DB_BACKUP)"
  ${EndIf}
  SetOutPath "$INSTDIR"
  SetOverwrite on
  ClearErrors
  File /r /x "PresentMon.exe" /x "TrayControlDeck.SensorHelper.*" "${APPDIR}\*.*"
  ; The guide in the installed language, all four shipped so the folder is the same in every edition.
  File "..\docs\README_KO.md"
  File "..\docs\README_EN.md"
  File "..\docs\KNOWN_LIMITATIONS.md"
  File "..\LICENSES\THIRD_PARTY_NOTICES.md"
  ${If} ${Errors}
    MessageBox MB_ICONSTOP "$(S_COPY_FAILED)"
    Abort
  ${EndIf}
  StrCpy $0 "$INSTDIR\README_KO.md"
  ${If} $LANGUAGE == ${LANG_ENGLISH}
    StrCpy $0 "$INSTDIR\README_EN.md"
  ${EndIf}
  ; The finish page opens whichever guide matches the chosen language.
  ${If} $LANGUAGE == ${LANG_ENGLISH}
    CopyFiles /SILENT "$INSTDIR\README_EN.md" "$INSTDIR\README.md"
  ${Else}
    CopyFiles /SILENT "$INSTDIR\README_KO.md" "$INSTDIR\README.md"
  ${EndIf}
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  SetShellVarContext all
  CreateDirectory "$SMPROGRAMS\TRAY Control Deck"
  CreateShortCut "$SMPROGRAMS\TRAY Control Deck\TRAY Control Deck Studio.lnk" "$INSTDIR\TrayControlDeck.Studio.exe" "" "$INSTDIR\TrayControlDeck.Studio.exe" 0
  CreateShortCut "$SMPROGRAMS\TRAY Control Deck\$(S_ENGINE_LINK).lnk" "$INSTDIR\TrayControlDeck.Engine.exe" "--background" "$INSTDIR\TrayControlDeck.Engine.exe" 0
  CreateShortCut "$SMPROGRAMS\TRAY Control Deck\$(S_UNINSTALL_LINK).lnk" "$INSTDIR\Uninstall.exe"
  ; uninstall registration with the real installed size
  ; Remember the installer language so Studio opens in the same language on first run
  ; (the user can still change it in Settings › Language).
  SetShellVarContext current
  ${If} $LANGUAGE == ${LANG_ENGLISH}
    WriteRegStr HKCU "Software\TRAY\ControlDeck" "DefaultLang" "en"
  ${ElseIf} $LANGUAGE == ${LANG_JAPANESE}
    WriteRegStr HKCU "Software\TRAY\ControlDeck" "DefaultLang" "ja"
  ${ElseIf} $LANGUAGE == ${LANG_SIMPCHINESE}
    WriteRegStr HKCU "Software\TRAY\ControlDeck" "DefaultLang" "zh-CN"
  ${Else}
    WriteRegStr HKCU "Software\TRAY\ControlDeck" "DefaultLang" "ko"
  ${EndIf}
  SetShellVarContext all
  WriteRegStr HKLM "${UNINSTKEY}" "DisplayName" "${PRODUCT}"
  WriteRegStr HKLM "${UNINSTKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKLM "${UNINSTKEY}" "Publisher" "${PUBLISHER}"
  WriteRegStr HKLM "${UNINSTKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKLM "${UNINSTKEY}" "DisplayIcon" "$INSTDIR\TrayControlDeck.Studio.exe"
  WriteRegStr HKLM "${UNINSTKEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKLM "${UNINSTKEY}" "NoModify" 1
  WriteRegDWORD HKLM "${UNINSTKEY}" "NoRepair" 1
  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  WriteRegDWORD HKLM "${UNINSTKEY}" "EstimatedSize" $0
SectionEnd

Section "$(S_SEC_FW)" SecFirewall
  DetailPrint "$(S_SEC_FW)"
  nsExec::Exec 'netsh advfirewall firewall delete rule name="TRAY Control Deck"'
  nsExec::Exec 'netsh advfirewall firewall delete rule name="TRAY Control Deck (mDNS)"'
  nsExec::ExecToLog 'netsh advfirewall firewall add rule name="TRAY Control Deck" dir=in action=allow program="$INSTDIR\TrayControlDeck.Engine.exe" enable=yes profile=private protocol=TCP localport=${PORT} remoteip=localsubnet'
  Pop $0
  ${If} $0 != 0
    MessageBox MB_ICONEXCLAMATION "$(S_FW_FAILED)"
  ${EndIf}
  nsExec::ExecToLog 'netsh advfirewall firewall add rule name="TRAY Control Deck (mDNS)" dir=in action=allow program="$INSTDIR\TrayControlDeck.Engine.exe" enable=yes profile=private protocol=UDP localport=5353 remoteip=localsubnet'
SectionEnd

Section "$(S_SEC_AUTOSTART)" SecAutostart
  SetShellVarContext current
  WriteRegStr HKCU "${RUNKEY}" "TRAY Control Deck" '"$INSTDIR\TrayControlDeck.Engine.exe" --background'
SectionEnd

Section "$(S_SEC_PM)" SecPresentMon
  SetOutPath "$INSTDIR\tools"
  File "${APPDIR}\tools\PresentMon.exe"
SectionEnd

Section /o "$(S_SEC_HELPER)" SecHelper
  SetOutPath "$INSTDIR"
  File "${APPDIR}\TrayControlDeck.SensorHelper.*"
  DetailPrint "$(S_HELPER_NOTE)"
SectionEnd

Section /o "$(S_SEC_DESKTOP)" SecDesktop
  SetShellVarContext current
  CreateShortCut "$DESKTOP\TRAY Control Deck Studio.lnk" "$INSTDIR\TrayControlDeck.Studio.exe"
SectionEnd

!insertmacro MUI_FUNCTION_DESCRIPTION_BEGIN
  !insertmacro MUI_DESCRIPTION_TEXT ${SecCore} "$(S_DESC_CORE)"
  !insertmacro MUI_DESCRIPTION_TEXT ${SecFirewall} "$(S_DESC_FW)"
  !insertmacro MUI_DESCRIPTION_TEXT ${SecAutostart} "$(S_DESC_AUTOSTART)"
  !insertmacro MUI_DESCRIPTION_TEXT ${SecPresentMon} "$(S_DESC_PM)"
  !insertmacro MUI_DESCRIPTION_TEXT ${SecHelper} "$(S_DESC_HELPER)"
  !insertmacro MUI_DESCRIPTION_TEXT ${SecDesktop} "$(S_DESC_DESKTOP)"
!insertmacro MUI_FUNCTION_DESCRIPTION_END

; ───────────────────────── uninstall ─────────────────────────
Section "un.$(S_UN_SEC_CORE)" UnSecCore
  SectionIn RO
  SetRegView 64
  !insertmacro StopEngine
  nsExec::Exec 'schtasks /Delete /TN "TRAY Control Deck Sensor Helper" /F'
  nsExec::Exec 'netsh advfirewall firewall delete rule name="TRAY Control Deck"'
  nsExec::Exec 'netsh advfirewall firewall delete rule name="TRAY Control Deck (mDNS)"'
  SetShellVarContext current
  DeleteRegValue HKCU "${RUNKEY}" "TRAY Control Deck"
  Delete "$DESKTOP\TRAY Control Deck Studio.lnk"
  SetShellVarContext all
  RMDir /r "$SMPROGRAMS\TRAY Control Deck"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKLM "${UNINSTKEY}"
SectionEnd

Section /o "un.$(S_UN_SEC_DATA)" UnSecData
  SetShellVarContext current
  MessageBox MB_YESNO|MB_ICONEXCLAMATION "$(S_CONFIRM_WIPE)" IDNO +2
  RMDir /r "$LOCALAPPDATA\TRAY\ControlDeck"
SectionEnd

Section "un.$(S_UN_SEC_CACHE)" UnSecCache
  ; WebView2 browser cache of the HTML Studio (no user data; recreated on next start)
  SetShellVarContext current
  RMDir /r "$LOCALAPPDATA\TRAY Control Deck\Studio"
  RMDir "$LOCALAPPDATA\TRAY Control Deck"
SectionEnd

!insertmacro MUI_UNFUNCTION_DESCRIPTION_BEGIN
  !insertmacro MUI_DESCRIPTION_TEXT ${UnSecCore} "$(S_DESC_UN_CORE)"
  !insertmacro MUI_DESCRIPTION_TEXT ${UnSecData} "$(S_DESC_UN_DATA)"
!insertmacro MUI_UNFUNCTION_DESCRIPTION_END
