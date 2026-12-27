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
const { billingTabs, billingHead } = require("../src/views.billing");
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
  assert.match(billingTabs("inbox", { user: user("chief") }), /\/workers[\s\S]*\/revenue/);
});

const menu = (html) => [...html.matchAll(/data-nav-key="\w"[^>]*class="side-link"[^>]*>[\s\S]*?<span>([^<]*)<\/span>/g)].map((m) => m[1]).slice(0, 7);

test("대표 메뉴: 계산서·외주 정산·매출이 앞, 일정·프로젝트·연락처는 뒤 — 다른 역할은 그대로", () => {
  assert.deepEqual(menu(page("owner")), ["오늘", "계산서", "외주 정산", "매출", "일정", "프로젝트", "연락처"]);
  assert.deepEqual(menu(page("staff")).slice(0, 5), ["오늘", "일정", "프로젝트", "청구", "연락처"]);
  assert.doesNotMatch(page("owner"), /data-new-shortcut/);
  assert.match(page("staff"), /data-new-shortcut/);
});

test("대표 메뉴의 선택 표시와 위치 이름 — 계산서 아래 화면은 '계산서', 외주 정산·매출은 제 이름", () => {
  const at = (current, title) => page("owner", { current, title });
  assert.match(at("/invoices/inbox", "청구 대기"), /<a href="\/invoices\?filter=todo"[^>]*aria-current="page"/);
  assert.match(at("/invoices/inbox", "청구 대기"), /data-crumb-back>계산서<\/a>/);
  assert.match(at("/workers", "외주 정산"), /<a href="\/workers"[^>]*aria-current="page"/);
  assert.doesNotMatch(at("/workers", "외주 정산"), /data-crumb-back/);
  assert.match(at("/clients", "업체·그룹"), /<a href="\/contacts"[^>]*aria-current="page"/);
  const head = (a, r) => billingHead(a, { user: user(r) });
  assert.match(head("revenue", "owner"), /<h1[^>]*>매출<\/h1>/);
  assert.doesNotMatch(head("revenue", "owner"), /\/invoices\/inbox/);
  assert.match(head("list", "owner"), /<h1[^>]*>계산서<\/h1>[\s\S]*청구서[\s\S]*청구 대기/);
  assert.match(head("revenue", "chief"), /<h1[^>]*>청구<\/h1>[\s\S]*\/invoices\/inbox/);
});

test("보기 모드 대표(실제 치프)도 대표 메뉴를 본다", () => {
  const html = layout({ title: "x", user: { ...user("owner"), real_role: "chief", view_as: "owner" }, current: "/", body: "" });
  assert.equal(menu(html)[1], "계산서");
  assert.match(html, /action="\/viewas"/);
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

test("대표 바로가기: 계산서 미발행 청구서와 미지급 작업자(단가 있는 사람부터)", () => {
  const D = db();
  const inv = (t, st, d) => D.prepare("INSERT INTO invoices (title, amount, paid_amount, status, tax_status, issued_date) VALUES (?, 1000, 0, '발행', ?, ?)").run(t, st, d);
  inv("나중", "계산서 미발행", "2026-02-02"); inv("먼저", "계산서 미발행", "2026-01-02"); inv("발행함", "계산서 발행", "2026-01-01");
  const p = D.prepare("INSERT INTO projects (title) VALUES ('외주')").run().lastInsertRowid;
  for (const [n, rate] of [["가단가없음", 0], ["나단가있음", 50000]]) {
    const w = D.prepare("INSERT INTO project_managers (name, active) VALUES (?, 1)").run(n).lastInsertRowid;
    D.prepare("INSERT INTO track_tasks (project_id, task_type, status, engineer_id, engineer_name, worker_rate) VALUES (?, 'Mixing', 'Pending', ?, ?, ?)").run(p, w, n, rate);
  }
  const r = sidebarShortcuts(user("owner"));
  assert.deepEqual(r.tax.map((x) => x.title), ["먼저", "나중"]);
  assert.deepEqual(r.payout.map((x) => x.title), ["나단가있음", "가단가없음"]);
  assert.deepEqual([r.upcoming, r.billable], [[], []]);
  let h; runWithTheme({ shortcuts: () => r }, () => { h = page("owner"); });
  assert.match(h, /계산서 발행할 것[\s\S]*href="\/invoices\?filter=todo"[^>]*>모두 보기<[\s\S]*외주 지급할 것[\s\S]*href="\/workers"[^>]*>모두 보기</);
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
