---
paths:
  - "src/routes/{settings,maintenance,equipment,deliverables,auth}.routes.js"
  - "src/views.{settings,equipment,deliverables}.js"
  - "src/data/{studio,task-types,equipment,deliverables}.js"
  - "src/{drive,storage,config,server,db}.js"
  - "src/lib/{audit,maintenance,storage-migrate,user-agent}.js"
  - "src/jobs/**"
  - "render.yaml"
---

# 환경설정 · 저장소 · 운영 · 장비 · 자료 전달

배포 절차: `DEPLOY.md`.

## 환경설정(`/settings?s=<화면>`)
- 위쪽 탭(`SETTINGS_NAV`) + 화면당 한 주제. 탭은 이름만, 화면 안에 제목을 되풀이하지 않는다. 설명문·ⓘ·카드를 두지 않는다. 옛 `?tab=` 주소는 302로 잇는다.
- 🔒 값을 고치는 저장 버튼은 화면당 하나 이하이고, 저장 안 됨 표시(`data-dirty-form`)를 반드시 단다. 추가·삭제·순서 이동·테스트 발송처럼 누르는 즉시 일어나는 일은 따로 버튼을 둔다. 회귀 `settings-nav.test.js`.
- **권한** 탭(치프만): 사람 × 할 수 있는 일, 저장 한 번. 🔒 화면에 실려 온 사람(`user_id`)만 바꾸고, 바뀐 사람마다 감사 기록(`user.perm`)을 남긴다. 켜고 끄는 규칙은 `CLAUDE.md` '역할과 권한'.
- 룸·작업 종류는 한 줄 인라인 편집 + 한꺼번에 저장. 화면에 없던 행은 건드리지 않는다. 위로·아래로·삭제는 줄 메뉴(`rowMenu`)가 별도 숨은 폼을 가리킨다(폼 안에 폼 금지). 작업 종류를 저장할 땐 현재 `sort_order`를 함께 넘긴다(안 넘기면 순서가 풀린다).
- 알림 화면은 이메일 형식이 틀리면 웹훅도 저장하지 않는다. 수신 주소가 비면 시스템 화면에 경고한다.
- 로그인 계정·권한·알림 설정은 치프만. 그 밖의 사람에게 계정·알림은 보기만. 🔒 접속 기록(IP·거부된 이메일)도 치프만.

## 파일 저장소
- `src/storage.js`가 Drive 또는 로컬을 고른다. **Drive는 서비스 계정**(`GOOGLE_SA_KEY` + 공유 드라이브 폴더 ID)으로 쓴다. 설정이 없으면 로컬 디스크, 설정이 있는데 실패하면 오류를 낸다.
- ⚠️ `drive.js`의 OAuth 토큰(`getRefreshToken`)은 **메일·캘린더·연락처가 함께 쓴다**. Drive 전용이 아니니 걷어내지 않는다. 이 토큰은 `STUDIO_DRIVE_EMAIL` 계정으로 로그인할 때만 저장된다.
- 서비스 계정을 공유 드라이브 멤버로 넣지 않는다(폴더만 공유). 이유는 `../CLAUDE.md`.
- 업로드는 디스크 임시 파일로 받는다(메모리 금지). 내려받기는 서버가 중계한다.

## 백업과 운영
- 매일 cron이 `POST /internal/cron/daily`(`BACKUP_TOKEN`)를 부른다: DB `VACUUM INTO` 14일, 로컬 첨부 스냅샷 최근 3개(너무 크면 생략), DB의 Drive 사본 14개, 감사 기록 정리(180일·2만 건).
- 외부 주소 우선순위는 `BASE_URL` > `RENDER_EXTERNAL_URL` > 로컬.
- 운영에서 `DEV_LOGIN`이 켜져 있거나 비밀·OAuth·`BACKUP_TOKEN`이 약하거나 없으면 기동을 거부한다. 환경변수 목록은 `src/config.js`와 `DEPLOY.md`.
- 서버가 화면을 만드는 데는 몇 ms뿐이고 느린 것은 싱가포르 왕복이다. 최적화는 왕복·전송량을 줄이는 쪽으로.

## 감사 기록(`logAudit`)
- 삭제·청구·입금·지급·권한 변경은 남긴다. 실패해도 본 작업을 막지 않는다. 민감정보는 적지 않는다.
- 접속은 사람당 하루 첫 1건(KST 기준), 로그인 거부는 사유를 구분한다. IP는 인증 기록에만. 기기 이름은 좁은 것부터 판정한다(엣지에도 Chrome이, iPad에도 Macintosh가 들어 있다). 화면은 작업과 인증을 나눠 보인다.
- 지운 것은 나중에 번호로 찾을 수 없다. 삭제 기록에는 이름·날짜처럼 알아볼 내용을 함께 적는다.

## 장비 대장(`/equipment`)
- 보유 장비 참조 목록이다. 입출고·재고가 아니다. 장소는 글자 칸이라 룸 이름을 바꿔도 따라가지 않는다(수용).
- 목록 필터는 컨테이너 **하나**에 종류 제목과 행을 함께 둔다. 삭제 폼은 편집 폼 밖에.

## 자료 전달(`/deliverables`)
- 치프·스태프만. 공개 링크 `/d/:token`만 로그인 없이 열리고, `tokenGate`가 존재·철회·만료를 검사한다. 알림에는 공개 링크 대신 내부 주소를 보낸다.
