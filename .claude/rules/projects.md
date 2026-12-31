---
paths:
  - "src/routes/{new,projects,dashboard,search}.routes.js"
  - "src/views.{new,projects,project-sheet,today,composer}.js"
  - "src/data/{projects,project-write,tracks,dashboard,search}.js"
  - "src/lib/task-order.js"
---

# 프로젝트 · 작업 · 빠른 생성 · 오늘

설계: `docs/redesign/01`·`02`·`05`·`09`. 화면 상세: `SCREENS.md`.

## 빠른 생성 `/new`
- 이름 + 일정만으로 세션·작업을 만든다. 새 이름이면 프로젝트를 **같은 트랜잭션**에서 만든다. 옛 `/projects/new`는 302.
- 세션/작업을 **먼저 고른다**. 진입점 세 곳은 공용 `newMenu`(문구 `NEW_KINDS`), 단축키 `n` → `s`/`t`. 캘린더 `+`(`?date=`)만 바로 세션.
- 🔒 같은 제목 프로젝트가 있으면 `project_new_confirmed=1` 없이는 아무것도 만들지 않는다(JS 패널 + 서버 안전망).
- 🔒 기존 프로젝트 정보는 `project_info_touched=1`일 때만 고친다. 서버는 `PROJECT_INFO_KEYS`만 넘긴다(세션 메모가 프로젝트 메모로 새지 않게).
- 기존 프로젝트를 고르면 `?project_id=`로 다시 불러온다(본문 칸은 쿼리로 유지).

### 입력 상자(`views.composer.js`)
- 저장은 `POST /new` 하나다. 같은 이름 확인·겹침·프로젝트 자동 생성을 상자에 따로 만들지 않는다. JS가 못 막은 경우는 서버가 `/new` 화면으로 되돌린다.
- 세션·작업 칸은 fieldset 둘이고 고르지 않은 쪽은 `disabled`(제출·겹침 확인 모두 제외). 새 칸은 반드시 둘 중 한쪽이나 공통 자리에 넣는다.
- 기존 프로젝트를 고르면 아티스트·제작 칸을 끈다. 프로젝트 정보는 상자에서 고치지 않는다(`project_info_touched` 없음).
- `추가`는 `[data-composer-submit]`으로 찾는다. 콤보의 등록 창 안에도 `.btn-primary`가 있다.
- 저장 후: 세션은 열었던 화면으로(`?made=s12`), **작업은 그 프로젝트로**(`?made=t3,t4`) 간다. 곡을 이어서 넣도록 종류·담당·단가를 이어받고 곡명 칸에 커서를 둔다.

### 프로젝트 한 장(`views.project-sheet.js`)
- 탭이 없다. 입력 상자·세션·작업 줄 + 오른쪽 정보·청구서. 정보 수정만 `?edit=1`. 탭을 되살리지 않는다.
- 옛 주소는 화면이 해석한다: `?tab=sessions&open=ID`·`?tab=tracks&expand=ID`는 그 줄을 펼친다. 다른 화면의 링크도 이 형식을 쓴다.
- 🔒 체크할 수 있는 줄은 `listBillableItems` 결과뿐이다. 화면에서 청구 조건을 다시 판단하지 않는다. 청구된 줄은 읽기 전용.
- 🔒 세션 수정 칸은 입력 상자와 같은 `sessionFieldset`이고, **펼쳐서 그대로 저장하면 아무것도 바뀌지 않아야 한다**(비어 있던 예약 담당자·장소는 '미지정'으로 연다). 칸을 늘리면 `project-sheet.test.js`가 지키는지 본다.
- [청구서 만들기]는 안 고르면 날짜가 지난 미청구 전부, 고르면 고른 것만 `/invoices/new`로 보낸다.

## 프로젝트 정보
- 유형 구분·마감일은 없다. `project_type`·`due_date`는 읽지 않는 옛 컬럼.
- 소속/레이블 입력칸은 없다. `resolveProjectParties`(`src/data/project-write.js`)가 **첫 아티스트의 현재 소속**에서 파생한다. 🔒 표시 이름과 `agency_id`는 같은 소속 하나에서 나온다(겸직이어도 병기하지 않는다).
- 제작/운영은 직접 입력하고 개인도 된다(`production_party_id`). 저장 역할 값은 `제작사`, 화면 표기는 `companyRoleLabel`이 바꾼다.
- 아티스트·고객측 담당자·디렉터는 다대다. 칩마다 `<id>`+`<name>` 쌍으로 제출하고 저장은 통째로 바꾼다.
- 🔒 번호 없이 글자만 오면 `resolvePartyByDisplay`로 **기존 사람·회사를 먼저 찾고**, 없을 때만 새로 만든다. 동명이인이면 합치지 않는다.
- 결제처는 여기서 정하지 않는다(청구 단계에서만). **제작/운영 = 결제자라고 가정하지 않는다.**
- 삭제: 청구된 항목이 있으면 `PROJECT_HAS_INVOICED`, 지급한 항목이 있으면 `PAYOUT_LOCKED`.

## 작업(`track_tasks`)
- 곡은 별도 테이블이 아니라 작업의 `song_title` 글자다. 비면 프로젝트 이름으로 표시. 곡 묶음은 화면에서만(`listTaskGroupsForProject`, 정렬 `songOrderSql`).
- 추가 칸은 **줄마다 작업 하나**(`createTasks`). 곡 이름 바꾸기 `renameSong`은 미청구 작업만.
- 작업 폼에는 금액이 없다. `work_date`(선택)가 청구 라인 날짜가 된다. 저장은 명시 저장 버튼.
- 담당 엔지니어 기본값은 로그인한 사람. **외주(`user_id` 없음)일 때만** 지급단가 `worker_rate` 칸을 보이고, 하우스면 0으로 저장한다. 목록에 없는 엔지니어를 보존할 때도 `data-external`을 함께 되살린다.
- 작업은 등록하면 바로 청구 대상이다(완료 여부 없음).

## 목록과 집계
- 3탭은 서로 겹치지 않는다(`splitProjectTabs`): 진행 중(다가오는 세션 있음) / 청구 필요(없음 + 미청구) / 완료(없음 + 미청구 0). `is_completed = content_cnt > 0 AND upcoming_cnt = 0`, 오늘 세션은 다가오는 세션이다.
- 🔒 미청구 수 `unbilled_cnt`는 완료 여부와 무관하고, 세션 조건은 청구 후보와 **같은 조건**이어야 한다. 갈리면 매출이 조용히 샌다. 회귀 `billing-radar.test.js`.
- 🔒 '작업 없는 믹싱·마스터링 세션' 신호는 목록·프로젝트 화면(`hasPostprodSessionNeedingBilling`)·대기함 알림이 같은 조건(`session_date <= 오늘`)을 쓴다.
- 금액은 **청구된 것만** 더한다. 청구서 할인은 `invoiceDiscountByProject`로 뺀다.
- 목록 요약은 묶음 조회(`listProjectSummaries`)로. 행마다 쿼리하지 않는다(`session-list-batch.test.js`).
- **'내 프로젝트만'은 기본 켜짐, 대표만 기본 꺼짐.** 마지막 선택을 기억하지 않는다. 주소에는 **기본과 다른 상태만** 싣고 그 판단은 라우트의 `mineParam` 하나가 한다(탭·검색·더 보기·상세 복귀 모두). 내 것이 0건이면 전체 보기 버튼을 준다.

## 오늘(`/`, 첫 화면)
- 맨 위 입력 상자(`views.composer.js`), 일정(오늘부터 7일), 처리할 일만 있다. 현황 숫자 카드·설명 문구를 다시 넣지 않는다.
- 🔒 줄의 건수 = 눌러서 도착한 화면의 건수. 따로 세지 않고 도착 화면의 함수를 쓴다(`listBillingDrafts`·`invoiceTaxTab`·`workerPayoutSummary`). 회귀 `my-todo.test.js`.
- 대표는 입력 상자와 청구할 일이 없고, 처리할 일이 일정보다 위다.
- 계산서 발행·입금 확인은 `canInvoice`, 외주 지급은 `canPayout`인 사람에게만. 연체·독촉 표시는 넣지 않는다.
- '담당 없음'은 대관을 빼고 센다(엔지니어가 없는 것이 정상).
