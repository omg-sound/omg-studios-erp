"use strict";

// 화면 틀(왼쪽 메뉴·상단 줄·이름 메뉴)의 계약 — 개편 10단계(docs/redesign/10-one-sheet.md §5).
process.env.NODE_ENV = "test";
const { tempDbPath, cleanupDb } = require("./helpers");
process.env.DB_PATH = tempDbPath();

const test = require("node:test");
const assert = require("node:assert");
const { db, init } = require("../src/db");
init();
const { layout, pageHeader } = require("../src/views");
const { billingTabs } = require("../src/views.billing");
const { sidebarShortcuts } = require("../src/data/dashboard");
const { runWithTheme } = require("../src/lib/request-theme");
const { todayYmd } = require("../src/lib/date");

test.after(() => cleanupDb(process.env.DB_PATH, db()));

const user = (role) => ({ id: 1, name: "김믹스", role });
const page = (role, o = {}) => layout({ title: "프로젝트", user: user(role), current: "/projects", body: "<p>본문</p>", ...o });
const keys = (html) => [...html.matchAll(/data-nav-key="(\w)"/g)].map((m) => m[1]).sort().join("");

test("메뉴는 권한대로: 스태프는 외주 정산·매출, 대표는 환경설정·자료 전달이 없다(단축키 목적지 포함)", () => {
  assert.equal(keys(page("chief")), "cdehiopqrsw");
  assert.equal(keys(page("owner")), "chiopqrsw");
  assert.equal(keys(page("staff")), "cdehiopqs");
  assert.doesNotMatch(billingTabs("inbox", { user: user("staff") }), /\/workers|\/revenue/);
  assert.match(billingTabs("inbox", { user: user("owner") }), /\/workers[\s\S]*\/revenue/);
});

test("탭으로 옮긴 화면은 속한 메뉴가 선택 표시된다", () => {
  assert.match(page("chief", { title: "매출", current: "/revenue" }), /<a href="\/invoices\/inbox"[^>]*aria-current="page"/);
  assert.match(page("chief", { title: "업체·그룹", current: "/clients" }), /<a href="\/contacts"[^>]*aria-current="page"/);
});

test("돌아가기 링크는 상단 줄로 한 번만 — ?return= 주소를 잃지 않는다", () => {
  const body = pageHeader({ title: "루나 1집", back: { href: "/projects?tab=done&q=a", label: "프로젝트" } });
  const html = page("chief", { title: "루나 1집", body });
  assert.match(html, /<a href="\/projects\?tab=done&amp;q=a"[^>]*data-crumb-back>프로젝트<\/a>/);
  assert.doesNotMatch(html, /data-page-back/);
  assert.match(html, /<h1[^>]*>루나 1집<\/h1>/, "본문 제목은 그대로");
});

test("상단 줄의 제목은 이스케이프된다", () => {
  assert.doesNotMatch(page("chief", { title: "<img src=x>" }), /<img src=x>/);
});

test("보기 모드는 실제 치프에게만", () => {
  assert.match(page("chief"), /action="\/viewas"/);
  assert.doesNotMatch(page("staff"), /action="\/viewas"/);
  assert.match(layout({ title: "x", user: { ...user("staff"), real_role: "chief", view_as: "staff" }, body: "" }), /action="\/viewas"/, "낮춘 상태에서도 돌아올 수 있다");
});

test("바로가기: 가까운 일정 순, 취소 제외 · 청구할 것은 지난 일만", () => {
  const day = (n) => new Date(Date.parse(todayYmd()) + n * 864e5).toISOString().slice(0, 10);
  const project = (title) => Number(db().prepare("INSERT INTO projects (title) VALUES (?)").run(title).lastInsertRowid);
  const session = (pid, date, status = "예약") => db().prepare("INSERT INTO sessions (project_id, session_type, session_date, start_time, end_time, status) VALUES (?, '녹음', ?, '10:00', '12:00', ?)").run(pid, date, status);
  const far = project("먼 일정"), near = project("가까운 일정"), off = project("취소된 일정"), done = project("지난 일");
  session(far, day(9)); session(near, day(0)); session(near, day(5)); session(off, day(1), "취소"); session(done, day(-3));
  const r = sidebarShortcuts(user("staff"));
  assert.deepEqual(r.upcoming.map((x) => x.title), ["가까운 일정", "먼 일정"]);
  assert.equal(r.upcoming[0].note, "오늘");
  const bill = r.billable.map((x) => x.title);
  assert.ok(bill.includes("지난 일") && !bill.includes("먼 일정"), bill.join());
  assert.deepEqual(sidebarShortcuts(null), { upcoming: [], billable: [] });
});

test("바로가기 묶음 끝에 '모두 보기' — 줄이 없는 묶음은 통째로 없다", () => {
  const row = [{ title: "루나", note: "오늘", href: "/projects/1" }];
  const html = (shortcuts) => { let h; runWithTheme({ shortcuts: () => shortcuts }, () => { h = page("staff"); }); return h; };
  const both = html({ upcoming: row, billable: row });
  assert.match(both, /href="\/sessions\?view=list"[^>]*>모두 보기</);
  assert.match(both, /href="\/invoices\/inbox"[^>]*>모두 보기</);
  assert.doesNotMatch(html({ upcoming: [], billable: [] }), /모두 보기/);
});

test("바로가기 조회가 실패해도 화면은 뜬다(오류 화면도 같은 틀)", (t) => {
  t.mock.method(console, "warn", () => {});
  runWithTheme({ shortcuts: () => { throw new Error("db"); } }, () => assert.match(page("chief"), /본문/));
});
