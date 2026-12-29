"use strict";

// ── 첫 화면 '오늘'(개편 9단계 — docs/redesign/09-today.md) ──
// 🔒 줄의 건수 = 눌러서 도착한 화면의 건수. 처리 권한 없는 사람에게 계산서·입금·외주 지급이 보이지 않는다.
process.env.NODE_ENV = "test";
const { tempDbPath, cleanupDb } = require("./helpers");
process.env.DB_PATH = tempDbPath();
const test = require("node:test");
const assert = require("node:assert");
const express = require("express");
const { db, init } = require("../src/db");
init();
const { weekSessions, todoList } = require("../src/data");
const { todayYmd } = require("../src/lib/date");

const D = db();
const day = (n) => new Date(Date.parse(`${todayYmd()}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const USERS = { chief: { id: 1, role: "chief", name: "치프" }, owner: { id: 2, role: "owner", name: "대표" }, staff: { id: 3, role: "staff", name: "스태프" } };
for (const [role, u] of Object.entries(USERS)) D.prepare("INSERT INTO users (id, email, role, name, active) VALUES (?, ?, ?, ?, 1)").run(u.id, `${role}@x.com`, role, u.name);
const me = D.prepare("INSERT INTO project_managers (name, user_id, active) VALUES ('치프', 1, 1)").run().lastInsertRowid;
const ext = D.prepare("INSERT INTO project_managers (name, active) VALUES ('외주김', 1)").run().lastInsertRowid;
const proj = (title) => D.prepare("INSERT INTO projects (title, project_type, artist, rate) VALUES (?, 'session', '루나', 0)").run(title).lastInsertRowid;
const sess = (p, type, date, { eng = null, status = "예정" } = {}) => {
  const id = D.prepare("INSERT INTO sessions (project_id, session_type, session_date, start_time, end_time, status) VALUES (?, ?, ?, '13:00', '17:00', ?)").run(p, type, date, status).lastInsertRowid;
  if (eng) D.prepare("INSERT INTO session_engineers (session_id, manager_id, worker_rate) VALUES (?, ?, ?)").run(id, eng, eng === ext ? 100000 : 0);
  return id;
};

let server, base, role = "chief";
test.before(async () => {
  const app = express();
  app.use((req, _res, next) => { req.user = USERS[role]; next(); });
  app.use("/", require("../src/routes/dashboard.routes"));
  app.use("/invoices", require("../src/routes/invoices.routes"));
  app.use("/workers", require("../src/routes/workers.routes"));
  await new Promise((r) => { server = app.listen(0, "127.0.0.1", r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => { server.close(); cleanupDb(process.env.DB_PATH, D); });
const get = async (p, as = "chief") => { role = as; const r = await fetch(base + p); assert.equal(r.status, 200, p); return r.text(); };
const row = (key, user = USERS.chief) => todoList(user).find((t) => t.key === key);

test("처음엔 할 일이 없다고 말한다", async () => {
  assert.deepEqual(todoList(USERS.chief), []);
  assert.match(await get("/"), /처리할 일이 없습니다/);
});

test("일정: 오늘부터 7일만, 취소 제외, 내 담당·담당 없음 표시", () => {
  const p = proj("일정");
  const mine = sess(p, "녹음", day(0), { eng: me });
  const none = sess(p, "녹음", day(6));
  const rental = sess(p, "촬영 대관", day(1));
  sess(p, "녹음", day(7)); sess(p, "녹음", day(-1), { eng: me }); sess(p, "녹음", day(2), { status: "취소" });
  const rows = weekSessions(USERS.chief);
  assert.deepEqual(rows.map((s) => s.id), [mine, rental, none]);
  const by = Object.fromEntries(rows.map((s) => [s.id, s]));
  assert.ok(by[mine].mine && !by[mine].unassigned);
  assert.ok(by[none].unassigned && !by[none].mine);
  assert.ok(!by[rental].unassigned, "대관은 담당 엔지니어가 없는 것이 정상");
  assert.ok(!weekSessions(USERS.staff).some((s) => s.mine));
});

test("🔒 건수 = 도착 화면의 건수", async () => {
  const a = proj("오래된 프로젝트"), b = proj("후반만");
  sess(a, "녹음", day(-60), { eng: ext });
  D.prepare("INSERT INTO track_tasks (project_id, task_type, status, engineer_id, engineer_name, worker_rate) VALUES (?, 'Mixing', 'Pending', ?, '외주김', 0)").run(a, ext);
  sess(b, "믹싱", day(-3));
  const inv = (t, amt, paid, st, d) => D.prepare("INSERT INTO invoices (title, amount, paid_amount, status, tax_status, issued_date) VALUES (?, ?, ?, '발행', ?, ?)").run(t, amt, paid, st, d);
  inv("미발행분", 4000000, 0, "계산서 미발행", day(-5));
  inv("부분납", 1000000, 300000, "계산서 발행", day(-10));
  inv("먼저 발행", 1000000, 0, "계산서 발행", day(-90));
  inv("끝난 건", 5000000, 5000000, "입금완료", day(-90));

  const bill = row("bill"), inbox = await get(bill.href);
  assert.equal(Number(inbox.match(/청구 대기 (\d+)/)[1]), bill.count);
  assert.equal(bill.items[0].title, "오래된 프로젝트", "오래된 것부터");
  assert.match(inbox, new RegExp(`data-postprod="${row("postprod").count}"`));

  const list = await get(row("tax").href);
  assert.equal(Number(list.match(/발행 필요 (\d+)/)[1]), row("tax").count);
  assert.equal(Number(list.match(/발행 완료 (\d+)/)[1]), row("collect").count);
  assert.equal(row("tax").amount, 4000000);
  assert.equal(row("collect").amount, 1700000, "입금 확인은 잔금");
  assert.equal(row("collect").items[0].title, "먼저 발행", "오래된 것부터");

  const pay = row("payout"), workers = await get(pay.href);
  const onPage = [...workers.matchAll(/미지급 (\d+)건/g)].reduce((n, m) => n + Number(m[1]), 0);
  assert.equal(onPage, pay.count);
  assert.deepEqual([pay.count, pay.amount, pay.noRate], [2, 100000, 1]);
});

test("🔒 계산서·입금·외주 지급은 치프·대표에게만", async () => {
  const keys = (u) => todoList(u).map((t) => t.key);
  assert.deepEqual(keys(USERS.chief), ["bill", "postprod", "tax", "collect", "payout"]);
  assert.deepEqual(keys(USERS.owner), ["tax", "collect", "payout"], "청구서는 치프·스태프가 만든다");
  assert.deepEqual(keys(USERS.staff), ["bill", "postprod"]);
  const html = (await get("/", "staff")).replace(/<form[^>]*data-composer[\s\S]*?<\/form>/, ""); // 입력 상자의 외주 지급단가 칸은 전원이 적는다
  assert.doesNotMatch(html, /₩|계산서 발행|입금 확인|외주 지급/);
});

test("대표의 오늘: 입력 상자 없이 처리할 일이 일정보다 먼저, 외주는 단가 없음을 따로 말한다", async () => {
  const owner = await get("/", "owner"), chief = await get("/");
  assert.doesNotMatch(owner, /data-composer/);
  assert.match(chief, /data-composer/);
  assert.ok(owner.indexOf("처리할 일") < owner.indexOf("data-today-session"));
  assert.ok(chief.indexOf("처리할 일") > chief.indexOf("data-today-session"));
  assert.equal(row("payout", USERS.owner).items[0].noRate, 1);
  assert.equal(row("payout", USERS.owner).count, row("payout").count, "건수는 도착 화면과 같다");
});

test("청구서 상세는 홈택스에 옮겨 적는 순서: 청구처 → 항목 → 금액", async () => {
  const c = D.prepare("INSERT INTO parties (kind, name, biz_no) VALUES ('company', '순서뮤직', '123-45-67890')").run().lastInsertRowid;
  const id = D.prepare("INSERT INTO invoices (title, amount, tax_amount, status, tax_status, issued_date, payer_id) VALUES ('순서', 1100000, 100000, '발행', '계산서 미발행', ?, ?)").run(day(0), c).lastInsertRowid;
  D.prepare("INSERT INTO invoice_items (invoice_id, description, quantity, unit_price, amount) VALUES (?, '보컬 녹음', 1, 1000000, 1000000)").run(id);
  const html = await get(`/invoices/${id}`, "owner");
  const at = ["사업자등록번호", ">항목</h2>", "보컬 녹음", "<dt>공급가", "<dt>부가세", "<dt>합계"].map((s) => html.indexOf(s));
  assert.ok(at.every((n) => n > 0), String(at));
  assert.deepEqual(at, [...at].sort((a, b) => a - b));
});
