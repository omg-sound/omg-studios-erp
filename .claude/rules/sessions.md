---
paths:
  - "src/routes/sessions.routes.js"
  - "src/views.sessions.js"
  - "src/views.calendar-check.js"
  - "src/calendar*.js"
  - "src/data/{sessions,rooms}.js"
  - "src/lib/{date,place-label}.js"
---

# 세션 · 룸 · 구글 캘린더

설계: `docs/redesign/07-calendar-check.md`. 화면 상세: `SCREENS.md`.

## 세션
- 정렬은 어디서나 날짜순(`session_date, start_time, id`).
- 취소는 삭제가 아니다. 목록·캘린더에 흐리게 남기고, `upcomingSessions`에서만 뺀다. 버튼 문구는 **'일정 취소'**(그냥 '취소' 금지). 편집 저장이 취소를 풀지 않게 현재 상태를 함께 보낸다.
- 종류(`SESSION_TYPES`) 순서는 config 배열 순서. 청구 대상 종류는 `RENTAL_SESSION_TYPES`(녹음·촬영 대관·작업 대관·공연). 🔒 `'녹음'`을 직접 비교하지 않는다.
- 종류 이름은 DB에 그대로 저장된다. 바꾸면 이행과 `LEGACY_SESSION_TYPE_ALIAS`가 함께 필요하다.
- 🔒 **작업 대관은 외주 지급단가가 없다**(엔지니어가 우리에게 낸다). 폼은 숨기며 값도 비우고, 서버는 0으로 강제한다.
- `engineer_id`는 첫 엔지니어(매출의 주인), 전체 배정은 `session_engineers`. 🔒 `setSessionEngineers`는 **달라진 것만** 고친다. 통째로 다시 넣으면 지급 기록이 지워진다. 지급한 사람을 빼면 `PAYOUT_LOCKED`, 유지한 채 시간만 고치는 것은 된다.
- 예약 담당자 값은 `bookerRef` 형식(번호, 모르는 옛 기록은 `name:이름`).

- 🔒 일정 목록·검색은 `listScheduleRows` 하나다. 개수는 거른 **뒤에** 자른다(먼저 자르면 오래된 세션이 검색되지 않는다). 회귀 `session-list.test.js`.
- 청구된 세션의 금액은 청구서 줄(`invoice_items`)에서 읽는다. `sessions.billing_amount`는 비어 있을 수 있다.
- 세션 편집은 프로젝트 화면 한 곳뿐이다. 목록·캘린더·검색은 `?tab=sessions&open=<id>#sess-<id>`로 그 줄을 펼쳐 연다.

## 시간 입력
- 소요 시간의 기준은 app.js `curDur`. 최대 16시간(960분). 1Pro = 예약 기본값의 기본 세션 시간.
- 종일은 서버가 기준: `all_day=1`이면 시간을 버린다. 여러 날은 `end_date`.
- 화면에서 종일일 때 소요 칸은 `hidden`이 아니라 **비활성**으로 둔다(종류 판정이 같은 `hidden`을 쓴다).
- 시간은 `9`·`123`처럼 줄여 쳐도 되고, 확정은 칸을 떠날 때나 Enter에서만. 자동 계산은 입력 중인 칸을 덮지 않는다.
- 서버 `formatYmdCombo`와 app.js `fmtDateCombo`는 표시 형식이 같아야 한다. 날짜 +1일에 `toISOString()`을 쓰지 않는다(KST에서 하루 밀림).
- 예약 날짜를 연도 없이 치면 화면을 열 때의 날짜보다 반년 넘게 앞선 날은 **다음 해**로 읽는다(12월의 "1/15"). 예약 날짜 칸(`data-session-date`)만 그렇다.
- 세션 폼은 `<details>`가 **열릴 때 초기화**된다. 자동화로 확인할 땐 먼저 연다.

## 룸과 겹침
- 룸 이름: `Studio A`·`Studio B`·`Studio C`·`Lounge`. 상위/하위 구조는 폐지했다. 이름은 고치되 지웠다 만들지 않는다(세션 연결이 끊긴다).
- 세션 폼에는 예약 대상 룸만 보이지만, 이미 잡힌 룸은 대상이 아니어도 남긴다. `sort_order`가 가장 작은 룸이 새 세션의 기본 장소가 된다.
- 겹침은 **같은 룸끼리만**(룸 없음도 한 룸으로 본다), 종류와 무관하게, 막지 않고 확인 후 허용한다(`override_conflict=1`).
- 🔒 **경고가 뜨는 조건 = 서버가 막는 조건.** 둘 다 `busySessionRanges` 하나를 쓴다. 구글 일정은 겹침 판정에 넣지 않는다. 회귀 `session-conflict-warn.test.js`.
- 🔒 캘린더 화면의 칸과 조회 범위는 같은 `calendarMonthCells`를 쓴다.
- 캘린더 칩 팝오버에는 `data-modal`을 붙이지 않는다(배경이 잠겨 연달아 못 누른다).

## 구글 캘린더로 보내기
- 🔒 세션 동기화는 **전부 `syncSessionEvent`를 지난다**. `updateEvent`를 직접 부르지 않는다.
- 제목 = `(취소)` → 아티스트(없으면 프로젝트명)·제작사 → `[종류]`(`sessionTypeTag`) → 외부 일정만 `@장소`. 취소해도 일정은 남기고, 세션을 삭제할 때만 지운다. 연결된 일정이 없는 세션을 취소하면 아무것도 만들지 않는다.
- 🔒 종일↔시간 전환은 반대 필드를 `null`로 지운다(`eventTimes`의 `clearOpposite`). 400이면 전체 교체로 한 번 더.
- 🔒 실패하면 `null`을 돌려주고 화면에 알린다(`calFlash` — 설정 문제와 API 오류를 구분). 연결 번호는 지우지 않는다.
- 🔒 룸별 캘린더가 바뀌면 `events.move`로 옮긴다. 지우고 다시 만들지 않는다. 번호와 캘린더는 함께 기록한다. 룸 저장 때 캘린더 칸이 안 왔으면 기존 지정을 보존한다.
- 🔒 참석자가 이미 한 응답은 보존하고, 응답 전인 하우스 엔지니어만 수락으로 보낸다. 외부 사람은 본인이 수락한다.
- 장소 라벨(`location_label`)은 자동완성에서 고른 순간에만 만든다. 저장 경로에서 외부 API를 부르지 않는다. 주소를 손으로 고치면 라벨을 버린다. 규칙은 국가 먼저, 그다음 장소/주소(`src/lib/place-label.js`).

## 캘린더 확인(구글에서 바뀐 것)
- 10분마다, 지난 31일 ~ 앞으로 180일의 날짜·시간·삭제만 비교한다. 자동 반영하지 않고 사람이 고른다.
- 🔒 **조회 실패를 삭제로 보지 않는다.** 삭제는 404·410·`cancelled`뿐이고, 목록에 없으면 `inspectEvent`로 하나씩 확인한다.
- 🔒 저장이 구글 변경을 말없이 덮지 않는다. 기준은 마지막으로 보낸 시간 `gcal_sent`. 시간을 안 고친 저장은 시간을 보내지 않고(`keepTimes`), 지워진 일정은 되살리지 않는다.
- 🔒 적용 직전에 구글 값을 다시 읽어 화면에서 본 값(`seen`)과 같을 때만 진행한다. 겹침·청구 잠금은 세션 수정과 같다(`setSessionTimes`).
