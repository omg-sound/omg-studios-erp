"use strict";

// 세션 삭제가 변경 이력에 안 남아, 사라진 2건이 무엇인지 백업을 뒤져야 했다(2026-12-27).
// 번호만으로는 지운 뒤 알 수 없으므로 날짜·시간·종류·프로젝트까지 남긴다. 메모는 남기지 않는다.
process.env.NODE_ENV = "test";
const { tempDbPath, cleanupDb } = require("./helpers");
process.env.DB_PATH = tempDbPath();

const test = require("node:test");
const assert = require("node:assert");
const express = require("express");
const { init, db } = require("../src/db");
init();
const { listAudit } = require("../src/lib/audit");

const user = { id: 1, email: "chief@omgworks.kr", role: "chief", name: "치프" };
const app = express();
app.use((req, _res, next) => { req.user = user; next(); });
app.use("/projects", require("../src/routes/projects.routes"));
app.use("/", require("../src/routes/sessions.routes"));
let server, base;
test.before(async () => {
  server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => { server.close(); cleanupDb(process.env.DB_PATH, db()); });

const project = (title) => Number(db().prepare("INSERT INTO projects (title) VALUES (?)").run(title).lastInsertRowid);
const session = (pid, o = {}) => Number(db().prepare(
  "INSERT INTO sessions (project_id, session_type, session_date, end_date, start_time, end_time, all_day, memo) VALUES (?, '공연', ?, ?, ?, ?, ?, '비밀 메모')"
).run(pid, o.date || "2026-12-14", o.end || null, o.st || null, o.et || null, o.allDay ? 1 : 0).lastInsertRowid);
const post = (p) => fetch(base + p, { method: "POST", redirect: "manual" });
const last = () => listAudit(1)[0] || {};

test("세션 삭제: 누가·언제·무엇을 지웠는지 남고, 메모는 남지 않는다", async () => {
  const id = session(project("루나 투어"), { st: "18:00", et: "21:30" });
  assert.equal((await post(`/sessions/${id}/delete`)).status, 302);
  assert.equal(db().prepare("SELECT 1 FROM sessions WHERE id=?").get(id), undefined);
  const a = last();
  assert.equal(a.action, "session.delete");
  assert.equal(a.user_email, user.email);
  assert.equal(a.target, `#${id} 2026-12-14 18:00–21:30 공연 · 루나 투어`);
});

test("세션 삭제: 종일·여러 날 일정도 날짜 범위로 남는다", async () => {
  const id = session(project("루나 합숙"), { end: "2026-12-16", allDay: true });
  await post(`/sessions/${id}/delete`);
  assert.equal(last().target, `#${id} 2026-12-14~2026-12-16 종일 공연 · 루나 합숙`);
});

test("막힌 삭제(지급 완료)는 이력에 남지 않는다", async () => {
  const id = session(project("루나 지급"));
  const mid = Number(db().prepare("INSERT INTO project_managers (name) VALUES ('외주')").run().lastInsertRowid);
  db().prepare("INSERT INTO session_engineers (session_id, manager_id, worker_paid) VALUES (?, ?, 1)").run(id, mid);
  const before = listAudit(200).length;
  await post(`/sessions/${id}/delete`);
  assert.ok(db().prepare("SELECT 1 FROM sessions WHERE id=?").get(id), "세션 유지");
  assert.equal(listAudit(200).length, before);
});

test("프로젝트 삭제: 이름과 함께 사라진 세션 수가 남는다", async () => {
  const pid = project("루나 1집");
  session(pid); session(pid, { date: "2026-12-15" });
  assert.equal((await post(`/projects/${pid}/delete`)).status, 302);
  assert.equal(last().action, "project.delete");
  assert.equal(last().target, `#${pid} 루나 1집 · 세션 2건 포함`);
});
