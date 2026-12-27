"use strict";

// ── 개편 7단계: 캘린더 확인 (docs/redesign/07-calendar-check.md) ──
// 잠그는 계약:
//  · 조회 실패를 삭제로 보지 않는다(삭제 = 404·410·cancelled만). 실패하면 이전 결과를 지우지 않는다
//  · 저장이 구글에서 바꾼 시간·삭제를 말없이 덮어쓰지 않는다
//  · 적용은 화면에서 본 값과 지금 구글 값이 같을 때만. 겹침 검사·청구 잠금은 세션 수정과 같다
process.env.NODE_ENV = "test";
process.env.DEV_LOGIN = "1";
process.env.PORT = String(6100 + (process.pid % 200));
const { tempDbPath, cleanupDb } = require("./helpers");
process.env.DB_PATH = tempDbPath();

const test = require("node:test");
const assert = require("node:assert");
const { db, init } = require("../src/db");
init();
const { config } = require("../src/config");
const { google } = require("googleapis");
const calendar = require("../src/calendar");
const check = require("../src/calendar-check");
const { syncSessionEvent, calFlash } = require("../src/routes/sessions.routes");
const D = require("../src/data");
const { timesLabel } = require("../src/views.calendar-check");

const d = db();
const MAIN = "main@cal", ROOM = "room@cal", TODAY = "2026-12-27";
let server = null;
const fail = new Set(); // 여기 넣은 구글 작업은 500
const orig = { configured: config.googleConfigured, cal: google.calendar };
test.beforeEach(() => fail.clear());
test.after(() => { config.googleConfigured = orig.configured; google.calendar = orig.cal; if (server) server.close(); cleanupDb(process.env.DB_PATH, d); });

// 가짜 구글: 캘린더별 일정 저장소.
const store = { [MAIN]: new Map(), [ROOM]: new Map() };
const calls = [];
const err = (code) => Object.assign(new Error("e" + code), { code });
let newId = 0;
const guard = (op) => { calls.push(op); if (fail.has(op)) throw err(500); };
const fake = { events: {
  list: async ({ calendarId, timeMin, timeMax, showDeleted, pageToken }) => {
    guard("list");
    assert.ok(showDeleted);
    const all = [...store[calendarId].values()].filter((e) => {
      const s = e.start.dateTime || `${e.start.date}T00:00:00+09:00`;
      return Date.parse(s) >= Date.parse(timeMin) && Date.parse(s) < Date.parse(timeMax);
    });
    const i = Number(pageToken) || 0; // 한 쪽에 하나씩 — 끝까지 읽는지 본다
    return { data: { items: all.slice(i, i + 1), nextPageToken: i + 1 < all.length ? String(i + 1) : undefined } };
  },
  get: async ({ calendarId, eventId }) => { guard("get"); const e = store[calendarId].get(eventId); if (!e) throw err(404); return { data: e }; },
  insert: async ({ calendarId, requestBody }) => { guard("insert"); const id = `new-${++newId}`; store[calendarId].set(id, { id, status: "confirmed", ...requestBody }); return { data: { id } }; },
  patch: async ({ calendarId, eventId, requestBody }) => {
    guard("patch");
    const e = store[calendarId].get(eventId); if (!e) throw err(404);
    const merge = (a, b) => Object.fromEntries(Object.entries({ ...a, ...b }).filter(([, v]) => v !== null));
    Object.assign(e, requestBody, requestBody.start ? { start: merge(e.start, requestBody.start), end: merge(e.end, requestBody.end) } : {});
    return { data: e };
  },
  move: async ({ calendarId, eventId, destination }) => { guard("move"); const e = store[calendarId].get(eventId); store[destination].set(eventId, { ...e }); e.status = "cancelled"; return { data: {} }; },
} };
config.googleConfigured = true;
require("../src/drive").saveRefreshToken("test-refresh");
calendar.setStudioCalendarId(MAIN);
google.calendar = () => fake;

const row = (id) => d.prepare("SELECT * FROM sessions WHERE id = ?").get(id);
const pid = Number(d.prepare("INSERT INTO projects (title, project_type, artist) VALUES ('확인','session','루나')").run().lastInsertRowid);
const rooms = d.prepare("SELECT id FROM rooms ORDER BY id").all().map((r) => r.id);
const at = (date, start, end) => calendar.eventTimes(date, start, end);
/** ERP 세션 + 같은 시간의 구글 일정. sent=false면 이 기능 이전 세션. */
async function linked(date, start = "14:00", end = "18:00", { sent = true, room = rooms[0] } = {}) {
  const id = Number(d.prepare("INSERT INTO sessions (project_id, session_type, session_date, start_time, end_time, room_id) VALUES (?, '녹음', ?, ?, ?, ?)").run(pid, date, start, end, room).lastInsertRowid);
  assert.deepEqual(await syncSessionEvent(null, row(id)), { synced: true });
  if (!sent) d.prepare("UPDATE sessions SET gcal_sent = NULL WHERE id = ?").run(id);
  return id;
}
const ev = (id) => store[row(id).gcal_calendar_id].get(row(id).gcal_event_id);
const setG = (id, times) => Object.assign(ev(id), times);
const kindOf = (id) => { const p = check.pending().find((x) => x.session.id === id); return p ? p.kind : null; };
const run = () => check.run({ today: TODAY });
const key = (id) => calendar.timesKey(ev(id));

test("시간 비교 문자열: 종일·여러 날·야간·다른 시간대, 세션 칸으로 되돌리기", () => {
  const k = calendar.sessionTimesKey, back = calendar.sessionTimesFromKey;
  const same = (s) => assert.deepEqual(back(k(s)), s);
  same({ session_date: "2027-01-05", all_day: 0, end_date: null, start_time: "14:00", end_time: "18:00" });
  same({ session_date: "2026-12-31", all_day: 0, end_date: null, start_time: "22:00", end_time: "03:00" });
  same({ session_date: "2026-12-31", all_day: 1, end_date: null, start_time: null, end_time: null });
  same({ session_date: "2026-12-30", all_day: 1, end_date: "2027-01-02", start_time: null, end_time: null });
  assert.equal(calendar.timesKey({ start: { dateTime: "2027-01-05T05:00:00Z" }, end: { dateTime: "2027-01-05T01:00:00-08:00" } }), k({ session_date: "2027-01-05", start_time: "14:00", end_time: "18:00" }), "UTC·미국 시간도 한국 시간으로");
  assert.equal(back("T|2027-01-05T14:00|2027-01-06T14:00"), null, "24시간은 ERP가 표현할 수 없다");
  assert.equal(back("T|2027-01-05T14:00|2027-01-05T14:00"), null);
  assert.equal(back("gone"), null);
  assert.equal(timesLabel("T|2027-01-05T14:00|2027-01-05T18:00"), "1월 5일(화) 14:00–18:00");
  assert.equal(timesLabel("T|2026-12-31T22:00|2027-01-01T03:00"), "12월 31일(목) 22:00–1월 1일(금) 03:00");
  assert.equal(timesLabel("D|2026-12-30|2027-01-03"), "12월 30일(수) – 1월 2일(토) 종일");
});

test("판정: 같음 · 구글에서 바꿈 · 전송 안 됨 · 기록 없음 · 삭제", () => {
  const c = check.classify;
  assert.equal(c({ erpKey: "a", sentKey: "a", googleKey: "a" }), null);
  assert.equal(c({ erpKey: "a", sentKey: "a", googleKey: "b" }), "edited");
  assert.equal(c({ erpKey: "b", sentKey: "a", googleKey: "a" }), "unsent");
  assert.equal(c({ erpKey: "a", googleKey: "b" }), "unknown");
  assert.equal(c({ erpKey: "a", sentKey: "a", gone: true }), "deleted");
  assert.equal(c({ erpKey: "a", sentKey: "a", googleKey: null }), null, "읽을 수 없는 시간으로는 판단하지 않는다");
});

test("찾기: 이동·삭제·기간 밖 이동·종일 전환을 찾고, 같으면 기준값을 채운다", async () => {
  const [same, moved, cancelled, missing, far, allDay] = [
    await linked("2027-01-02", "10:00", "12:00", { sent: false }), await linked("2027-01-03"), await linked("2027-01-04"),
    await linked("2027-01-05"), await linked("2027-01-06"), await linked("2027-01-07"),
  ];
  setG(moved, at("2027-01-03", "15:00", "19:00"));
  ev(cancelled).status = "cancelled";
  store[MAIN].delete(row(missing).gcal_event_id);
  setG(far, at("2028-05-01", "14:00", "18:00"));
  setG(allDay, { start: { date: "2027-01-07" }, end: { date: "2027-01-08" } });
  const r = await run();
  assert.equal(r.error, "");
  assert.deepEqual([same, moved, cancelled, missing, far, allDay].map(kindOf), [null, "edited", "deleted", "deleted", "edited", "edited"]);
  assert.equal(row(same).gcal_sent, calendar.sessionTimesKey(row(same)), "이 기능 이전 세션도 기준값이 생긴다");
  d.prepare("UPDATE sessions SET status = '취소' WHERE id = ?").run(moved);
  assert.equal(kindOf(moved), null, "취소된 세션은 대상이 아니다");
});

test("🔒 조회 실패는 삭제가 아니다 — 이전 결과도 지우지 않는다", async () => {
  const a = await linked("2027-01-10"), b = await linked("2027-01-11");
  setG(a, at("2027-01-10", "15:00", "19:00"));
  await run();
  assert.equal(kindOf(a), "edited");
  fail.add("list");
  let r = await run();
  assert.match(r.error, /읽지 못했습니다/);
  assert.equal(kindOf(a), "edited", "목록 실패: 이전 결과 유지");
  assert.equal(kindOf(b), null, "목록 실패를 삭제로 보지 않는다");
  fail.clear(); fail.add("get");
  store[MAIN].delete(row(b).gcal_event_id); // 목록에 없음 → 개별 조회가 500
  r = await run();
  assert.equal(kindOf(b), null, "개별 조회 실패도 삭제가 아니다");
  assert.match(r.error, /읽지 못했습니다/);
  fail.clear();
  await run();
  assert.equal(kindOf(b), "deleted");
});

test("확인이 도는 동안 저장된 세션은 옛 조회 결과로 덮지 않는다", async () => {
  const a = await linked("2027-01-20");
  setG(a, at("2027-01-20", "15:00", "19:00"));
  const p = run();
  check.resolve(a); // 도는 중에 맞춰짐
  await p;
  assert.equal(kindOf(a), null);
});

test("다른 연결 캘린더로 옮긴 일정: 삭제로 보지 않고 있는 곳을 고쳐 적는다", async () => {
  d.prepare("UPDATE rooms SET gcal_calendar_id = ? WHERE id = ?").run(ROOM, rooms[1]);
  const a = await linked("2027-01-12");
  await fake.events.move({ calendarId: MAIN, eventId: row(a).gcal_event_id, destination: ROOM });
  await run();
  assert.equal(kindOf(a), null);
  assert.equal(row(a).gcal_calendar_id, ROOM);
});

test("🔒 저장: 시간을 안 고쳤으면 구글 시간 유지, 고쳤으면 덮고 알림, 지운 일정은 되살리지 않음", async () => {
  const a = await linked("2027-01-13");
  const before = calendar.sessionTimesKey(row(a));
  setG(a, at("2027-01-13", "15:00", "19:00"));
  const g = key(a);
  d.prepare("UPDATE sessions SET memo = '메모만' WHERE id = ?").run(a);
  let r = await syncSessionEvent(null, row(a), { prevKey: before });
  assert.deepEqual(r, { synced: true, kept: true });
  assert.equal(key(a), g, "구글 시간 그대로");
  assert.match(ev(a).description, /메모만/, "나머지는 반영");
  assert.equal(kindOf(a), "edited", "다음 확인을 기다리지 않고 목록에 남는다");
  assert.equal(calFlash(r, "saved"), "saved_cal_kept");

  d.prepare("UPDATE sessions SET start_time = '16:00', end_time = '20:00' WHERE id = ?").run(a);
  r = await syncSessionEvent(null, row(a), { prevKey: before });
  assert.deepEqual(r, { synced: true, overwrote: g }, "덮은 값을 알려 준다");
  assert.equal(key(a), calendar.sessionTimesKey(row(a)));
  assert.equal(kindOf(a), null);

  ev(a).status = "cancelled";
  calls.length = 0;
  r = await syncSessionEvent(null, row(a), { prevKey: before });
  assert.equal(r.gone, true);
  assert.ok(!calls.includes("insert") && !calls.includes("patch"));
  assert.equal(kindOf(a), "deleted");
  assert.equal(calFlash(r, "saved"), "saved_cal_gone");
});

test("저장: 앞선 전송이 실패했던 세션은 메모만 저장해도 시간이 전송된다 · 기록 없는 세션은 거짓 알림 없음 · 읽기 실패면 보내지 않음", async () => {
  const a = await linked("2027-01-14");
  d.prepare("UPDATE sessions SET start_time = '15:00' WHERE id = ?").run(a);
  fail.add("patch");
  assert.equal((await syncSessionEvent(null, row(a), {})).synced, false);
  fail.clear();
  await run();
  assert.equal(kindOf(a), "unsent");
  const now = calendar.sessionTimesKey(row(a));
  assert.deepEqual(await syncSessionEvent(null, row(a), { prevKey: now }), { synced: true });
  assert.equal(key(a), now);

  const b = await linked("2027-01-15", "14:00", "18:00", { sent: false });
  const prev = calendar.sessionTimesKey(row(b));
  d.prepare("UPDATE sessions SET start_time = '15:00' WHERE id = ?").run(b);
  assert.deepEqual(await syncSessionEvent(null, row(b), { prevKey: prev }), { synced: true }, "구글이 고치기 전 값이면 덮은 게 없다");

  fail.add("get"); calls.length = 0;
  assert.equal((await syncSessionEvent(null, row(b), {})).synced, false);
  assert.ok(!calls.includes("patch"), "구글 값을 모르면 덮어쓰지 않는다");
  fail.clear();
});

test("라우트: 적용·겹침 확인·되돌리기·취소·다시 올리기·청구 잠금·그사이 변경", async () => {
  d.prepare("INSERT INTO users (email, role, name, active) VALUES ('check-chief@t.t','chief','확인치프',1)").run();
  server = require("../src/server");
  await new Promise((res) => (server.listening ? res() : server.once("listening", res)));
  const base = `http://127.0.0.1:${process.env.PORT}`;
  assert.equal((await fetch(base + "/sessions/calendar-check", { redirect: "manual" })).status, 302, "로그인 필요");
  const login = await fetch(base + "/dev-login", { method: "POST", redirect: "manual", headers: { "Content-Type": "application/x-www-form-urlencoded", Origin: base }, body: "as=chief" });
  const cookie = (login.headers.getSetCookie() || []).map((c) => c.split(";")[0]).join("; ");
  const post = async (path, body = {}) => {
    const r = await fetch(base + path, { method: "POST", redirect: "manual", headers: { cookie, Origin: base, "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body) });
    assert.equal(r.status, 302, path);
    return decodeURIComponent(r.headers.get("location"));
  };
  const get = async (path) => (await fetch(base + path, { headers: { cookie } })).text();

  const a = await linked("2027-02-01"), blocker = await linked("2027-02-01", "19:00", "21:00");
  setG(a, at("2027-02-01", "16:00", "20:00"));
  await run();
  const seen = key(a);
  assert.match(await get("/sessions"), /data-calendar-check/);
  assert.match(await get("/"), /data-calendar-check/);
  assert.match(await get("/sessions/calendar-check"), /2월 1일\(월\) 16:00–20:00/);

  let loc = await post(`/sessions/${a}/calendar-apply`, { seen });
  assert.match(loc, new RegExp(`겹치는 세션.*conflict=${a}`));
  assert.equal(row(a).start_time, "14:00", "겹치면 바꾸지 않는다");
  assert.match(await get(`/sessions/calendar-check?conflict=${a}`), /겹쳐도 캘린더 시간으로 변경/);
  await post(`/sessions/${a}/calendar-apply`, { seen, override_conflict: "1" });
  assert.deepEqual([row(a).start_time, row(a).end_time, row(a).gcal_sent], ["16:00", "20:00", seen]);
  assert.equal(kindOf(a), null);
  assert.equal(row(blocker).start_time, "19:00");

  const b = await linked("2027-02-03");
  setG(b, at("2027-02-03", "15:00", "19:00"));
  await run();
  const old = key(b);
  setG(b, at("2027-02-03", "17:00", "19:00"));
  assert.match(await post(`/sessions/${b}/calendar-apply`, { seen: old }), /그사이/);
  assert.equal(row(b).start_time, "14:00", "본 값과 다르면 적용하지 않는다");
  await post(`/sessions/${b}/calendar-push`, { seen: key(b) });
  assert.equal(key(b), calendar.sessionTimesKey(row(b)), "ERP 시간으로 되돌림");

  const inv = await linked("2027-02-04");
  const payer = D.createCompany({ name: "확인청구처", biz_no: "123-45-67890" });
  D.createInvoice({ id: 1, role: "chief" }, { payerId: payer, issueDate: "2027-02-05", lines: [{ kind: "session", id: inv, amount: "300000" }] });
  setG(inv, at("2027-02-04", "14:00", "20:00"));
  await run();
  const html = await get("/sessions/calendar-check");
  assert.match(html, /청구된 세션이라/);
  assert.ok(!html.includes(`/sessions/${inv}/calendar-apply`));
  assert.match(await post(`/sessions/${inv}/calendar-apply`, { seen: key(inv) }), /이미 청구된/);
  assert.equal(row(inv).end_time, "18:00");

  const [c, e] = [await linked("2027-02-05"), await linked("2027-02-06")];
  ev(c).status = "cancelled"; ev(e).status = "cancelled";
  await run();
  calls.length = 0;
  await post(`/sessions/${c}/calendar-cancel`, { seen: "gone" });
  assert.equal(row(c).status, "취소");
  assert.ok(!calls.includes("insert"), "취소 기록을 구글에 새로 만들지 않는다");
  const oldId = row(e).gcal_event_id;
  await post(`/sessions/${e}/calendar-push`, { seen: "gone" });
  assert.notEqual(row(e).gcal_event_id, oldId);
  assert.equal(key(e), calendar.sessionTimesKey(row(e)));
  assert.equal(kindOf(e), null);

  // 세션 수정 화면 저장도 같은 보호를 지난다
  const f = await linked("2027-02-08");
  setG(f, at("2027-02-08", "15:00", "19:00"));
  const s = row(f);
  loc = await post(`/sessions/${f}`, { session_date: s.session_date, start_time: s.start_time, end_time: s.end_time, session_type: "녹음", room_id: String(s.room_id), memo: "변경" });
  assert.match(loc, /saved_cal_kept/);
  const g = await linked("2027-02-10");
  setG(g, at("2027-02-10", "15:00", "19:00"));
  const gs = row(g);
  loc = await post(`/sessions/${g}`, { session_date: gs.session_date, start_time: "13:00", end_time: "17:00", session_type: "녹음", room_id: String(gs.room_id) });
  assert.match(loc, /바꾼 2월 10일\(수\) 15:00–19:00을 ERP 시간으로 덮어썼습니다/);
  assert.equal(key(g), "T|2027-02-10T13:00|2027-02-10T17:00");
  // 재동기화도 덮어쓰지 않는다
  assert.match(await post("/settings/resync-calendar"), /그대로 둠/);
  assert.equal(key(f), "T|2027-02-08T15:00|2027-02-08T19:00");
});
