"use strict";

// ── 개편 8단계: 사람 연결을 번호로 (docs/redesign/08-people-links.md) ──
// 잠그는 계약: 개명해도 스탭별 매출·참석자가 안 끊긴다 · 동명이인에게 매출이 겹쳐 잡히지 않는다 ·
// 이름은 어디서 바꿔도 함께 바뀐다 · 이행은 한 명으로 정해질 때만 잇는다.
process.env.NODE_ENV = "test";
process.env.DEV_LOGIN = "1";
process.env.PORT = String(6400 + (process.pid % 200));
const { tempDbPath, cleanupDb } = require("./helpers");
process.env.DB_PATH = tempDbPath();
const test = require("node:test");
const assert = require("node:assert");
const { db, init, setState, getState } = require("../src/db");
init();
const D = require("../src/data");
const { syncUserToManager } = require("../src/auth");
const { bookerOptions } = require("../src/views.sessions");

const d = db();
const CHIEF = { id: 1, role: "chief" };
let server = null;
test.after(() => { if (server) server.close(); cleanupDb(process.env.DB_PATH, d); });

d.prepare("INSERT INTO users (id, email, role, name, active) VALUES (1, 'links-chief@t.kr', 'chief', '치프', 1), (2, 'house@t.kr', 'staff', '박하우스', 1)").run();
for (const id of [1, 2]) { const u = d.prepare("SELECT * FROM users WHERE id = ?").get(id); syncUserToManager(u); D.ensurePartyForUser(u); }
const house = D.getManagerByUserId(2).id;
const worker = (name, email) => { const id = Number(d.prepare("INSERT INTO project_managers (name, email) VALUES (?, ?)").run(name, email).lastInsertRowid); D.ensurePartyForManager(id); return id; };
const [twinA, twinB] = [worker("이가상", "a@t.kr"), worker("이가상", "b@t.kr")];
const pid = Number(d.prepare("INSERT INTO projects (title, project_type) VALUES ('연결', 'session')").run().lastInsertRowid);
const payer = D.createCompany({ name: "연결청구처", biz_no: "123-45-67890" });
const session = (eng, date, extra = {}) => D.createSession(CHIEF, pid, { session_type: "녹음", session_date: date, start_time: "10:00", end_time: "12:00", engineer_ids: [].concat(eng).map(String), booker_id: String(house), ...extra });
const bill = (s) => D.createInvoice(CHIEF, { payerId: payer, issueDate: "2026-11-30", lines: [{ kind: "session", id: s.id, amount: "100000" }] });
const row = (id) => d.prepare("SELECT * FROM sessions WHERE id = ?").get(id);
const supply = (id) => (D.revenueByStaff().find((r) => r.id === id) || { supply: 0 }).supply;
const names = (mid) => {
  const m = d.prepare("SELECT * FROM project_managers WHERE id = ?").get(mid);
  const p = d.prepare("SELECT * FROM parties WHERE id = ?").get(m.party_id);
  return { manager: m.name, party: p.name, split: `${p.family_name}|${p.given_name}`, user: m.user_id ? d.prepare("SELECT name FROM users WHERE id = ?").get(m.user_id).name : null };
};
const s1 = session(house, "2026-11-01"), s2 = session([twinA, house], "2026-11-02");
bill(s1); bill(s2);

test("세션 저장: 대표 엔지니어·예약 담당자를 번호와 이름으로 함께 기록", () => {
  assert.deepEqual([s2.engineer_id, s2.engineer_name, s2.booker_id, s2.booker_name], [twinA, "이가상", house, "박하우스"]);
});

test("동명이인: 세션 매출은 실제 담당자에게만", () => {
  assert.equal(supply(twinA), 100000);
  assert.equal(supply(twinB), 0);
  assert.equal(D.revenueForStaff(twinB).supply, 0);
  assert.equal(D.listSessionPayoutsForWorker({ id: twinB, name: "이가상" }).length, 0);
});

test("라우트 개명: 환경설정·외주 작업자·연락처 어디서 바꿔도 이름·매출·참석자가 함께", async () => {
  server = require("../src/server");
  await new Promise((r) => (server.listening ? r() : server.once("listening", r)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const H = { "content-type": "application/x-www-form-urlencoded", origin: base };
  const login = await fetch(base + "/dev-login", { method: "POST", headers: H, body: "as=chief", redirect: "manual" });
  const cookie = login.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const post = async (p, body) => { const r = await fetch(base + p, { method: "POST", redirect: "manual", headers: { ...H, cookie }, body: new URLSearchParams(body) }); assert.ok(r.status < 400, `${p} ${r.status}`); };

  await post("/settings/users/2/edit", { user_name: "박새이름" });
  assert.deepEqual(names(house), { manager: "박새이름", party: "박새이름", split: "박|새이름", user: "박새이름" });
  assert.equal(supply(house), 100000, "개명해도 세션 매출 유지");
  assert.equal(D.revenueUnattributed().supply, 0);
  assert.deepEqual([row(s1.id).engineer_name, row(s1.id).booker_name], ["박새이름", "박새이름"]);
  assert.ok(D.sessionAttendeeEmails(row(s2.id), null).includes("house@t.kr"), "예약 담당자는 참석자에 남는다");

  await post(`/workers/${twinA}/edit`, { worker_name: "이둘째", email: "a@t.kr" });
  assert.deepEqual(names(twinA), { manager: "이둘째", party: "이둘째", split: "이|둘째", user: null });
  assert.equal(names(twinB).manager, "이가상", "동명이인은 그대로");
  assert.equal(row(s2.id).engineer_name, "이둘째");

  const party = (mid) => d.prepare("SELECT party_id p FROM project_managers WHERE id = ?").get(mid).p;
  await post(`/contacts/${party(twinA)}`, { family_name: "이", given_name: "셋째", email: "a@t.kr" });
  assert.equal(names(twinA).manager, "이셋째");
  assert.equal(supply(twinA), 100000);
  await post(`/contacts/${party(house)}`, { family_name: "박", given_name: "넷째" });
  assert.equal(names(house).user, "박넷째", "로그인 계정 이름까지");

  // 이름을 안 고친 저장은 이미 어긋난 이름을 덮지 않는다
  d.prepare("UPDATE project_managers SET name = '활동명' WHERE id = ?").run(twinB);
  await post(`/contacts/${party(twinB)}`, { family_name: "이", given_name: "가상", memo: "메모만" });
  assert.equal(names(twinB).manager, "활동명");
});

test("예약 담당자 선택: 목록에 없는 사람·모르는 옛 이름은 저장해도 남는다", () => {
  const list = D.listProjectManagers();
  assert.match(bookerOptions(list, "name:옛사람"), /<option value="name:옛사람" selected>옛사람 \(목록에 없음\)/);
  assert.match(bookerOptions(list, String(house)), new RegExp(`<option value="${house}" selected>`));
  assert.ok(!/목록에 없음/.test(bookerOptions(list, "")));
  const s = session(house, "2026-11-05", { booker_id: "name:옛사람" });
  assert.deepEqual([s.booker_id, s.booker_name], [null, "옛사람"]);
  assert.equal(D.bookerRef(s), "name:옛사람");
  assert.deepEqual(D.resolveBookerRef("999999"), { booker_id: null, booker_name: null });
});

test("담당자 삭제: 연결만 비고 이름은 남는다(매출은 미귀속으로)", () => {
  const gone = worker("떠난이", "gone@t.kr");
  const s = session(gone, "2026-11-06"); bill(s);
  d.prepare("DELETE FROM project_managers WHERE id = ?").run(gone);
  assert.deepEqual([row(s.id).engineer_id, row(s.id).engineer_name], [null, "떠난이"]);
  assert.equal(D.revenueUnattributed().supply, 100000);
});

test("이행 people_links_v1: 한 명으로 정해질 때만 잇는다", () => {
  const t1 = worker("동명", null), t2 = worker("동명", null), solo = worker("혼자", null);
  const raw = (eng, booker, assigned = []) => {
    const id = Number(d.prepare("INSERT INTO sessions (project_id, session_type, session_date, engineer_name, booker_name) VALUES (?, '녹음', '2026-10-01', ?, ?)").run(pid, eng, booker).lastInsertRowid);
    for (const m of assigned) d.prepare("INSERT INTO session_engineers (session_id, manager_id) VALUES (?, ?)").run(id, m);
    return id;
  };
  const cases = [
    [raw("동명", "혼자", [t2, solo]), t2, solo],   // 배정된 사람 중 이름이 같은 한 명
    [raw("옛이름", "동명", [solo]), solo, null],   // 배정이 한 명뿐 · 예약 담당자는 동명이인이라 비움
    [raw("혼자", null), solo, null],               // 배정 없음 → 전체에서 유일
    [raw("동명", "없는사람"), null, null],         // 동명이인 → 추측 안 함
    [raw("동명", null, [t1, t2]), null, null],
    [raw(null, null), null, null],
  ];
  setState("people_links_v1", null);
  setState("default_booker", "혼자");
  init();
  for (const [id, eng, book] of cases) assert.deepEqual([row(id).engineer_id, row(id).booker_id], [eng, book], `세션 ${id}`);
  assert.equal(row(cases[1][0]).engineer_name, "혼자", "표시 이름도 지금 이름으로");
  assert.equal(row(cases[3][0]).engineer_name, "동명", "못 정한 이름은 그대로");
  assert.equal(getState("default_booker"), String(solo));
});
