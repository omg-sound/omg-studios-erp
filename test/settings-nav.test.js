"use strict";

// ── 환경설정 좌측 메뉴(2026-07-28 재설계) 계약 테스트 ──
// 9개 화면·메뉴 부제·현재 항목 표시 + 옛 탭 잔재 제거 + 화면당 저장 버튼 1개 이하(핵심 약속)는
// views.settings만 있으면 되므로 서버 없이 검증한다. 신규 통합 라우트(/alerts·/booking-defaults)의
// 원자성·권한 배선은 실제 동작이라 실서버(dev-login)로 검증한다(아래 하단 블록).
process.env.NODE_ENV = "test";
process.env.DEV_LOGIN = "1";
process.env.PORT = String(5300 + (process.pid % 200)); // 다른 서버 테스트(3500·3900·4500·4800·5000대)와 포트 충돌 회피
const { tempDbPath, cleanupDb } = require("./helpers");
process.env.DB_PATH = tempDbPath();

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { db, init } = require("../src/db");
init();
test.after(() => cleanupDb(process.env.DB_PATH, db()));

const V = require("../src/views.settings");

test("좌측 메뉴: 8개 이름만, 현재 항목 표시", () => {
  const html = V.settingsMenu("tasks", 3);
  for (const [key, label] of [["rooms","장소"],["tasks","작업 종류"],["booking","예약 기본값"],["users","스태프 계정"],["studio","스튜디오 정보"],["google","구글 연동"],["alerts","알림"],["system","시스템"]]) {
    assert.ok(html.includes(`/settings?s=${key}`), `${label} 링크`);
    assert.ok(html.includes(label), `${label} 라벨`);
  }
  assert.ok(!html.includes("/settings?s=rates"), "요금표 메뉴 없음(단가표 제거 — 금액은 청구서에서 직접)");
  assert.equal(html.replace(/<[^>]*>/g, " ").trim().split(/\s{2,}/).join("|").replace(/\s+(\d)$/, "|$1"), "장소|작업 종류|예약 기본값|스태프 계정|스튜디오 정보|구글 연동|알림|시스템|3", "이름과 경고 개수 말고는 글자가 없다");
  assert.match(html, /aria-current="page"/, "현재 항목 표시");
});

test("옛 탭 이름이 사용자 노출 문구에 남아 있지 않다", () => {
  const src = fs.readFileSync(path.join(__dirname, "../src/routes/settings.routes.js"), "utf8");
  assert.ok(!/SETTINGS_TABS/.test(src), "옛 탭 정의 제거");
  assert.ok(!/tab=settings|tab=content|tab=people/.test(src.replace(/TAB_MAP[\s\S]{0,200}/, "")), "옛 tab= 리다이렉트 잔재 없음(호환 매핑 제외)");

  // 화면 안내 문구도 함께 — 시스템 경고가 "환경설정 > 일반 > 알림"으로, 구글 연동 카드가 "세부 설정은 일반 탭에서"로
  // 없는 탭을 가리키고 있었다(실측·육안에서 발견). 주석은 옛 구조를 설명할 수 있으니 문자열 리터럴만 본다.
  const views = fs.readFileSync(path.join(__dirname, "../src/views.settings.js"), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "").split("\n").filter((l) => !/^\s*(\/\/|\*)/.test(l)).join("\n");
  for (const stale of ["ⓘ", "일반 탭", "콘텐츠 탭", "담당자 탭", "> 일반 >"]) {
    assert.ok(!views.includes(stale), `옛 탭 이름 '${stale}'이 화면 문구에 남아 있음`);
  }
});

// ⚠️ `data-dirty-save` 마커만 세면 그 마커를 안 쓰는 화면(예약 기본값·알림·스튜디오 정보)은 **항상 0이라 무조건 통과**한다
// (최종 리뷰가 '3/6 화면에서 이 테스트가 공허하다'고 지적). 그래서 **'저장' 성격의 제출 버튼 자체**를 센다 —
// 추가·삭제·이동·업로드·테스트 발송 같은 액션 버튼은 라벨이 달라 걸리지 않고, 폼을 다시 쪼개면 즉시 실패한다.
// <button ...>저장</button> / <button ...>통합 저장</button> — '저장'으로 끝나는 라벨만(‘분류 추가’·‘테스트 발송’ 등 제외).
const countSaves = (html) => (html.match(/<button[^>]*>[^<]*저장<\/button>/g) || []).length;

test("화면당 값-편집 저장 버튼은 표 하나에 하나", () => {
  const panes = [["장소", V.roomsSection(), 1], ["작업 종류", V.taskTypesPane(), 1],
    ["예약 기본값", V.bookingDefaultsSection(), 1], ["알림", V.alertsSection(true), 1], ["스튜디오 정보", V.studioInfoSection(), 1]];
  for (const [name, html, max] of panes) {
    assert.ok(countSaves(html) <= max, `${name}: 저장 버튼 ${countSaves(html)}개(${max}개 이하여야 함)`);
  }
});

// 위 상한만으로는 '행마다 저장'을 못 막는다(행이 1개인 테스트 DB에선 통과해 버린다). 재설계가 없앤 건
// 개수가 아니라 **행 수에 비례해 저장 버튼이 늘어나는 구조**라, 행을 늘려도 버튼 수가 그대로인지로 잠근다
// (기본 분류 잠금을 푼 2026-07-29에 실제로 분류 행마다 저장 버튼이 되살아났었다).
test("저장 버튼 수는 행 수와 무관하다(행마다 저장 금지)", () => {
  const D = require("../src/data");
  const before = { tasks: countSaves(V.taskTypesPane()), rooms: countSaves(V.roomsSection()) };
  D.createTaskType({ label: "행수검사 작업" });
  D.createRoom({ room_name: "행수검사 룸", bookable: "1" });
  assert.deepStrictEqual(
    { tasks: countSaves(V.taskTypesPane()), rooms: countSaves(V.roomsSection()) },
    before, "행을 추가해도 저장 버튼 수는 그대로여야 한다");
});

// 저장 버튼이 하나인 것만으로는 부족하다 — 그 버튼이 dirty 패턴에 걸려 있어야 (a)안 바꾸면 흐리고 (b)바꾼 채
// 다른 설정으로 옮기면 경고가 뜬다. 재설계 직후 실측에서 예약 기본값·알림·스튜디오 정보 세 화면이 저장 버튼은
// 있는데 마커가 없어 둘 다 안 됐다(약속의 절반이 조용히 빠진 상태). 폼·버튼 양쪽 마커를 함께 잠근다.
test("값-편집 저장 폼은 dirty 패턴(폼 마커 + 저장 버튼 마커)을 쓴다", () => {
  const panes = { 장소: V.roomsSection(), "작업 종류": V.taskTypesPane(), "예약 기본값": V.bookingDefaultsSection(), 알림: V.alertsSection(true), "스튜디오 정보": V.studioInfoSection() };
  for (const [name, html] of Object.entries(panes)) {
    assert.ok(/<button[^>]*data-dirty-save/.test(html), `${name}: 저장 버튼에 data-dirty-save`);
    assert.ok(/<form[^>]*data-dirty-form/.test(html), `${name}: 저장 폼에 data-dirty-form`);
  }
});

test("설정 화면: 카드 없이, 제목은 메뉴 이름과 같다", () => {
  const user = { id: 1, role: "chief" };
  const panes = { 장소: V.roomsSection(), "작업 종류": V.taskTypesPane(), "예약 기본값": V.bookingDefaultsSection(), "스태프 계정": V.peopleTab(user), "스튜디오 정보": V.studioInfoSection(), 알림: V.alertsSection(true), 시스템: V.systemTab(true) };
  for (const [name, html] of Object.entries(panes)) {
    assert.doesNotMatch(html, /class="[^"]*\bcard\b/, `${name}: 카드 없음`);
    assert.match(html, new RegExp(`<h2[^>]*>${name}</h2>`), `${name}: 제목`);
  }
});

test("시스템: 접속 기록은 치프에게만", () => {
  assert.match(V.systemTab(true), /접속 · 로그인/);
  assert.doesNotMatch(V.systemTab(false), /접속 · 로그인/);
});

test("스태프 계정: 스태프는 보기만, 치프도 본인은 삭제·역할 변경 불가", () => {
  const id = db().prepare("INSERT INTO users (email, role, name, active) VALUES ('nav-me@t.t','chief','나치프',1)").run().lastInsertRowid;
  const other = db().prepare("INSERT INTO users (email, role, name, active) VALUES ('nav-other@t.t','staff','동료',1)").run().lastInsertRowid;
  assert.doesNotMatch(V.peopleTab({ id: other, role: "staff" }), /<form/);
  const html = V.peopleTab({ id, role: "chief" });
  assert.ok(!html.includes(`/settings/users/${id}/delete`) && !html.includes(`/settings/users/${id}/role`));
  assert.ok(html.includes(`/settings/users/${other}/delete`) && html.includes(`/settings/users/${other}/role`) && html.includes(`/settings/users/${id}/edit`));
  db().prepare("DELETE FROM users WHERE id IN (?,?)").run(id, other);
});

// ── 신규 통합 라우트 회귀(리뷰 finding A) ──
// Task 2가 만든 POST /settings/booking-defaults(pro_hours·default_booker·studio_location 통합)와
// POST /settings/alerts(웹훅+이메일 통합)는 로직 자체는 옛 핸들러에서 그대로 복사했지만,
// "한 폼에 합쳐 함께 저장"이라는 조합은 이번에 새로 생긴 동작이라 검증·원자성·권한 배선을 잠근다.
test("통합 저장 라우트 회귀: /settings/alerts·/settings/booking-defaults(원자성·권한 배선)", async () => {
  db().prepare("INSERT INTO users (email, role, name, active) VALUES ('nav-chief@t.t','chief','치프',1)").run();
  db().prepare("INSERT INTO users (email, role, name, active) VALUES ('nav-staff@t.t','staff','스태프',1)").run();

  const server = require("../src/server");
  await new Promise((r) => (server.listening ? r() : server.once("listening", r)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const alerts = require("../src/notify");
  const mailer = require("../src/mailer");
  const { getProMinutes } = require("../src/data");
  const calendar = require("../src/calendar");

  const loginAs = async (role) => {
    const res = await fetch(base + "/dev-login", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", origin: base, "sec-fetch-site": "same-origin" },
      body: "as=" + role,
      redirect: "manual",
    });
    const cookies = res.headers.getSetCookie ? res.headers.getSetCookie() : [res.headers.get("set-cookie")];
    return cookies.filter(Boolean).map((c) => String(c).split(";")[0]).join("; ");
  };
  const post = (cookie, p, body) =>
    fetch(base + p, {
      method: "POST",
      headers: { cookie, "content-type": "application/x-www-form-urlencoded", origin: base, "sec-fetch-site": "same-origin" },
      body,
      redirect: "manual",
    });

  try {
    const chief = await loginAs("chief");
    const staff = await loginAs("staff");

    // ① 권한 배선: 스태프는 /alerts 저장 차단(외부로 나가는 알림 채널 = 치프 전용, requireChief).
    const staffTry = await post(staff, "/settings/alerts", "webhook_url=" + encodeURIComponent("https://hooks.slack.com/services/staff-blocked") + "&alert_email=owner@omgworks.kr");
    assert.strictEqual(staffTry.status, 403, "스태프는 /alerts 저장 차단(requireChief 배선 확인)");
    assert.strictEqual(alerts.getConfiguredWebhook(), "", "차단된 요청은 저장되지 않음");

    // ② 원자성: 이메일 형식이 잘못되면, 함께 보낸 유효한 웹훅도 저장되지 않는다(검증이 저장보다 먼저).
    const bad = await post(chief, "/settings/alerts",
      "webhook_url=" + encodeURIComponent("https://hooks.slack.com/services/atomic-test") + "&alert_email=" + encodeURIComponent("owner@omgworks.kr, 이상한주소"));
    assert.strictEqual(bad.status, 302);
    const badLoc = decodeURIComponent(String(bad.headers.get("location")));
    assert.match(badLoc, /형식이 올바르지 않습니다/);
    assert.match(badLoc, /s=alerts/, "알림 화면으로 복귀");
    assert.strictEqual(alerts.getConfiguredWebhook(), "", "이메일 검증 실패 시 웹훅도 저장 안 됨(원자적 저장)");
    assert.deepStrictEqual(mailer.getRecipients(), [], "이메일도 당연히 저장 안 됨");

    // ③ 정상 입력이면 웹훅·이메일 둘 다 저장.
    const ok = await post(chief, "/settings/alerts",
      "webhook_url=" + encodeURIComponent("https://hooks.slack.com/services/atomic-ok") + "&alert_email=" + encodeURIComponent("owner@omgworks.kr"));
    assert.strictEqual(ok.status, 302);
    assert.match(decodeURIComponent(String(ok.headers.get("location"))), /s=alerts&flash=saved/);
    assert.strictEqual(alerts.getConfiguredWebhook(), "https://hooks.slack.com/services/atomic-ok");
    assert.deepStrictEqual(mailer.getRecipients(), ["owner@omgworks.kr"]);

    // ④ 권한 배선: /booking-defaults는 스태프도 저장 가능(requireStaff — 치프 전용 아님).
    const r1 = await post(staff, "/settings/booking-defaults",
      "pro_hours=4&default_booker=&studio_location=" + encodeURIComponent("OMG 스튜디오 테스트"));
    assert.strictEqual(r1.status, 302, "스태프도 예약 기본값 저장 가능(requireStaff 배선 확인)");
    assert.match(decodeURIComponent(String(r1.headers.get("location"))), /s=booking&flash=saved/);

    // ⑤ 세 값이 함께 저장됐는지(통합 폼의 핵심 약속).
    assert.strictEqual(getProMinutes(), 240, "4시간 → 240분 저장");
    assert.strictEqual(calendar.getStudioLocation(), "OMG 스튜디오 테스트", "기본 장소도 같은 제출로 저장");

    // ⑥ 잘못된 pro_hours(0·음수·문자) — 옛 /pro-minutes(git show 7f130cb)와 동일 규칙: null 저장 → 기본값(210분) 폴백.
    for (const bad of ["0", "-3", "abc"]) {
      const r = await post(chief, "/settings/booking-defaults", "pro_hours=" + encodeURIComponent(bad) + "&studio_location=유지");
      assert.strictEqual(r.status, 302);
      assert.strictEqual(getProMinutes(), 210, `pro_hours=${bad} → 기본값(210분) 폴백(옛 /pro-minutes와 동일)`);
    }
  } finally {
    await new Promise((r) => server.close(r));
  }
});
