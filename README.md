# TRAY CONTROL DECK

Windows 11 PC ↔ Android 태블릿 스트림덱 + 실시간 PC 모니터링. 외부 서버·회원가입 없이 같은 LAN에서 TLS로 직접 연결합니다.

**v2.0.0** — PC를 손안으로: 실행 앱 자동 전환 · 클립보드/이미지 양방향 · 앱별 실시간 볼륨 믹서 · 트랙패드·무선 키보드 ·
PC 화면 미니뷰 · 원탭 굿나잇 · Wake-on-LAN · 게이밍 계기판 · 플러그인 SDK, 그리고 페어링 전 OTA 확인/웹사이트 링크.
v1.7.0의 12가지 덱 기능(Adaptive FX · 자동 프로필 · 타자 기록 매크로 · 오디오 덱 · 원격 덱 · PPT 리모트 등)과
기기 안 편집 · 멀티 제스처 · PIN·지문 잠금 · 백업/복원 · 프리셋 스토어 · 60fps 최적화 · 소리 반응형 테마도 그대로입니다.
자세한 내용은 [릴리스 노트](RELEASE_NOTES.md), 검증 범위는 [KNOWN_LIMITATIONS](docs/KNOWN_LIMITATIONS.md).

| 산출물 | 경로 | 상태 |
|---|---|---|
| Windows 설치 프로그램 | `dist/TRAY_Control_Deck_Setup.exe` | v1.6.0 빌드는 CI(`release-build.yml`)에서 생성 |
| Android APK | `dist/TRAY_Control_Deck_{Tablet,Tablet_EN,Phone,Phone_EN}.apk` | v1.6.0 빌드는 CI에서 생성 |
| OTA 웹 번들 | `dist/tray-deck-web-bundle-2.0.0.zip` | 82개 파일 · `417218caf12534e23c874e3e63eab7fb25a387fd9c1abf53e29e8d666e0c73b0` · `minNativeVersion 2.0.0` |

이 작업 환경에는 JDK·Android SDK·NSIS가 없어 APK/Setup을 실제로 빌드하지 않았습니다(정직하게 구분).
v2.0.0 소스의 Android `versionCode`는 **10**(1.7.0의 9보다 높음)이며, 네이티브 설치 파일은 CI에서만 만들어집니다. v1.5.0의 이전 빌드 파일과
해시는 [릴리스 노트](docs/RELEASE_NOTES_KO.md)와 GitHub Release에 남아 있습니다.

- Windows EXE: **코드 서명 없음** (SmartScreen 경고 가능). APK: 개발자 릴리스 키(RSA-4096) v2 서명, 인증서 SHA-256 `2bc15ad6…ce7abd`.
- **실기기(Windows PC·태블릿) 검증은 아직 수행되지 않았습니다.** → [`evidence/TEST_REPORT.md`](evidence/TEST_REPORT.md), [`docs/KNOWN_LIMITATIONS.md`](docs/KNOWN_LIMITATIONS.md)

## 문서
- 사용 설명서: [`docs/README_KO.md`](docs/README_KO.md) (설치 → QR 페어링 → 페이지 만들기 → 영상 → 자동 시작/WOL → 문제 해결)
- 구조: [`docs/architecture.md`](docs/architecture.md) · 프로토콜: [`docs/protocol.md`](docs/protocol.md) · 위협 모델: [`docs/threat-model.md`](docs/threat-model.md)
- 결정 기록(ADR)·변경: [`CHANGELOG.md`](CHANGELOG.md) · 릴리스 노트: [`RELEASE_NOTES.md`](RELEASE_NOTES.md) · 호환성: [`DEVICE_COMPATIBILITY.md`](DEVICE_COMPATIBILITY.md)
- 라이선스: [`LICENSES/THIRD_PARTY_NOTICES.md`](LICENSES/THIRD_PARTY_NOTICES.md)

## 저장소 구조
```
windows/   TrayControlDeck.sln — Core(크로스플랫폼 엔진) · Platform.Windows · Engine(트레이) · Studio(WPF) · SensorHelper · DevHost(테스트 전용) · tests
android/   Gradle Wrapper 8.14.3, app (Kotlin/Compose, com.tray.controldeck)
protocol/  JSON Schema + 공용 fixture (.NET·Kotlin 양쪽 테스트가 파싱)
installer/ setup.nsi (NSIS 3)
scripts/   build-all.sh (실제 사용한 빌드), interop-test.sh, *.ps1 (Windows용 빌드 계약)
evidence/  TEST_REPORT.md, capability-report.json, device-matrix.md, logs/
third_party/presentmon/  PresentMon 2.4.1 (MIT) + 출처
```

## 빌드
```bash
scripts/build-all.sh          # 테스트 → win-x64 publish → NSIS → Android test/lint/assembleRelease → 상호운용 → SHA256SUMS
```
APK 릴리스 서명에는 `signing/keystore.properties` + `signing/tray-release.jks`가 필요합니다 (저장소에 포함하지 않음). 키를 잃으면 같은 앱으로 업데이트할 수 없으니 안전하게 보관하세요.
