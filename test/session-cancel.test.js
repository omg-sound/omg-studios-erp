"use strict";

// ── 세션 취소 = 캘린더에서 삭제하지 않고 '(취소)' 제목 prefix로 기록 유지(2026-07-15 사용자 요청) ──
// eventInputForSession이 status==="취소"면 제목 앞에 "(취소) "를 붙이고, syncSessionEvent는 삭제 대신
// 이 제목으로 updateEvent(취소 분기 제거) — 취소(기록 유지) ≠ 세션 삭제(/delete는 여전히 이벤트 삭제).
process.env.NODE_ENV = "test";
const { tempDbPath, cleanupDb } = require("./helpers");
process.env.DB_PATH = tempDbPath();

const test = require("node:test");
const assert = require("node:assert");
const { init } = require("../src/db");
init();
const { eventInputForSession } = require("../src/routes/sessions.routes");
const { sessionCardModal, sessionProjectCard, monthCalendar } = require("../src/views.sessions");

const project = { title: "루나 1집", artist: "루나", production_company: "뮤직팜", project_id: 5 };
const base = { id: 0, project_id: 5, session_type: "녹음", session_date: "2026-08-01", start_time: "14:00", end_time: "18:00" };
const titleOf = (status) => eventInputForSession({ ...base, status }, project).title;

test("eventInputForSession: 취소면 제목에 '(취소)' prefix, 예정·완료는 없음", () => {
  assert.equal(titleOf("예정"), "루나 · 뮤직팜 [녹음]", "예정: prefix 없음");
  assert.equal(titleOf("완료"), "루나 · 뮤직팜 [녹음]", "완료: prefix 없음");
  assert.equal(titleOf("취소"), "(취소) 루나 · 뮤직팜 [녹음]", "취소: '(취소)' prefix");
});

test("sessionCardModal: 편집자 취소/취소 해제 버튼(상태별), 비편집자는 없음", () => {
  const modal = (status, canEdit) => sessionCardModal({ ...base, status, billing: null }, { title: "루나 · 뮤직팜", canEdit });
  const sched = modal("예정", true);
  assert.match(sched, /name="status" value="취소"/, "예정: status=취소 전송");
  // 2026-07-20 사용자 지적: 모달 안에서 '취소'가 닫기(X)와 헷갈려 목적어를 붙였다.
  assert.match(sched, />일정 취소<\/button>/, "예정: '일정 취소' 버튼(닫기와 구분되게 목적어 포함)");
  assert.match(sched, /data-confirm="이 세션을 취소할까요/, "예정: 취소 확인창");
  const cancelled = modal("취소", true);
  assert.match(cancelled, /name="status" value="예정"/, "취소: status=예정(되돌리기)");
  assert.match(cancelled, /일정 취소 해제/, "취소: '일정 취소 해제' 버튼");
  assert.doesNotMatch(modal("예정", false), />일정 취소<\/button>/, "비편집자: 일정 취소 버튼 없음");
});

test("sessionProjectCard: 취소된 세션 행은 흐리게(opacity-60), 예정은 아님", () => {
  const row = (status) => ({ id: 1, project_id: 5, status, session_date: "2026-08-01", session_type: "녹음", start_time: "14:00", end_time: "18:00", artist: "루나", production_company: "뮤직팜", billing: null });
  assert.match(sessionProjectCard([row("취소")], { isAdmin: true }), /bg-surface opacity-60/, "취소: 컨테이너 opacity-60");
  assert.doesNotMatch(sessionProjectCard([row("예정")], { isAdmin: true }), /bg-surface opacity-60/, "예정: 흐리지 않음");
});

test("monthCalendar: 취소된 세션 칩도 흐리게(opacity-60), 예정은 아님", () => {
  const chip = (status) => ({ id: 1, project_id: 5, status, session_date: "2026-08-15", session_type: "녹음", project_title: "루나 1집", start_time: "14:00", artist: "루나" });
  assert.match(monthCalendar("2026-08", [chip("취소")]), /sm:text-xs opacity-60/, "취소 칩: opacity-60");
  assert.doesNotMatch(monthCalendar("2026-08", [chip("예정")]), /opacity-60/, "예정 칩: 흐리지 않음");
});

// sessionsForMonth가 취소 세션을 포함해야 monthCalendar의 opacity-60 칩이 실제로 렌더된다
// (이전엔 status <> '취소'로 걸러 캘린더에서 아예 안 보여 흐리게 표시 코드가 죽어 있었음, 전수 점검 2026-07-15).
test("sessionsForMonth: 취소 세션도 캘린더 결과에 포함(흐리게 표시용)", () => {
  const { db } = require("../src/db");
  const d = db();
  const pid = Number(d.prepare("INSERT INTO projects (title, project_type) VALUES ('취소캘린더','session')").run().lastInsertRowid);
  d.prepare("INSERT INTO sessions (project_id, session_type, session_date, status) VALUES (?, '녹음', '2099-03-10', '예정')").run(pid);
  d.prepare("INSERT INTO sessions (project_id, session_type, session_date, status) VALUES (?, '녹음', '2099-03-11', '취소')").run(pid);
  const { sessionsForMonth } = require("../src/data/sessions");
  const rows = sessionsForMonth(null, "2099-03").filter((s) => s.project_id === pid);
  assert.equal(rows.length, 2, "예정+취소 둘 다 캘린더 결과에 포함");
  assert.ok(rows.some((s) => s.status === "취소"), "취소 세션 포함");
});

// 취소 세션 캘린더 동기화: gcal_event_id가 없으면(캘린더에 한 번도 없던 세션) updateEvent를 부르지 않는다.
// updateEvent(null)이 createEvent로 폴백해 없던 '(취소)' 일정을 새로 만들던 것 차단(전수 점검 2026-07-15).
test("syncSessionEvent: 취소+무id는 updateEvent 미호출(유령 일정 방지), id 있으면 호출", async () => {
  const { db } = require("../src/db");
  const calendar = require("../src/calendar");
  const { syncSessionEvent } = require("../src/routes/sessions.routes");
  const pid = Number(db().prepare("INSERT INTO projects (title, project_type, artist) VALUES ('취소싱크','session','루나')").run().lastInsertRowid);

  const origStatus = calendar.syncStatus, origUpdate = calendar.updateEvent, origInspect = calendar.inspectEvent;
  let updateCalls = 0;
  calendar.syncStatus = () => ({ ok: true });
  calendar.inspectEvent = async () => ({ state: "ok", event: {}, key: null });
  calendar.updateEvent = async () => { updateCalls++; return "evt-new"; };
  try {
    const noId = await syncSessionEvent(null, { id: 1, project_id: pid, status: "취소", gcal_event_id: null, session_date: "2099-01-01" });
    assert.deepEqual(noId, { synced: true }, "취소+무id: 정상 반환");
    assert.equal(updateCalls, 0, "취소+무id: updateEvent 미호출(유령 일정 안 만듦)");
    await syncSessionEvent(null, { id: 2, project_id: pid, status: "취소", gcal_event_id: "evt-123", session_date: "2099-01-01" });
    assert.equal(updateCalls, 1, "취소+id 있음: updateEvent 호출('(취소)' 제목 반영)");
  } finally {
    calendar.syncStatus = origStatus; calendar.updateEvent = origUpdate; calendar.inspectEvent = origInspect;
  }
});

test.after(() => cleanupDb());

// ── 캘린더 팝오버 = 칩 옆(구글 캘린더식, 2026-07-20 사용자 요청) ────────────────────────────
// 이전엔 배경을 어둡게(bg-black/50) 깔고 화면 가운데였다. 팝오버는 캘린더를 가리는 게 아니라 덧붙이는 것이라
// 뒤 일정이 보여야 앞뒤와 견주며 볼 수 있다. 좌표는 app.js가 칩을 재서 넣으므로(CSP상 서버 인라인 style 불가)
// 서버가 보장할 것은 **어둡게 깔지 않는 것**과 **좌표를 넣을 훅(data-session-pop)**뿐이다.
test("sessionCardModal: 배경을 어둡게 깔지 않는다(뒤 캘린더가 보여야 한다)", () => {
  const html = sessionCardModal({ ...base, status: "예정", billing: null }, { canEdit: true });
  assert.ok(!/bg-black\//.test(html), "딤 배경 없음");
  assert.ok(!/justify-center/.test(html), "가운데 정렬 강제 없음 — 위치는 app.js가 칩 기준으로 정한다");
});

test("sessionCardModal: app.js가 좌표를 넣을 훅과 절대 위치 지정이 있다", () => {
  const html = sessionCardModal({ ...base, status: "예정", billing: null }, { canEdit: true });
  assert.match(html, /data-session-pop/, "app.js place()가 찾는 마커");
  assert.match(html, /class="card pointer-events-auto absolute /, "좌표(left/top)가 먹으려면 absolute라야 한다");
  assert.match(html, /fixed inset-0/, "바깥 레이어는 전체를 덮어 좌표계 노릇을 한다");
});

// 2026-07-20 사용자 요청 '창을 닫고 다른 일정을 눌러야 하는데 바로 다른 일정을 눌러 띄울 수 있게'.
// 레이어가 전체를 덮은 채 클릭을 먹으면 칩을 두 번 눌러야 한다 → 통과시키고, 팝오버만 클릭을 받는다.
test("sessionCardModal: 바깥 레이어는 클릭을 통과시키고 팝오버만 받는다(칩 연달아 클릭)", () => {
  const html = sessionCardModal({ ...base, status: "예정", billing: null }, { canEdit: true });
  assert.match(html, /class="pointer-events-none fixed inset-0/, "레이어는 클릭 통과");
  assert.match(html, /pointer-events-auto/, "팝오버 자체는 클릭을 받아야 폼·링크가 산다");
});

test("sessionCardModal: data-modal을 붙이지 않는다(스크롤 잠금이 배경을 얼리면 통과의 의미가 없다)", () => {
  const html = sessionCardModal({ ...base, status: "예정", billing: null }, { canEdit: true });
  assert.ok(!/\sdata-modal[\s=>]/.test(html), "공용 스크롤 잠금 옵저버 대상에서 빠져야 배경이 살아 있다");
  assert.match(html, /data-modal-close/, "✕ 버튼은 남고 app.js가 직접 배선한다");
});

// ── 세션 행: 외부 일정이면 장소, 청구 줄은 완료 버튼 쪽(2026-08-03 사용자 요청) ──
// 밖에서 하는 일은 '어디로 가나'가 그 행에서 먼저 필요한 정보고, 금액은 버튼 옆에 모아 한눈에 본다.
const row = (extra) => ({
  id: 1, project_id: 5, status: "예정", session_date: "2026-08-01", session_type: "녹음",
  start_time: "14:00", end_time: "18:00", artist: "루나", production_company: "뮤직팜",
  billing: { amount: 400000, minutes: 210, allDay: 0, fixed: 0, item: { name: "드럼·합주 녹음" } }, ...extra,
});

test("sessionProjectCard: 외부 일정만 장소 줄 — 라벨 우선, 전체 주소는 title로", () => {
  const ext = sessionProjectCard([row({ location: "대한민국 서울특별시 송파구 올림픽로 25", location_label: "잠실실내체육관" })], { isAdmin: true });
  assert.match(ext, /장소 <span class="text-fg">잠실실내체육관<\/span>/, "짧은 라벨을 보여준다");
  assert.match(ext, /title="대한민국 서울특별시 송파구 올림픽로 25"/, "잘릴 수 있으니 전체 주소는 title에");
  // 스튜디오 룸 세션은 location이 없다(sessionFields가 외부일 때만 저장) → 장소 줄도 없다.
  assert.doesNotMatch(sessionProjectCard([row({})], { isAdmin: true }), /장소 <span/, "내부 세션: 장소 줄 없음");
});

test("sessionProjectCard: 라벨이 없으면(직접 친 주소) 그 주소를 그대로 쓴다", () => {
  const html = sessionProjectCard([row({ location: "서울 어딘가 5층" })], { isAdmin: true });
  assert.match(html, /장소 <span class="text-fg">서울 어딘가 5층<\/span>/);
});

test("sessionProjectCard: 청구 줄은 일정 취소 버튼과 같은 오른쪽 묶음 안에 있다", () => {
  const html = sessionProjectCard([row({})], { isAdmin: true });
  // 오른쪽 묶음 = 버튼 줄 + 청구 줄을 세로로 쌓은 컨테이너. 청구 줄이 왼쪽 정보 블록에 남아 있으면 회귀.
  const right = html.slice(html.indexOf("flex min-w-0 flex-col items-end"));
  assert.ok(right.indexOf("청구 가능") > -1 && right.indexOf("청구 가능") < right.indexOf("</summary>"), "청구 줄이 오른쪽 묶음 안");
  assert.match(right, /일정 취소<\/button>[\s\S]*청구 가능/, "버튼이 위, 청구 줄이 아래");
  assert.doesNotMatch(html, /청구액/, "청구 전엔 금액 없음(2026-10-14) — 적어 둔 값이 있어도");
  assert.doesNotMatch(html, />완료<\/button>/, "완료 버튼 없음(개편 5단계)");
});

// ── 저장 후 그 세션은 펼친 채로 둔다(2026-08-03 사용자 요청 '저장만 하고 알아서 닫을게') ──
// 수정→저장은 서버 재렌더라 details가 기본값(닫힘)으로 돌아갔다. ?open=<id>가 스크롤만 하고 있었는데
// 펼침까지 맡긴다(청구 탭 인보이스 행과 같은 방식 — 같은 파라미터, 같은 의미).
const { sessionsSection } = require("../src/views.sessions");

test("sessionsSection: ?open=한 세션만 펼친 채, 나머지는 닫힘", () => {
  const rows = [row({ id: 11 }), row({ id: 12 })];
  const html = sessionsSection({ project: { id: 5, title: "루나 1집" }, rows, isAdmin: true, openId: 12 });
  assert.match(html, /<details id="sess-12" open/, "저장한 세션은 펼침");
  assert.match(html, /<details id="sess-11"(?! open)/, "나머지는 닫힘");
});

test("sessionsSection: openId 없으면 전부 닫힘(평소 진입)", () => {
  const html = sessionsSection({ project: { id: 5, title: "루나 1집" }, rows: [row({ id: 11 })], isAdmin: true });
  assert.doesNotMatch(html, /<details id="sess-11" open/, "그냥 들어오면 접힌 목록");
});
