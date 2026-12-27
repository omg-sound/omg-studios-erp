"use strict";

// 입력 상자(개편 10단계): 화면은 새로 그리되 저장 규칙은 /new 하나를 쓴다 — 여기서 잠그는 것은 상자 고유의 배선.
process.env.NODE_ENV = "test";
process.env.DEV_LOGIN = "1";
process.env.PORT = String(4900 + (process.pid % 90));
const { tempDbPath, cleanupDb } = require("./helpers");
process.env.DB_PATH = tempDbPath();

const test = require("node:test");
const assert = require("node:assert");
const { mountDom, fire } = require("./helpers-dom");
const { db, init } = require("../src/db");
init();
const uid = db().prepare("INSERT INTO users (email, role, name, active) VALUES ('cp@t.t','chief','상자치프',1)").run().lastInsertRowid;
const me = Number(db().prepare("INSERT INTO project_managers (name, user_id) VALUES ('상자치프', ?)").run(uid).lastInsertRowid);
const vendor = Number(db().prepare("INSERT INTO project_managers (name) VALUES ('외주기사')").run().lastInsertRowid);
const { composer } = require("../src/views.composer");
const { listProjectManagers, listRooms } = require("../src/data");
const { todayYmd } = require("../src/lib/date");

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
  cleanupDb(process.env.DB_PATH, db());
});
const send = (path, fields) => fetch(base + path, {
  method: "POST", redirect: "manual", body: new URLSearchParams(fields),
  headers: { cookie: cookie || "", "content-type": "application/x-www-form-urlencoded", origin: base, "sec-fetch-site": "same-origin" },
});
const page = async (path) => (await fetch(base + path, { headers: { cookie } })).text();
const mount = () => mountDom(composer({ managers: listProjectManagers(), rooms: listRooms({ bookableOnly: true }), me }));
const sent = (win, doc) => new win.FormData(doc.querySelector("[data-composer]"));
const pickKind = (win, doc, kind) => { const r = doc.querySelector(`input[name="kind"][value="${kind}"]`); r.checked = true; fire(win, r, "change"); };

test("세션/작업 중 고른 쪽 칸만 제출된다", () => {
  const { win, doc } = mount();
  let f = sent(win, doc);
  assert.equal(f.get("kind"), "session");
  assert.ok(f.has("session_date") && f.has("room_id") && f.has("engineer_ids"));
  assert.ok(!f.has("task_type") && !f.has("engineer_id"), "작업 칸은 안 나간다");
  assert.equal(f.get("booker_id"), String(me), "예약 담당자 = 나");
  pickKind(win, doc, "task");
  f = sent(win, doc);
  assert.ok(f.has("task_type") && !f.has("session_date") && !f.has("override_conflict"));
  assert.equal(f.get("engineer_id"), String(me), "작업 담당 기본값 = 나");
});

test("외주를 고르면 지급단가 칸이 바로 나온다(작업)", () => {
  const { win, doc } = mount();
  const sel = doc.querySelector('select[name="engineer_id"]');
  const rate = doc.querySelector("[data-worker-rate]");
  assert.ok(rate.classList.contains("hidden"));
  sel.value = String(vendor); fire(win, sel, "change");
  assert.ok(!rate.classList.contains("hidden"));
});

test("예약 날짜: 12월에 '1/15'를 치면 내년 1월", () => {
  const { win, doc } = mountDom(composer({ managers: [], rooms: [], me: null }).split(todayYmd()).join("2026-12-27"));
  const hid = doc.querySelector("[data-session-date]");
  const inp = hid.closest("[data-date-combo]").querySelector("[data-date-input]");
  const type = (v) => { inp.focus(); inp.value = v; fire(win, inp, "input"); inp.dispatchEvent(new win.KeyboardEvent("keydown", { key: "Enter", bubbles: true })); };
  type("1/15");
  assert.equal(hid.value, "2027-01-15");
  type("12/20");
  assert.equal(hid.value, "2026-12-20", "가까운 지난 날은 그대로");
  type("2026-01-15");
  assert.equal(hid.value, "2026-01-15", "연도를 적으면 그대로");
});

test("종일이면 종료 날짜가 보인다", () => {
  const { win, doc } = mount();
  const end = doc.querySelector("[data-composer-end]");
  assert.equal(end.hidden, true);
  const all = doc.querySelector("[data-all-day]"); all.checked = true; fire(win, all, "change");
  assert.equal(end.hidden, false);
});

test("Enter의 기본 단추는 '추가' — 같은 이름 패널의 단추가 앞서지 않는다", () => {
  const html = composer({ managers: [], rooms: [], me: null });
  assert.ok((/<button(?![^>]*type="button")[^>]*>/.exec(html) || [""])[0].includes("data-composer-submit"));
});

test("추가하면 오늘로 돌아와 무엇이 생겼는지 보인다(세션·작업 여러 개)", async () => {
  const s = await send("/new", { kind: "session", return: "/", project_title: "상자 세션", artist: "상자가수", session_date: "2027-03-05", start_time: "14:00", custom_hours: "2", duration_mode: "custom", session_type: "녹음", booker_id: String(me) });
  assert.match(s.headers.get("location"), /^\/\?made=s\d+&flash=added/);
  const row = db().prepare("SELECT s.*, p.artist FROM sessions s JOIN projects p ON p.id = s.project_id WHERE p.title = '상자 세션'").get();
  assert.deepEqual([row.end_time, row.booker_id, row.artist], ["16:00", me, "상자가수"]);
  assert.match(await page(s.headers.get("location")), /data-made>[\s\S]*상자 세션[\s\S]*3월 5일 \(금\) 14:00–16:00/);
  const t = await send("/new", { kind: "task", return: "/", project_title: "상자 작업", task_type: "Mixing", song_title: "하나\n둘" });
  assert.match(t.headers.get("location"), /^\/\?made=t\d+,t\d+&flash=added/);
  assert.match(await page(t.headers.get("location")), /data-made>[\s\S]*상자 작업[\s\S]*하나, 둘/);
});

test("곡명 칸 Enter = 추가, Shift+Enter·한글 조합 중은 그대로", () => {
  const { win, doc } = mount();
  const form = doc.querySelector("[data-composer]");
  const by = [];
  form.requestSubmit = (b) => by.push(b.textContent);
  pickKind(win, doc, "task");
  const songs = doc.querySelector("[data-composer-songs]");
  const key = (o) => songs.dispatchEvent(new win.KeyboardEvent("keydown", { key: "Enter", bubbles: true, ...o }));
  key({ shiftKey: true }); key({ isComposing: true });
  assert.deepEqual(by, []);
  key({});
  assert.deepEqual(by, ["추가"], "등록 창의 단추가 아니라 '추가'");
});

test("모르는 made 값은 조용히 무시한다", async () => {
  for (const v of ["s999999", "t1,x", "<script>", ""]) assert.doesNotMatch(await page(`/?made=${encodeURIComponent(v)}`), /data-made>/);
});
