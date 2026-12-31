"use strict";

// 프로젝트 한 장(개편 10단계): 탭 없이 추가·수정·청구가 한 화면에서 되는지 + 청구 조건·잠금이 대기함과 같은지.
process.env.NODE_ENV = "test";
process.env.DEV_LOGIN = "1";
process.env.PORT = String(4700 + (process.pid % 90));
const { tempDbPath, cleanupDb } = require("./helpers");
process.env.DB_PATH = tempDbPath();

const test = require("node:test");
const assert = require("node:assert");
const { mountDom, fire } = require("./helpers-dom");
const { db, init } = require("../src/db");
init();
const d = db();
const D = require("../src/data");
const uid = d.prepare("INSERT INTO users (email, role, name, active) VALUES ('ps@t.t','chief','시트치프',1)").run().lastInsertRowid;
const me = Number(d.prepare("INSERT INTO project_managers (name, user_id) VALUES ('시트치프', ?)").run(uid).lastInsertRowid);
const U = { id: uid, role: "chief" };
const payer = D.createCompany({ name: "시트청구처", biz_no: "123-45-67899" });
const project = (title, extra = "") => Number(d.prepare(`INSERT INTO projects (title${extra ? ", internal_support" : ""}) VALUES (?${extra ? ", 1" : ""})`).run(title).lastInsertRowid);
let day = 0;
const session = (pid, fields = {}) => D.createSession(U, pid, { session_type: "녹음", session_date: `2026-03-${String((day++ % 28) + 1).padStart(2, "0")}`, start_time: "13:00", end_time: "17:00", engineer_ids: [String(me)], ...fields });
const bill = (lines) => D.createInvoice(U, { payerId: payer, title: "청구", issueDate: "2026-04-01", lines });

let base, cookie, server;
test.before(async () => {
  server = require("../src/server");
  await new Promise((r) => (server.listening ? r() : server.once("listening", r)));
  base = `http://127.0.0.1:${server.address().port}`;
  const login = await send("/dev-login", { as: "chief" });
  cookie = login.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
});
test.after(async () => {
  await new Promise((r) => server.close(r));
  cleanupDb(process.env.DB_PATH, d);
});
const send = (path, fields) => fetch(base + path, {
  method: "POST", redirect: "manual", body: new URLSearchParams(fields),
  headers: { cookie: cookie || "", "content-type": "application/x-www-form-urlencoded", origin: base, "sec-fetch-site": "same-origin" },
});
const page = async (path) => (await fetch(base + path, { headers: { cookie } })).text();
const main = (html) => html.slice(html.indexOf("<main"), html.indexOf("</main>"));
const open = async (path) => mountDom(main(await page(path)));
const formData = (win, form) => Object.fromEntries(new win.FormData(form));

test("체크할 수 있는 줄 = 청구 대기함이 주는 항목. 청구된 줄은 읽기 전용", async () => {
  const pid = project("한장");
  const a = session(pid), b = session(pid), canceled = session(pid, { status: "취소" });
  const mix = session(pid, { session_type: "믹싱" });
  const [t] = D.createTasks(U, pid, { task_type: "Mixing", song_title: "월광" });
  bill([{ kind: "session", id: a.id, description: "녹음", amount: "300000" }]);
  const { doc } = await open(`/projects/${pid}`);
  assert.deepEqual([...doc.querySelectorAll("[data-sheet-item]")].map((x) => x.value).sort(), [`s${b.id}`, `t${t.id}`].sort());
  const done = doc.getElementById(`sess-${a.id}`);
  assert.equal(done.tagName, "DIV", "펼쳐서 고칠 수 없다");
  assert.match(done.textContent, /₩300,000\s*청구됨/);
  assert.match(doc.getElementById(`sess-${canceled.id}`).textContent, /취소/);
  assert.ok(doc.getElementById(`sess-${mix.id}`), "믹싱 세션도 줄은 보인다");
  assert.ok(doc.querySelector(`a[href^="/invoices/"][href*="return=%2Fprojects%2F${pid}"]`), "청구서에서 이 화면으로 돌아온다");
  assert.ok(!doc.querySelector('a[href*="?tab="]'), "탭이 없다");
});

test("내부 지원 프로젝트는 고를 것도 청구 단추도 없다", async () => {
  const pid = project("내부", "x");
  session(pid);
  const { doc } = await open(`/projects/${pid}`);
  assert.equal(doc.querySelectorAll("[data-sheet-item], [data-bill-form]").length, 0);
  assert.doesNotMatch(doc.querySelector(".sheet").textContent, /미청구|청구 안 함/);
});

test("믹싱 세션만 있고 작업이 없으면 그 자리에서 알린다", async () => {
  const pid = project("작업없음");
  session(pid, { session_type: "믹싱" });
  assert.match(await page(`/projects/${pid}`), /작업을 추가해야 청구할 수 있습니다/);
});

test("청구서 만들기: 안 고르면 지난 미청구 전부(예정 제외), 고르면 고른 것만", async () => {
  const pid = project("모두");
  const past = session(pid), future = session(pid, { session_date: "2099-01-01" });
  const { win, doc } = await open(`/projects/${pid}`);
  const form = doc.querySelector("[data-bill-form]");
  assert.equal(form.dataset.all, `s${past.id}`);
  assert.ok(doc.querySelector(`[value="s${future.id}"]`).hasAttribute("data-confirm-pending"), "아직 안 된 날짜는 한 번 묻는다");
  const box = doc.querySelector(`[value="s${past.id}"]`);
  box.checked = true;
  fire(win, box, "change");
  assert.match(form.textContent, /1건 선택/);
  assert.equal(new win.FormData(form).get("items"), `s${past.id}`, "떨어져 있는 체크박스도 폼에 실린다");
  const compose = await page(`/invoices/new?items=s${past.id}&return=${encodeURIComponent(`/projects/${pid}`)}`);
  assert.match(compose, new RegExp(`name="return" value="/projects/${pid}"`));
  assert.match(compose, new RegExp(`href="/projects/${pid}"[^>]*>`));
  assert.doesNotMatch(await page(`/invoices/new?items=s${past.id}&return=${encodeURIComponent("//evil.test")}`), /evil/);
});

test("입력 상자: 이름을 묻지 않고 이 프로젝트에 추가, 돌아오면 새 줄 표시 + 같은 종류로 이어 쓰기", async () => {
  const pid = project("이어쓰기");
  const { win, doc } = await open(`/projects/${pid}`);
  const form = doc.querySelector("[data-composer]");
  assert.equal(formData(win, form).project_id, String(pid));
  assert.ok(!form.querySelector('[name="project_title"], [name="artist"]'));
  const task = form.querySelector('input[name="kind"][value="task"]');
  task.checked = true;
  fire(win, task, "change");
  form.querySelector('[name="song_title"]').value = "하나\n둘";
  const res = await send("/new", formData(win, form));
  const to = res.headers.get("location");
  assert.match(to, new RegExp(`^/projects/${pid}\\?made=t\\d+,t\\d+&`));
  const back = (await open(to)).doc;
  assert.equal(back.querySelectorAll(".sheet-made").length, 2);
  assert.equal(back.querySelector('input[name="kind"]:checked').value, "task");
  assert.ok(back.querySelector('[data-composer-kind="session"]').disabled);
});

test("작업을 추가하면 다음 곡을 이어 적는다: 종류·담당·단가를 이어받고 커서는 곡명 칸", async () => {
  const pid = project("다음 곡");
  const ext = d.prepare("INSERT INTO project_managers (name, active) VALUES ('이어외주', 1)").run().lastInsertRowid;
  const res = await send("/new", { kind: "task", project_id: String(pid), return: "/", task_type: "Mastering", engineer_id: String(ext), worker_rate: "150,000", song_title: "첫 곡" });
  const { win, doc } = await open(res.headers.get("location"));
  const form = doc.querySelector("[data-composer]");
  assert.ok(form.querySelector("[data-composer-songs]").hasAttribute("autofocus"));
  const sent = formData(win, form);
  assert.deepEqual([sent.project_id, sent.task_type, sent.engineer_id, sent.worker_rate, sent.song_title], [String(pid), "Mastering", String(ext), "150,000", ""]);
  assert.equal((await open(`/projects/${pid}`)).doc.querySelector("[autofocus]"), null, "그냥 열면 커서를 뺏지 않는다");
});

test("세션 수정 칸을 그대로 저장해도 아무것도 안 바뀐다(자정 넘김·종일·장소 미지정)", async () => {
  const pid = project("그대로");
  const rows = [
    session(pid, { start_time: "22:00", end_time: "02:00", memo: "심야", director_name: "박디렉" }),
    session(pid, { all_day: "1", session_date: "2026-05-01", end_date: "2026-05-03" }),
    session(pid, { start_time: "06:00", end_time: "23:30" }),
  ];
  const snap = (id) => JSON.stringify([d.prepare("SELECT * FROM sessions WHERE id=?").get(id), D.listSessionEngineers(id).map((e) => e.id), D.listSessionDirectors(id).map((x) => x.id)]);
  for (const s of rows) {
    const before = snap(s.id);
    const { win, doc } = await open(`/projects/${pid}?tab=sessions&open=${s.id}`);
    assert.ok(doc.getElementById(`sess-${s.id}`).open, "옛 주소도 그 줄을 펼친다");
    const form = doc.querySelector(`form[action="/sessions/${s.id}"]`);
    const res = await send(`/sessions/${s.id}`, new win.FormData(form));
    assert.equal(res.status, 302, await res.text());
    assert.equal(snap(s.id), before);
  }
});

test("작업 수정: '같은 곡 함께'를 켜면 미청구 작업만 이름이 바뀐다", async () => {
  const pid = project("곡이름");
  const [a] = D.createTasks(U, pid, { task_type: "Mixing", song_title: "가제" });
  const [b] = D.createTasks(U, pid, { task_type: "Mastering", song_title: "가제" });
  const [c] = D.createTasks(U, pid, { task_type: "Mixing", song_title: "가제" });
  bill([{ kind: "task", id: c.id, description: "믹싱", amount: "100000" }]);
  const { win, doc } = await open(`/projects/${pid}?tab=tracks&expand=${a.id}`);
  assert.ok(doc.getElementById(`task-${a.id}`).open);
  const form = doc.getElementById(`task-form-${a.id}`);
  assert.match(form.textContent, /같은 곡 2건/);
  form.querySelector('[name="song_title"]').value = "본제목";
  const name = (t) => d.prepare("SELECT song_title FROM track_tasks WHERE id=?").get(t.id).song_title;
  await send(`/projects/tasks/${a.id}`, formData(win, form));
  assert.deepEqual([a, b, c].map(name), ["본제목", "본제목", "가제"]);
  await send(`/projects/tasks/${a.id}`, { ...formData(win, form), song_title: "혼자", song_all: "" });
  assert.deepEqual([a, b].map(name), ["혼자", "본제목"]);
});

test("청구 끝난 줄이 많으면 접는다 — 남은 일이 먼저 보인다", async () => {
  const pid = project("긴것");
  const old = Array.from({ length: 5 }, () => session(pid));
  const left = session(pid);
  bill(old.map((s) => ({ kind: "session", id: s.id, description: "녹음", amount: "1000" })));
  const { doc } = await open(`/projects/${pid}`);
  const fold = doc.querySelector(".sheet-fold").parentElement;
  assert.ok(!fold.open);
  assert.ok(old.every((s) => fold.contains(doc.getElementById(`sess-${s.id}`))) && !fold.contains(doc.getElementById(`sess-${left.id}`)));
});

test("정보 수정: ?edit=1과 옛 /edit 주소, 저장하면 한 장으로 돌아온다", async () => {
  const pid = project("정보");
  assert.match(await page(`/projects/${pid}/edit`), /name="title" value="정보"|value="정보"/);
  assert.match(await page(`/projects/${pid}?edit=1`), new RegExp(`href="/projects/${pid}"`));
});
