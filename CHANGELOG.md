# CHANGELOG

## 2.0.0 — 2026-11-29
**PC를 손안으로 가져오는 릴리스** — 9가지 라이브 기능 + 접속 전 OTA 확인. 웹 번들은 `tray-deck-web-bundle-2.0.0.zip`
(82개 파일, `minNativeVersion 2.0.0`), 네이티브는 `versionCode 11` / `versionName 2.0.0`으로 올렸습니다.

- **전경 앱 자동 전환**: 엔진 `ForegroundLiveTick`이 400ms 주기로 `GetForegroundWindow`+`GetWindowTextW`를 읽어
  `foreground.state{process,title,pid}`를 푸시. 덱은 규칙(키워드→페이지)으로 슬라이드 전환하고 상단에 앱 칩을 띄웁니다.
  v1.7의 `activeWindow` 폴링은 푸시가 없을 때만 백필로 남습니다.
- **클립보드·이미지 양방향**: `WinClipboard`(CF_UNICODETEXT·CF_DIB↔PNG, 6회 재시도) + `live.request`의
  `clipboard.get/set/setImage/watch`. 덱은 텍스트/이미지 탭, 보내기·가져오기, 4MB 이미지 제한, 받은 텍스트를 기기
  클립보드에도 복사합니다.
- **앱별 실시간 믹서**: `mixer.list/set/watch`(1.5초 푸시). 슬라이더는 0.5초 감속 애니메이션으로 값이 따라가고,
  응답은 Windows에서 다시 읽은 실제 값입니다. 마스터 음소거 포함.
- **트랙패드·무선 키보드**: 전체 화면 멀티터치 트랙패드(이동·탭·두 손가락 탭=우클릭·두 손가락 스크롤·길게 눌러
  드래그) + 궤적/리플 + 보조키·방향키·미디어키·텍스트 입력. `pointer`/`key.text`/`key.hotkey`, 초당 400 이벤트 상한,
  잠금·UIPI에서는 실패를 그대로 표시.
- **PC 화면 미니뷰**: `screen.subscribe`(1~15fps·품질 20~90·최대 폭) → GDI 캡처를 JPEG로 푸시. 잠금 화면은
  `locked:true`만 보내고 픽셀을 보내지 않습니다.
- **원탭 굿나잇**: `system.goodnight`(음소거+볼륨0 → 모니터 끄기 → 잠금 → 선택적 종료 예약). 단계별 결과를
  `SUCCESS/PARTIAL/FAILED`로 보고하고 예약 시 '종료 취소' 버튼을 제공. `system.goodmorning`도 카탈로그에 추가.
- **Wake-on-LAN**: MAC/브로드캐스트를 기기에 저장(수동 입력)하고 PC 설정에도 저장(`wol.set`). 매직 패킷 3회 전송 뒤
  인증 재연결로만 부팅을 확인하며, 웨이브 펄스 애니메이션으로 진행을 보여 줍니다.
- **PC 게이밍 계기판**: 6개 게이지(CPU/GPU/GPU 온도/RAM/FPS/프레임타임) + 스윕 애니메이션, 프레임타임 그래프,
  네트워크·VRAM·1% Low·GPU 전력·업타임·CPU 온도·디스크·상위 프로세스.
- **플러그인 SDK**: `plugins/<id>/plugin.json`(스키마 `protocol/plugin.schema.json`) → `scripts/plugins-build.py`가
  `plugins.js` 생성 → 덱의 플러그인 시트. 플러그인은 화이트리스트 엔진 동작·페이지 이동·클립보드·대기만 실행할 수 있고,
  `docs/PLUGIN_SDK.md`와 샘플 `plugins/sample-focus`를 포함합니다.
- **접속 전 OTA 확인·웹사이트 링크**: 페어링 화면에서 앱/화면 버전, `bundleCheck`, 적용(진행률), 웹사이트·릴리스 노트 링크.
- **애니메이션**: 타일 스프링/팝, 시트·모달 진입·퇴장, 트랙패드 궤적, 믹서 감속 바, 게이지 스윕, 굿나잇·WOL 펄스,
  페이지 슬라이드. 전부 `transform`/`opacity`만 사용하며 `prefers-reduced-motion`·저모션 설정에서 꺼집니다.
- **i18n**: `deck.v18.*` 145키 + `patchnotes.v2_0_0.*` 18키를 4개 언어에 추가(총 2,391키). Kotlin 문구 5개도 번역.
- **검증**: Roslyn(csc)으로 Core·Platform.Windows·테스트 프로젝트 컴파일, 새 `DeckV18Tests` 23케이스 실행 통과,
  `scripts/v18-render-check.py` 데스크톱 18 + 모바일 6 화면 JS 오류 0, 번들 `--check` 일치.
- **버전**: Android `versionCode 11` / `2.0.0`, csproj 6종·`setup.nsi` 2.0.0, `ProtocolInfo.AppVersion` 2.0.0.

## 1.7.0 — 2026-11-29
**OTA 웹 번들 릴리스**(APK·설치 프로그램 변경 없음 · `minNativeVersion 1.6.0`) — v1.6.0 / v1.6.1 앱이 그대로 받습니다.
Adaptive FX(고화질·균형·렉 제로 + 실시간 FPS 배지) · 실행 앱별 자동 프로필 전환 · **타자를 기록하는 매크로 녹화기**(키캡 타임라인·
ms 지연·미리보기·JSON) · 오디오 비주얼라이저 덱 · 웹 원격 덱 · 멀티 콤보 · 버튼 타이머 · 합성 키 사운드 · OLED 트루 블랙 ·
QR 덱 공유 · 클릭 통계·히트맵 · PPT 프레젠테이션 리모트.

- **FX**: `fxMode()`(high/balanced/zero) — `균형`·`렉 제로`는 `backdrop-filter`를 끄고, `렉 제로`는 오로라·입자·컨페티·idle 효과를
  정지. 오버레이가 열리면 배경 캔버스를 멈춤(`html.ovopen`). 진단 시트에 rAF 기반 FPS/프레임 시간 배지.
- **자동 프로필**: 규칙(키워드→페이지)·주기(3/6/15초)·상단 감지 칩. `activeWindow` 브리지가 없으면 그 사실을 표시하고
  테스트 입력으로 같은 경로를 검증. PIN 중에는 전환하지 않음.
- **매크로 녹화기**: `input` 이벤트 diff로 타자(IME 포함) 기록, `keydown`으로 조합키·특수키 기록, 단계별 실제 ms 지연,
  타임라인(키캡·ms 알약·순서·삭제·텍스트 수정), 미리보기 재생, `profileEdit`로 `MacroDef` + `macro.run` 동작 + 실행 버튼 생성.
  JSON 내보내기/가져오기(`backupSave`/`backupOpen`).
- **오디오 덱**: PC 스펙트럼 · 마이크(`getUserMedia` → 실패 시 네이티브 `fxMic` → 내장 비트) · 내장 신스 비트. 버튼별 3밴드 미터.
- **원격 덱**: `?mode=remote`, 연결 정보 카드, 페이지별 큰 버튼 그리드, 즉시 `invoke`.
- **콤보·타이머·키 사운드·OLED·통계·QR·PPT**: 위 릴리스 노트 참고. QR은 `vendor/qrcode.js`(MIT, qrcode-generator 1.4.4)로
  로컬 생성, `CompressionStream('deflate-raw')` + base64url(`z1.`) 페이로드.
- **i18n**: `deck.v17.*` 198키 + `patchnotes.v1_7_0.*` 18키를 4개 언어에 추가(총 2,246키). `patchnotes`는 1.7 카드 세트 선택.
- **버전**: Android `versionCode 9` / `versionName 1.7.0`, csproj 6종·`installer/setup.nsi` 1.7.0, 번들 스크립트 기본값 1.7.0
  (이번 릴리스에는 네이티브 설치 파일을 싣지 않습니다 — v1.6.1 그대로).
- **검증**: `scripts/v17-render-check.py` — 데스크톱 16 + 모바일 6 화면, JS 오류 0.


## 1.6.0 — 2026-11-28
APK 없이 화면·테마·언어·프리셋을 갱신하는 **OTA 풀 소스 번들**(자동 롤백 포함) · 기기 안 버튼 편집 · 멀티 제스처 ·
슬라이더/다이얼 · PC 계기판 · PIN·지문 잠금 · 덱 백업/복원 · 프리셋 스토어 · 60fps 최적화 · 소리 반응형 테마·햅틱.

- **OTA 번들**: `BundleManager`(양쪽) — 매니페스트 파싱 · 버전 비교 · SHA-256 스트리밍 검증 · 안전 경로 검사 ·
  `bundles/{version}` 스테이징 추출 · 포인터 원자 스왑 · health 2회 미보고 시 자동 롤백 · 3개만 남기는 정리.
  `bundle.status|check|apply|rollback|healthy` IPC, Android `BundleManager.kt` + `bundleCheck/Apply/State/Healthy`.
  서버 `GET /api/version`의 `bundle`(또는 `bundles[]`, 플랫폼 선택) 블록. `minNativeVersion`이 더 높으면 앱 설치 안내만.
- **번들 패키징**: `scripts/build-web-bundle.py` — `deck/`(생성된 `fx/` 포함) · `studio/` · `themes/` · `i18n/` ·
  `presets/` · `catalog/actions.json`(Catalogs.cs에서 유도) · `catalog/tiles.json` → 결정적 ZIP + `bundle.json`.
  `--check`로 저장소와 일치 검증, `--stage-ui`로 렌더 검증용 트리 생성.
- **데크(플레이어) UI**: 설정에 업데이트 센터·편집 시작·프리셋 보기·덱 백업/복원·60fps·마이크 반응 행,
  OTA 모달(단계 애니메이션·진행률·해시 검증·패치노트 카드), 인앱 에디터(`enterEdit/editTile/addTile/addDashboardTile`),
  슬라이더·다이얼(관성·틱), 계기판 타일(스파크라인·게이지·카운트업), 프리셋 카드, PIN 패드, 스와이프 트레일.
  모든 신규 애니메이션은 `transform`/`opacity`/`clip-path`만 사용하고, 저부하 모드는 blur·파티클만 제거.
- **제스처**: `GestureKeys`(C#) / `gestures()`(JS) — tap·longPress·doubleTap·swipe 4방향, 28px·700ms, 방향별 바인딩·폴백.
- **잠금**: `PinLock`(PBKDF2-SHA256 `pbkdf2-sha256$iter$salt$hash`) + `PinThrottle`(5회/60초) + Android `BiometricGate`.
  엔진은 잠긴 타일 invoke에 `confirmed=true` 요구. 잠긴 타일에는 자물쇠 배지 표시.
- **백업**: `DeckBackup` — JSON / `.traydeck`(ZIP+체크섬) 쓰기·읽기·검사·복원 준비(새 프로필 ID, 없는 자산 제거).
- **프리셋**: `PresetStore` + `presets/catalog.json`(+ game-night·stream-deck·code-mode) — `script.run` 제거,
  고위험 확인 강제, ID 재발급, 유효성 보고. `preset.import` IPC / `presetImport` 브리지. APK assets에도 사본.
- **계기판**: `Dashboard`/`DashboardRow` — null≠0, 별칭 해석(`cpu`→`cpu.usage.total` …), 60초 시계열 그대로 전달.
- **Studio**: 업데이트 화면에 OTA 번들 카드(상태·확인·적용·롤백·패치노트), 타일 편집에 스와이프 4방향·햅틱·잠금 필드.
  `core.js`의 색상 입력이 번역 함수 `t`를 가려 색상이 있는 타일에서 예외를 던지던 v1.5.0 결함 수정.
- **패치노트 오버레이**: `shared/ui/patch-notes.js`가 버전에 따라 카드 세트를 고르도록 일반화(`patchnotes.v1_6_0.*`).
- **버전**: `1.6.0` (Android `versionCode 7` — v1.5.0이 이미 6을 사용해 업그레이드 설치를 위해 7로 올림).
- **CI**: `release-build.yml`에 `webbundle`(번들 ZIP 생성·`--check`·아티팩트·체크섬 포함)과
  `ui-check`(헤드리스 Chromium 전 화면·상호작용) 잡 추가.
- **검증**: i18n PASS(4개 언어), Core·테스트 Roslyn 컴파일 0 errors, 단위 테스트 150/150,
  헤드리스 UI 15화면 JS 에러 0, 번들 78파일 SHA-256 `81d89719…53968`.
  APK/Setup 실빌드는 이 환경에서 미실행(JDK·SDK·NSIS 없음) — CI에서 빌드.
- **같이 고친 v1.5.0 결함**: `ObsBridge`의 `ReceiveAsync` 인자 순서, `IDeckEngine.ServedUpdateFile` 누락,
  `EngineIpc`의 로컬 함수 오버로드(컴파일 불가)와 빠진 using 2개, `ActionTypeInfo`의 `NameEn/CategoryEn` 누락,
  `ThemeHub.Normalize`가 허브 페이로드 노드를 다시 부모에 붙이던 문제, `L10n.SetLanguage`가 4개 언어 카탈로그(`Loc`)를
  함께 바꾸지 않던 문제.

## 1.5.0 — 2026-11-28
앱 안 원클릭 업데이트(교차 기기 APK 전달 포함) · 업데이트 후 애니메이션 패치노트 · OBS/Discord/SMTC 실시간 연동 ·
범용 프로토콜 액션(`net.http`·`net.ws`·`net.osc`·`net.udp`·`smarthome.ha`) · 소리 반응형 테마 · 햅틱 · Linux/macOS 호스트와
아이폰/아이패드용 설치형 웹 덱 · GitHub Actions 4플랫폼 릴리스 파이프라인.

- **업데이트**: `GET /api/version` 감지(자동) → 사용자 승인 후 내려받기 → 스트리밍 SHA-256 검증 → 설치. PC는 같은 판의
  Android APK도 함께 캐시하고, 연결된 기기에 `/v1/update/<file>`로 제공한다(토큰 필요, 해시 검증 후 설치). `update.check|cache|download|install|openPage` IPC.
- **패치노트**: `shared/ui/patch-notes.{js,css}` 한 구현을 Studio와 조작대가 함께 사용. 버전이 바뀐 첫 실행에서 1회 표시.
- **연동**: `ObsBridge`(obs-websocket v5 상시 연결, GetStreamStatus/GetRecordStatus/GetCurrentProgramScene/GetInputMute),
  `DiscordBridge`(로컬 IPC `discord-ipc-N`, GET/SET_VOICE_SETTINGS), `LiveStatusProvider`(obs.*/discord.*/media.* 센서).
- **프로토콜 액션**: `NetworkActions` — URL/포트/크기/시간 제한과 실패 사유를 그대로 보고. Home Assistant 토큰은 `ha.token` 설정에만 저장.
- **테마 사운드**: 테마 `fx.audio`(on/strength/mode) + 런타임 `setAudio` + `fx.audio` 메시지(스로틀 16~500 ms, 끄기).
- **햅틱**: `Haptics.kt` — VibrationEffect 패턴 6종, 세기 설정, 미지원 기기 폴백.
- **크로스 플랫폼**: `TrayDeck.Platform.Unix`(Linux/macOS, 설치된 도구만 사용) · `TrayDeck.Host`(자체 포함 콘솔 호스트,
  브라우저 Studio `/studio/`, 웹 덱 `/deck/`, `/api/i18n/{lang}`) · `StudioBridge`(HTTP+SSE 전송, WebView2 없이 같은 ops).
- **CI**: `.github/workflows/release-build.yml` — i18n 게이트 → windows(테스트·publish·NSIS 2종) / linux(호스트 tar.gz) /
  macos(호스트 tar.gz) / android(테스트·lint·APK 4종, 서명키 없으면 디버그 폴백 명시) → 체크섬·릴리스.

### ADR (v1.5.0)
- **ADR-012 업데이트는 사용자 승인 후에만**: 감지는 자동, 다운로드는 버튼 뒤. 설치 파일은 해시 검증을 통과해야만 실행/전달된다.
- **ADR-013 UDP/OSC는 `UdpClient`로 직접 인코딩**: 외부 라이브러리 없이 OSC 1.0 최소 인코더(int32/float32/string)만 구현.
- **ADR-014 Discord는 로컬 RPC**: 키 입력 위조 대신 Discord가 보고하는 실제 음소거 상태를 읽고 바꾼다. 클라이언트 ID가 없으면 기존 핫키 액션 유지.
- **ADR-015 크로스 플랫폼은 같은 코어 + 다른 호스트**: `TrayDeck.Core`에 OS 분기를 넣지 않고 `IPlatform` 구현만 추가한다. Windows 전용 API는 `Platform.Windows`에 남는다.
- **ADR-016 브라우저 Studio는 HTTP+SSE 전송**: `WebStudio`(WebView2)와 `StudioBridge`(HTTP)가 같은 IPC 메서드 표를 쓰므로 op 구현이 하나다.
- **ADR-017 iOS는 PWA**: `.ipa`는 Apple 인증서가 필요해 만들지 않는다. `/deck`을 홈 화면에 추가하면 같은 프로토콜로 전체 화면 동작한다.

## 1.0.0 — 2026-11-27
최초 구현: Windows Engine(트레이)·Studio(WPF)·센서 도우미, Android Player APK, 공통 프로토콜 v1, NSIS 설치 프로그램.
수정한 결함 목록은 `evidence/TEST_REPORT.md` 참조.

## ADR (Architecture Decision Records)
- **ADR-001 크로스 플랫폼 Core**: 엔진 로직을 net10.0 Core로 분리하고 Windows 기능은 `IPlatform`으로 격리. 이유: Windows가 없는 환경에서도 실제 TLS/WSS·DB·동기화를 E2E 테스트하기 위해. Windows 기능은 Platform.Windows에만 존재.
- **ADR-002 NSIS 3 (Inno Setup 대신)**: Linux에서 재현 가능한 빌드. 기능(구성요소·방화벽·자동 시작·제거 정리·업데이트 백업) 동등.
- **ADR-003 Android 단일 모듈**: 명세 예시의 다중 모듈(core-protocol 등)을 패키지로 분리. 빌드 복잡도 감소, 경계는 패키지로 유지.
- **ADR-004 Room 대신 원자적 파일 캐시**: 태블릿은 PC 원본의 읽기 전용 캐시만 보유. 스냅샷 해시 검증 → 임시 파일 → rename 원자 전환, 이전 revision 보존. 필요한 트랜잭션 의미(전부 아니면 전무)를 충족.
- **ADR-005 규칙·매크로·경고를 프로필 문서에 포함**: 명세 표의 별도 테이블 대신 revision 스냅샷에 포함 → 적용·롤백·내보내기 일관성. 원장·실행 단계·감사·센서 기록·기기·자산은 별도 테이블.
- **ADR-006 NAudio 2.2.1 고정**: 최신 NAudio 3.x/22.x 계열은 API 확인이 불가하여 검증된 2.2.1 API 사용.
- **ADR-007 Android 툴체인 고정**: AGP 8.13.0, Kotlin 2.2.20, Compose BOM 2025.10.00, compile/target SDK 36, minSdk 29. AGP 9 계열(내장 Kotlin 등 구조 변화)은 위험으로 보류.
- **ADR-008 페어링 2경로**: QR(nonce 256bit) + 카메라 없는 수동 경로(단기 코드 50bit + SPKI 지문 26자 확인). IP만으로 인증하는 경로는 없음.
- **ADR-009 관리자 센서는 별도 프로세스**: 엔진 전체 관리자 실행 대신 읽기 전용 SensorHelper를 로그온 작업(최고 권한)으로 등록, 사용자 SID 전용 파이프.
- **ADR-010 Wi‑Fi Direct 미노출**: 실기기 호환 검증 불가 → 명세에 따라 노출하지 않음.
- **ADR-011 SQLite 보안 업데이트**: Microsoft.Data.Sqlite 10.0.0 → 10.0.15 (SQLitePCLRaw 3.0.5, GHSA-2m69-gcr7-jv3q 해소).
