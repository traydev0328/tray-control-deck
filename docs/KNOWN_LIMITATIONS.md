# 알려진 제한 사항 · 미검증 항목 (v1.0.0)

이 문서는 기능을 숨기거나 과장하지 않기 위한 목록입니다. "구현됨"과 "실기기 검증됨"을 구분합니다.

## 1. 검증 환경의 한계 (가장 중요)
- 이 빌드는 **Linux 클라우드 컨테이너에서 개발·빌드**되었습니다. 실제 Windows 11 PC, 갤럭시 탭 S6 Lite, 공유기 환경에서 **실행해 보지 못했습니다.**
  - Windows 전용 코드(SendInput, Core Audio, GSMTC, PDH, NVML, LHM, DDC/CI, 전원, 트레이, WPF Studio, NSIS 설치)는 **컴파일만 검증**되었고 동작은 실기기에서 확인이 필요합니다.
  - Android 앱은 KVM이 없어 에뮬레이터를 실행할 수 없었습니다. **APK 빌드·서명·lint(오류 0)·JVM 단위 테스트·실제 .NET 엔진과의 상호운용 테스트**는 통과했지만, 화면 렌더링·터치·카메라 QR·영상 재생·NSD는 실기기 검증이 필요합니다.
  - Wine으로 Windows 바이너리를 시험하려 했으나 이 컨테이너에서 Wine 자체가 비정상 종료(wineboot segfault)되어 **BLOCKED** 입니다.
- 성능 수치(RTT 20ms, 60FPS, Engine CPU 2%/RAM 250MiB, 24시간 연속 사용)는 **측정되지 않았습니다.** 루프백(같은 컴퓨터) RTT ≈ 2.5ms는 LAN 성능이 아닙니다.

## 2. 조건부 기능 (하드웨어·OS·권한 의존)
| 기능 | 상태 | 이유 / 대안 |
|---|---|---|
| CPU 패키지 온도·전력·전압, 보드 팬/전압 | 조건부 | 관리자 권한 필요. Studio → 센서 → *센서 도우미* (UAC 1회). LibreHardwareMonitor 0.9.5+는 CPU 센서에 별도 PawnIO 드라이버가 필요할 수 있습니다 (자동 설치하지 않음). 없으면 '권한 필요'로 표시. |
| 게임 FPS/프레임타임 (PresentMon) | 조건부 | Windows ETW 접근을 위해 관리자 또는 *Performance Log Users* 그룹이 필요할 수 있습니다. 엔진은 일반 권한이므로 실패 시 '권한 필요'로 표시. 측정 대상은 전면 프로세스입니다. |
| NVIDIA GPU 상세 (NVML) | 조건부 | NVIDIA 드라이버 필요. GeForce에서는 일부 항목(팬, 스로틀 사유 등)이 미지원일 수 있으며 항목별로 '미지원' 표시. GPU Hot Spot은 NVML이 아니라 LHM 경유. |
| 외장 모니터 밝기 | 조건부 | DDC/CI 지원 모니터 + 모니터 OSD에서 DDC/CI 켜짐 필요. 노트북 패널은 WMI. 모니터 끄기는 '전체 모니터'만 지원(개별 모니터 전원 X). |
| SMART/디스크 건강 | 부분 | LHM 저장장치 센서로 제공되는 항목만. USB 브리지 뒤 HDD는 읽지 못할 수 있음. |
| Wi‑Fi 신호 세기 | 미구현 | 센서 카탈로그에 없음 (향후 WLAN API). |
| Wake-on-LAN | 조건부 | BIOS/NIC/빠른 시작/ErP 설정 의존. S3/S4/S5 별 실기기 검증 필요. Wi‑Fi WOL(WoWLAN)은 별도 지원 필요. 인터넷 너머 WOL은 범위 밖. |
| Wi‑Fi Direct | **미제공** | 명세상 "실제 호환이 입증될 때만 노출". 검증할 수 없어 노출하지 않으며 동일 LAN 연결만 지원합니다. (T094: BLOCKED) |
| 오디오 출력 장치 전환 | 대안 | 공식 API가 없어 Windows 소리 설정을 엽니다. |
| 미디어 세부 제어 (위치/속도) | 조건부 | Windows 미디어 컨트롤(GSMTC)을 지원하고 해당 기능을 공개한 앱만. 지원하지 않으면 '미지원' 응답. |
| YouTube/Spotify | 범위 제한 | 공식 웹/앱을 열고, 재생 제어는 GSMTC를 통해서만. 로그인·구독 제한 우회 없음. URL을 연 것을 '재생 시작'으로 간주하지 않음. |
| PC 영상 전체화면/속도/모니터 지정 | 조건부 | VLC 설치 시 VLC 인수로 지원. 기본 플레이어는 열기만 합니다. |
| 음악 시각화 | 조건부 | Studio 설정에서 동의해야 동작. DRM 보호 출력은 분석 불가할 수 있음. 무음이면 아무것도 그리지 않음. |
| 동시 영상 디코딩 (태블릿) | 제한 | 동시 2개. 초과 타일은 정지 화면. HEVC/AV1 등은 기기 디코더에 따라 재생 불가 → 오류 표시. |

## 3. 설계상 대체 (ADR 요약, 상세: CHANGELOG.md)
- **Room → 원자적 파일 캐시**: 태블릿 구성 캐시는 해시 검증 후 임시 파일 → rename으로 원자 전환합니다 (이전 revision 보존). 기능 동등, 빌드 복잡도 감소.
- **Android 다중 모듈 → 단일 모듈 + 패키지 분리** (protocol/net/data/ui).
- **Inno Setup → NSIS 3** (Linux에서 빌드 가능, 동등 기능).
- **Kotlin Gradle 툴체인**: AGP 8.13 / Kotlin 2.2.20 / Compose BOM 2025.10 (안정 조합 고정). AGP 9.x는 구조 변경 위험으로 보류.
- **자동화 규칙·매크로는 프로필 revision에 포함** (별도 테이블 대신) → 원자적 적용·내보내기 일관성.

## 4. Studio 편집기 제한
- 다중 선택은 삭제/복사용이며, 드래그 이동은 한 번에 한 타일.
- 이미지 크롭 편집기는 없음(채우기/맞추기/아이콘 모드). 영상 썸네일 자동 생성 없음(포스터 이미지 수동 지정).
- 세로 모드는 같은 격자를 세로 화면에 맞춰 표시합니다(별도 세로 레이아웃 편집 없음).
- 100페이지/2,000타일: 검증·직렬화·역직렬화는 자동 테스트로 확인(수백 ms), Studio/태블릿 UI 성능은 미측정.

## 5. 보안·배포
- **코드 서명 없음**: Windows 설치 파일은 서명되지 않았습니다 → SmartScreen 경고 가능. SHA256SUMS.txt로 확인하세요. (유료 인증서는 구매하지 않았습니다.)
- **APK는 개발자 릴리스 키로 서명** (디버그 키 아님). 키 파일과 비밀번호는 저장소에 포함되지 않으며, 동일 키를 보관해야 이후 업데이트가 가능합니다.
- 페어링 후 인증은 TLS 공개키 고정(pin) + 기기 토큰(서버는 HMAC 해시만 저장)입니다. 상호 TLS(클라이언트 인증서)는 사용하지 않습니다.
- 동시 연결은 최대 4세션(기기당 1세션)이며, 기본 지원은 PC 1대 + 태블릿 1대입니다.


## v1.1.0 (HTML UI) 관련
- **Android 플레이어 화면이 HTML(WebView)로 바뀌었습니다.** 영상 타일·배경 영상은 이제 기기의 Android System WebView `<video>`로 재생되므로, 지원 코덱은 WebView 버전에 따릅니다 (H.264/AAC MP4 권장). Media3/Coil 의존성은 제거되었습니다.
- **Windows Studio 화면이 HTML(WebView2)로 바뀌었습니다.** Windows 11과 대부분의 Windows 10에는 WebView2 런타임이 기본 포함되어 있습니다. 런타임이 없으면 Studio는 자동으로 기존(클래식 WPF) 화면으로 실행되며, `TrayControlDeck.Studio.exe --classic`으로 강제할 수도 있습니다.
- 두 HTML UI는 Linux 컨테이너의 Chromium(Playwright)에서 **미리보기용 모의 데이터**로 렌더링해 레이아웃과 JS 오류(0건)를 확인했습니다 (`evidence/ui-preview`, `evidence/studio-preview`). 실제 WebView/WebView2·실제 엔진 데이터로의 동작은 실기기에서 확인이 필요합니다.
- Studio의 페이지 끌어서 순서 바꾸기는 HTML5 드래그앤드롭을 사용합니다. 터치스크린 PC에서는 ▲▼ 버튼을 사용하세요.

## v1.4.0 다국어(i18n) — 구현 범위와 미검증 항목

지원 언어는 **ko, en, ja, zh-CN 4개**입니다. 각 언어 파일은 `i18n/{ko,en,ja,zh-CN}.json`이며
`scripts/i18n-check.py`가 키·보간 변수 일치와 미번역(한글 잔존)을 검사합니다.

### 검증됨 (이 컨테이너에서 실제 실행)
- 카탈로그 1,395키 × 4개 언어: 키/보간/복수형 일치, 미번역 0 — `i18n-check.py` PASS.
- Studio HTML UI 13개 화면 + 태블릿/폰 화면 4종을 헤드리스 Chromium으로 렌더: en/ja/zh-CN 모두
  **DOM 한글 0자, JS 오류 0**. 스크린샷 `evidence/i18n-preview/`.
- 소스에 화면용 한글 리터럴 0 (UI/앱 JS, C#·Kotlin·NSIS는 주석 제외 스캔).

### 미검증 (빌드 도구·서명키·실기기 없음 → 컴파일조차 못 함)
- `TRAY_Control_Deck_Setup(_EN).exe`, `_Tablet(_EN).apk`, `_Phone(_EN).apk` **6종 실빌드 미실행**.
  `build-all.sh`는 수정했지만 이 컨테이너에 .NET SDK/JDK/Android SDK/makensis가 없습니다.
- NSIS 언어 선택 다이얼로그(`MUI_LANGDLL_DISPLAY`)와 4개 언어 LangString: **소스만 작성, makensis 미실행**.
- C# `ErrorCodes.Message/Hint(lang)`, `hello.locale` 세션 언어, Android `DEFAULT_LANG`·`values-*`:
  **소스만 작성, 컴파일·단위 테스트 미실행** (.NET/Android 테스트 전부 미실행).
- 실기기에서 WebView2/Android WebView가 실제로 해당 언어 글꼴을 표시하는지, 레이아웃이 넘치지 않는지는
  스크린샷(Chromium) 기준 근사이며 실기기 미확인입니다.

### 부분 구현 (한국어 문구가 남아 있는 영역)
- **클래식 WPF 대체 화면**(`Views/*.cs`, `MainWindow.xaml.cs`): 리소스화하지 않았습니다. WebView2가 없는
  PC에서만 나타나며 한국어로 표시됩니다.
- **C# 엔진 사용자 문구 일부**: `ProfileValidator`(검증 오류 메시지), `Weather.Describe`, `ThemePackage` 오류,
  트레이 메뉴·풍선 알림, `SensorHelper` 메시지는 아직 한국어입니다. `ErrorCodes`만 4개 언어입니다.
  → 영어 UI에서 검증 오류 문구가 한국어로 보일 수 있습니다.
- **Android 네이티브 진단 문구**: `DeckClient`의 연결 진행/진단 상세 문자열과 `WebDeck` 진단 행 제목은 한국어.
  (연결 상태 라벨·페어링 오류·스캐너 안내는 4개 언어 적용)
- **문서**: `README_EN.md`, `RELEASE_NOTES_EN.md`만 영문 제공. 일본어·중국어 문서는 없습니다.
- 추가 언어(zh-TW, es, fr, de)는 100% 번역 보증이 어려워 넣지 않았습니다.

### 번역 품질 관련
- 영어는 문장형(sentence case) 소프트웨어 관례로 작성했고, 위험 안내(종료·재부팅·기기 해제·백업 복구)는
  의미를 약화하지 않았습니다.
- 일부 기술 용어는 용어집(`i18n/GLOSSARY.md`)을 따랐습니다. 검토가 필요한 애매한 표현은
  `RELEASE_NOTES_EN.md`가 아니라 최종 보고에 목록으로 정리했습니다.
- 테마 36종의 `i18n.en/ja/zh-CN` 설명·태그는 번역했지만, 사용자가 직접 만든 테마의 설명은 번역 대상이 아닙니다.


## v1.5.0 — 구현 범위와 미검증 항목

### 이번에 실제로 동작하는 것 (코드 경로)
- 앱 안 업데이트: 공개 매니페스트 파싱 → 대상 선택(플랫폼·패키지·판) → 승인 후 내려받기 → 스트리밍 SHA-256 검증 → 설치.
  PC가 같은 판의 Android APK를 캐시하고 `/v1/update/<file>`(Bearer 필요)로 제공하며, 기기는 수신 후 해시 확인 → 설치.
- OBS(obs-websocket v5) 상태/제어, Discord 로컬 RPC 음소거·헤드셋, SMTC 미디어 센서, 범용 프로토콜 액션 5종,
  테마 `fx.audio` 반응, 햅틱 패턴, Linux/macOS 호스트와 브라우저 Studio·웹 덱.

### 미검증 (이 컨테이너에 .NET/JDK/Android SDK/실기기가 없음)
- Windows/Linux/macOS/Android 빌드는 GitHub Actions가 수행한다. 이 문서를 쓰는 환경에서는 `dotnet build`조차 실행할 수 없어
  컴파일 결과는 해당 워크플로 실행 로그로만 확인된다.
- Linux·macOS 호스트와 `/studio`, `/deck`(PWA)은 실기기 브라우저에서 열어 보지 못했다. iOS Safari의 인증서 예외 처리와
  홈 화면 추가 동작도 미확인이다.
- OBS·Discord 연동은 실제 OBS/Discord가 설치된 PC에서의 왕복 시험이 필요하다. Discord RPC는 앱(클라이언트 ID) 승인 범위에 따라
  `GET_VOICE_SETTINGS`가 거부될 수 있으며, 그때는 오류를 그대로 표시하고 기존 핫키 액션을 쓰게 된다.

### 다국어 범위 (정직한 수치)
- 웹 UI(Studio·조작대·패치노트·업데이트 창): 4개 언어 100% — `i18n-check.py`가 강제한다.
- Android 네이티브 문구: 100% — `Ui.kt`가 같은 카탈로그에서 생성된다.
- 엔진 문구: 트레이·검증·날씨·테마팩·업데이트·연동·프로토콜 액션은 카탈로그(`Loc`)로 번역됨. 나머지 엔진 클래스
  (`ActionDispatcher`의 기존 메시지, 센서 표시 이름, PDH/GPU 센서 노트 등)는 아직 한국어 리터럴이다.
- **클래식 WPF 대체 화면**(`Views/*.cs`, `MainWindow.xaml.cs`)은 아직 한국어다(704개 리터럴). WebView2가 없는 PC에서만 나타난다.
- 정확한 커버리지는 `python3 scripts/i18n-source-coverage.py [--verbose]`로 확인한다. 미번역 문구는 한국어로 폴백한다.

### 배포 관련
- Windows 설치 파일은 서명되지 않았다(SmartScreen 경고). APK는 시크릿이 없으면 **디버그 키 테스트 서명**이며 워크플로 요약에 표시된다.
- `.ipa`는 만들지 않는다(Apple Developer 인증서 필요). iOS는 PWA로 지원한다.
- Linux는 `brightnessctl`·`playerctl`·`wpctl`/`pactl`이 있을 때만 해당 기능이 동작하고, 없으면 CAPABILITY_UNSUPPORTED로 보고한다.
  입력 주입(SendInput)·DDC/CI·NVML·PresentMon·WASAPI 분석은 Windows 전용이다.


## v1.6.0 경계 (정직하게)

- **실기기 검증 없음**: 이 저장소의 v1.6.0 변경은 ① Roslyn 컴파일 ② 단위 테스트 150건 ③ 헤드리스 Chromium 14화면까지
  확인했고, **Galaxy S23 Ultra·태블릿에 설치해 확인하지는 않았습니다.** APK/Setup은 CI에서만 빌드됩니다
  (이 작업 환경에는 JDK·Android SDK·NSIS가 없음).
- **OTA 번들은 서명되지 않습니다**: SHA-256과 HTTPS에 의존합니다. 서버(`pages.dev`)나 매니페스트가 침해되면
  다른 화면을 받을 수 있으므로, `minNativeVersion`과 번들 버전을 함께 검사하고 실패 시 자동 롤백하는 것까지가
  방어선입니다. 코드 서명된 번들(예: Ed25519)은 다음 단계 후보입니다.
- **잠금은 기기 로컬 게이트입니다**: PIN/지문 검사는 기기 앱에서 하고, 엔진은 `confirmed=true`만 확인합니다.
  루팅된 기기나 변조된 클라이언트를 막는 경계가 아닙니다. PIN은 PBKDF2-SHA256(120k) 해시로만 저장됩니다.
- **프리셋은 신뢰하지 않고 살균합니다**: `script.run`·로컬 경로·자산 참조를 제거하고 고위험 동작에 확인을 강제하지만,
  프리셋 작성자가 넣은 "위험하지만 허용된" 동작(예: 종료)까지 걸러내지는 않습니다. 가져온 뒤 한 번 훑어보세요.
- **60fps 자동 판정은 휴리스틱입니다**: 실제 프레임 시간을 측정해 저부하로 내리지만, 기기·테마에 따라 다를 수 있습니다.
  설정에서 '최고 화질'/'저부하 60fps'로 직접 고정할 수 있습니다.
- **마이크 반응형 테마**는 Android `RECORD_AUDIO` 권한이 필요하고, 권한이 없으면 조용히 꺼집니다.


## v1.7.0 경계 (정직하게)

- **네이티브 설치 파일 없음**: 이 릴리스는 OTA 웹 번들만 싣습니다. APK/Setup은 v1.6.1(versionCode 8) 그대로이고,
  소스만 1.7.0(versionCode 9)으로 올려 두었습니다. 다음 CI 빌드가 1.7.0 설치 파일을 만듭니다.
- **자동 프로필의 자동 감지**: `activeWindow` 브리지가 없으면(v1.6.x 네이티브) 규칙·테스트 입력·수동 전환만 됩니다.
  UI는 이 상태를 "활성 창 API 없음"으로 명시합니다 — 조용히 아무 일도 하지 않습니다.
- **매크로 실행**: 저장·타임라인·JSON·미리보기는 웹 번들 안에서 완전히 동작하지만, 실제 키 입력은 PC 엔진이 합니다.
  관리자 권한 창(UIPI)에는 입력이 막히고, PC 연결이 없으면 실행 버튼은 실패를 표시합니다.
  실기기·실PC에서의 매크로 재생은 **미검증**입니다.
- **QR 덱 공유**: 한 페이지(약 1.3KB, QR 약 26버전)는 실제 스캔 가능함을 OpenCV로 확인했습니다. 덱 전체는 한 장에 담기 어려워
  JSON 파일을 쓰는 편이 좋습니다. 실카메라 스캔은 미검증입니다.
- **마이크 비주얼라이저**: WebView `getUserMedia`가 막힌 기기에서는 네이티브 `MicFx`(레벨/피크/비트)로, 그것도 없으면 내장 비트로
  내려갑니다. 어느 경로인지 화면에 표시합니다.
- **실기기 미검증**: 이 환경에는 JDK·Android SDK·NSIS가 없어 APK/Setup 빌드와 S23 Ultra 설치·조작 확인은 하지 못했습니다.
  검증은 ① 4개 언어 i18n 게이트 ② 헤드리스 Chromium 데스크톱 16·모바일 6 화면(JS 오류 0, 12기능 상호작용 assert)까지입니다.

## v2.0.0 라이브 PC 기능의 범위

| 기능 | 구현 | 실기기 검증 |
|---|---|---|
| 전경 앱 자동 전환 | 엔진이 400ms 주기로 `GetForegroundWindow`+`GetWindowTextW`를 읽어 `foreground.state` 푸시 | Windows PC에서 미검증 (코드 컴파일만) |
| 클립보드·이미지 | Win32 `CF_UNICODETEXT`/`CF_DIB` ↔ PNG, 다른 앱이 클립보드를 잡으면 최대 6회 재시도 후 실패 보고 | 미검증 |
| 앱별 믹서 | Core Audio 세션 열거 + 앱별 볼륨/음소거. `System Sounds`(pid 0)는 Windows 정책상 이름만 표시 | 미검증 |
| PC 화면 미니뷰 | GDI `CopyFromScreen` → 축소 → JPEG. 15fps 상한, 잠금 화면에서는 프레임 없음 | 미검증 |
| 트랙패드·키보드 | `SendInput`. 잠금·UIPI(관리자 창)에서는 실패를 그대로 표시 | 미검증 |
| 굿나잇 | 음소거+볼륨 0 → 모니터 끄기 → 잠금 → (선택) 종료 예약. 단계별 성공/실패를 PARTIAL로 보고 | 미검증 |
| Wake-on-LAN | 안드로이드가 같은 LAN에 매직 패킷 3회 전송(포트 9/7, 브로드캐스트). 부팅 확인은 인증 재연결로만 판정 | BIOS/NIC 설정 의존 |
| 게이밍 계기판 | 기존 센서(PresentMon FPS/프레임타임, NVML/PDH/LHM) 사용. FPS는 관리자·ETW 권한이 없으면 '데이터 없음' | 미검증 |
| 플러그인 SDK | `plugins/*/plugin.json` → 빌드 시 `plugins.js`. 플러그인은 화이트리스트 동작만 실행하며 셸·파일·네트워크 직접 접근 없음 | 번들 렌더 검증만 |

- **네이티브 빌드는 이 환경에서 수행하지 않았습니다.** APK/EXE는 GitHub Actions(`release-build.yml`)에서만 만들어집니다.
  `versionCode`는 1.7.0의 9보다 높은 **11**이어야 1.7.0 위에 설치됩니다.
- 화면 미니뷰·클립보드는 편의 기능이며 **암호화된 화면(일부 DRM 영상)은 검게 나올 수 있습니다.** 잠금 화면은 전송하지 않습니다.
- 앱별 믹서는 Windows가 노출하는 세션만 보여 줍니다(재생 중이 아닌 앱은 목록에 없음).
