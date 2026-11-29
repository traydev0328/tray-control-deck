# Control Deck Protocol v1

- 전송: TLS 1.2/1.3 (자체 서명 ECDSA P-256, 신뢰 = QR의 `spkiSha256` = base64(SHA-256(SubjectPublicKeyInfo))). 포트 TCP 43728. 사설/링크로컬/루프백 원본만 허용.
- 제어 메시지: WebSocket `/v1/ws`, UTF-8 JSON 봉투, 64 KiB 상한, 중첩 깊이 16, 비유한 숫자 거부, 알 수 없는 type 거부, 초당 60개 rate limit.
- 스키마: `protocol/*.schema.json`, 공용 fixture: `protocol/fixtures/` (.NET·Kotlin 테스트가 모두 파싱).

## 봉투
`{"protocolVersion":1,"type":"…","messageId":"uuid","sessionId":"…","seq":N,"sentAt":"ISO8601","body":{…}}`

## 연결 순서
1. `hello{protocolVersions:[1], deviceId}` → `hello.ok{protocolVersion, hostId, hostName}` + `auth.challenge{challenge}` (공통 버전 없으면 `error VERSION_MISMATCH` 후 종료)
2. `auth.proof{deviceId, deviceToken, challenge}` → `auth.ok{sessionId, httpToken(1h, 메모리 전용), wol, heartbeatSec}` 또는 `error{AUTH_REQUIRED|DEVICE_REVOKED}` 후 종료
3. 서버 → `profile.manifest`, `telemetry.catalog`, `app.state`, (`page.select` 복원, `media.state`)
4. heartbeat: 양방향 5초 ping/pong(monotonic), 3회 누락 시 종료. RTT median/p95는 응용 계층 값.

## HTTPS
| 경로 | 인증 | 설명 |
|---|---|---|
| GET /v1/capabilities | 없음 | 제품·hostId·버전 |
| POST /v1/pair/claim | 없음(1회용 nonce 또는 단기 코드) | `{pairingId, nonce \| shortCode, deviceId, deviceName, model}` → `{status:PENDING, claimId, claimSecret}` |
| POST /v1/pair/status | claimSecret | `PENDING → APPROVED{deviceId, deviceToken(1회 전달), wol} \| DENIED` |
| GET /v1/profile/manifest | Bearer httpToken | 현재 revision·자산 목록 |
| GET /v1/profile/{id}/revision/{n} | Bearer | 스냅샷 JSON (`X-Snapshot-Sha256`) |
| GET /v1/assets/{sha256} | Bearer | 활성 프로필이 참조하는 자산만, Range 지원 |
| GET /v1/media/thumb/{sha256} | Bearer | 현재 미디어 앨범 아트 |

## 메시지 (§05.2)
태블릿→PC: `action.invoke`, `action.query`, `action.cancel`, `action.confirm`, `control.update`/`control.end{tileId, revision, seq, phase, value|x,y|dx,dy}`, `page.select{pageId, manual}`, `page.pin`, `telemetry.subscribe{sensorIds[], spectrum, historySamples}`, `device.state`, `ambient.state`, `profile.ack/nack`, `ping/pong`, `disconnect`.
PC→태블릿: `profile.manifest`, `page.suggest`, `page.select`, `action.accepted/progress/result`, `control.state`, `telemetry.catalog/snapshot/delta`, `app.state`, `media.state`, `media.spectrum`, `automation.state`, `ambient.state`, `alert`, `error`.

## 명령 신뢰성
- 태블릿은 tileId+gesture만 보냄. PC가 저장된 액션을 조회·검증 (revision 불일치 → `REVISION_STALE`).
- 원장: `(deviceId, requestId)` UNIQUE. 같은 요청 재전송 → 기존 결과(`duplicate:true`), 다른 payload → `REQUEST_CONFLICT`.
- 엔진 재시작 시 미완료 → `UNKNOWN_OUTCOME`, 자동 재실행 없음. 태블릿은 오프라인 중 명령을 저장하지 않음.
- 위험 동작(`riskClass=high` 또는 `confirm`)은 `confirmed:true` 없으면 `CONFIRMATION_REQUIRED`.
- 연속 제어: 타일별 seq로 늦은 입력 폐기, 최신 값 coalescing, 조이스틱/드래그 1초 watchdog, 연결 종료 시 모든 키/버튼 해제.

## 오류 코드
`windows/src/TrayDeck.Core/Protocol/ErrorCodes.cs` — 코드·한국어 문구·해결 방법·재시도 가능 여부. 모든 오류 메시지에 correlationId 포함.

---

## v1.6.0 추가분

### OTA 웹 번들 (`bundle.*`)

| 방향 | 이름 | 내용 |
|---|---|---|
| HTTP | `GET https://tray-control-deck.pages.dev/api/version` | `bundle`(또는 `bundles[]`) 블록: `version`, `minNativeVersion`, `fileName`, `size`, `sha256`, `downloadUrl`, `fileCount`. `bundles[]`는 `platform`으로 고른다 |
| Android 브리지 | `bundleState` / `bundleCheck` / `bundleApply` / `bundleRollback` / `bundleHealthy` | 현재 활성 번들·확인·적용(진행률은 `bundleProgress` 이벤트)·롤백·health 보고 |
| IPC | `bundle.status` / `bundle.check` / `bundle.apply` / `bundle.rollback` | PC 쪽과 동일한 의미. `bundle.apply`는 다운로드→SHA-256→스테이징→원자 스왑까지 수행 |

번들 ZIP 레이아웃: `bundle.json`(모든 파일의 `sha256`·`bytes`) + `deck/` + `studio/` + `themes/` + `i18n/` +
`presets/` + `catalog/actions.json` + `catalog/tiles.json`. 적용 규칙: `minNativeVersion <= 현재 앱 버전`일 때만,
health 2회 미보고면 직전 번들로 자동 롤백.

### 기기 측 프로필 편집·복원·프리셋 (WS)

| 메시지 | 요청 본문 | 결과 |
|---|---|---|
| `profile.edit` | `{profile, baseRevision, note}` | `profile.edit.result {ok, revision, issues[]}` — PC가 검증 후 리비전 커밋(충돌 시 실패) |
| `deck.restore` | `{profile, name}` | `deck.restore.result {ok, profileId, issues[]}` — 새 프로필로 추가 |
| `preset.import` | `{presetId, preset}` | `preset.import.result {ok, profileId, version, warnings[], blocked[]}` — `script.run` 등 제거 후 적용 |

이 세 메시지는 프로필을 **바꾸는** 요청이므로 세션 인증이 필요하고, 엔진이 검증에 실패하면 기존 프로필을 그대로 둡니다.

---

## v2.0.0 추가분 — 라이브 PC (전경 앱 · 클립보드 · 믹서 · 미니뷰 · 트랙패드 · 원탭)

한 쌍의 요청/응답(`live.request` → `live.result`)과 네 개의 푸시(`foreground.state`, `clipboard.state`,
`mixer.state`, `screen.frame`)로 구성됩니다. 모든 요청은 인증된 세션에서만 처리되고, `RemotePaused`·세션 잠금은
입력·캡처를 즉시 거부합니다.

| 방향 | 이름 | 본문 | 결과 |
|---|---|---|---|
| C→S | `live.request` | `{op, requestId?, ...}` | `live.result {requestId, ok, ...}` |
| S→C | `foreground.state` | `{process, title, pid, at}` | 활성 창 변경 시. 접속 직후 현재 값 1회 |
| S→C | `clipboard.state` | `{text?, truncated?, hasImage, at}` | `clipboard.watch` 구독자에게만 |
| S→C | `mixer.state` | `{at, master:{volume,muted}, sessions:[{process,pid,name,volume,muted}]}` | `mixer.watch` 구독자에게 1.5초 주기 |
| S→C | `screen.frame` | `{dataUrl, w, h, bytes, ts}` 또는 `{locked:true}` / `{error}` | `screen.subscribe`한 세션에만, 최대 15fps |

`op` 목록:

| op | 인자 | 설명 |
|---|---|---|
| `foreground` | — | 현재 활성 창(폴링 백필용) |
| `clipboard.get` | `kind: text\|image` | 이미지는 `data:image/png;base64` |
| `clipboard.set` | `text` (≤64KiB) | PC 클립보드에 텍스트 |
| `clipboard.setImage` | `base64` (≤8MiB PNG, data URL 허용) | PC 클립보드에 이미지 |
| `clipboard.watch` | `on` | 변경 푸시 구독 |
| `mixer.list` | — | 마스터 + 앱 세션(최대 24개) |
| `mixer.set` | `process, volume?, mute?` | 실제 값으로 다시 읽어 응답 |
| `mixer.watch` | `on` | 1.5초 주기 푸시 구독 |
| `screen.subscribe` | `fps 1~15, quality 20~90, maxWidth 240~1920` | 캡처 루프 시작(세션당 1개) |
| `screen.unsubscribe` / `screen.pause` | `on?` | 중지 / 일시정지 |
| `pointer` | `kind: move\|click\|rightClick\|scroll\|dragStart\|dragEnd, dx, dy` | 초당 400 이벤트 상한, 잠금 시 거부 |
| `key.text` | `text` (≤2000자) | SendInput 유니코드 입력(IME 없이 그대로) |
| `key.hotkey` | `keys[]` (≤6) | `CTRL+SHIFT+ESC` 형태 |
| `quick` | `type, args` | 화이트리스트: `system.goodnight`, `system.goodmorning`, `pc.abort`, `pc.lock`, `display.off`, `audio.master.*`, `audio.mic.mute`, `media.*`, `deck.page`, `deck.ambient` |
| `wol.get` / `wol.set` | `mac, broadcast?` | MAC을 PC 설정에 저장(수동 주소가 NIC 자동 선택보다 우선) |

`screen.frame`은 잠금 화면에서 픽셀을 보내지 않습니다(`locked:true`). 화면 캡처는 Windows에서만 지원하고,
Linux/macOS 호스트는 `CAPABILITY_UNSUPPORTED`로 응답합니다.
