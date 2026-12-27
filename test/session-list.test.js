"use strict";

// ── 일정 목록(docs/redesign/10-one-sheet.md §7-1) ──
// 잠그는 계약: 검색은 전체 세션에서 찾은 뒤 개수를 자른다 · 날짜순 한 줄씩 · 누르면 그 세션이 펼쳐진 프로젝트로 ·
//             취소는 지난·검색 목록에 남는다 · 캘린더 창에 장소가 보인다
process.env.NODE_ENV = "test";
process.env.DEV_LOGIN = "1";
process.env.PORT = String(4900 + (process.pid % 90));
const { tempDbPath, cleanupDb } = require("./helpers");
process.env.DB_PATH = tempDbPath();
const test = require("node:test");
const assert = require("node:assert/strict");
const { init, db } = require("../src/db");
const { todayYmd } = require("../src/lib/date");
init();
const server = require("../src/server");
const D = db();
D.prepare("INSERT INTO users (email, role, name, active) VALUES ('sl@t.t','chief','목록치프',1)").run();
let base, cookie;

const day = (n) => new Date(Date.parse(`${todayYmd()}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const project = (title, artist = null) => Number(D.prepare("INSERT INTO projects (title, artist, project_type) VALUES (?, ?, 'session')").run(title, artist).lastInsertRowid);
const session = (pid, date, extra = {}) => {
  const s = { session_type: "녹음", status: "예정", location: null, location_label: null, start_time: "13:00", end_time: "17:00", ...extra };
  return Number(D.prepare("INSERT INTO sessions (project_id, session_date, session_type, status, location, location_label, start_time, end_time) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .run(pid, date, s.session_type, s.status, s.location, s.location_label, s.start_time, s.end_time).lastInsertRowid);
};
const get = async (p) => (await fetch(base + encodeURI(p), { headers: { cookie } })).text().then((h) => (h.includes("<main") ? h.slice(h.indexOf("<main"), h.indexOf("</main>")) : h));

test.before(async () => {
  await new Promise((r) => (server.listening ? r() : server.once("listening", r)));
  base = `http://127.0.0.1:${server.address().port}`;
  const r = await fetch(base + "/dev-login", { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded", origin: base, "sec-fetch-site": "same-origin" }, body: "as=chief" });
  cookie = r.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
});
test.after(() => { server.close(); cleanupDb(process.env.DB_PATH, D); });

test("🔒 검색은 전체 세션에서 찾는다(오래된 것·먼 예정·취소 포함)", async () => {
  const busy = project("바쁜 프로젝트"), old = project("숨은 공연", "루나");
  for (let i = 1; i <= 120; i++) session(busy, day(-i));
  for (let i = 1; i <= 60; i++) session(busy, day(i));
  const past = session(old, day(-300)), far = session(old, day(200)), canceled = session(old, day(-301), { status: "취소" });
  const html = await get("/sessions?view=list&q=숨은");
  for (const id of [past, far, canceled]) assert.match(html, new RegExp(`open=${id}#sess-${id}"`));
  assert.ok(!html.includes("바쁜 프로젝트</"), "안 맞는 것은 없다");
  assert.match(await get("/sessions?view=list&q=루나"), new RegExp(`open=${past}#`), "아티스트로도");
});

test("검색: 두 번째 엔지니어·장소로도 찾는다", async () => {
  const pid = project("찾기");
  const s = session(pid, day(-400), { session_type: "공연", location: "서울 송파구 올림픽로", location_label: "잠실실내체육관" });
  const eng = ["첫째", "둘째엔지니어"].map((n) => Number(D.prepare("INSERT INTO project_managers (name) VALUES (?)").run(n).lastInsertRowid));
  for (const e of eng) D.prepare("INSERT INTO session_engineers (session_id, manager_id) VALUES (?, ?)").run(s, e);
  assert.match(await get("/sessions?view=list&q=둘째엔지니어"), new RegExp(`open=${s}#`));
  const html = await get("/sessions?view=list&q=잠실");
  assert.match(html, /잠실실내체육관/);
  assert.match(html, /첫째, 둘째엔지니어|둘째엔지니어, 첫째/, "배정된 사람을 모두 보인다");
});

test("목록: 다가오는 일정은 가까운 날부터, 지난 일정은 최근부터 · 편집 폼 없음 · 잘리면 더 보기", async () => {
  const pid = project("순서");
  const a = session(pid, day(1), { start_time: "09:00" }), b = session(pid, day(2)), gone = session(pid, day(1), { status: "취소" });
  const up = await get("/sessions?view=list");
  assert.ok(up.indexOf(`open=${a}#`) > 0 && up.indexOf(`open=${a}#`) < up.indexOf(`open=${b}#`));
  assert.ok(!up.includes(`open=${gone}#`), "다가오는 일정에 취소는 없다");
  assert.doesNotMatch(up, /data-session-form/);
  const past = await get("/sessions?view=list&stab=past");
  assert.match(past, /더 보기 — 100 \/ 12\d/);
  const more = await get("/sessions?view=list&stab=past&limit=300");
  assert.doesNotMatch(more, /더 보기/);
});

test("캘린더 창: 장소가 보이고, 열기는 그 세션으로 간다", async () => {
  const pid = project("창");
  const s = session(pid, day(3), { session_type: "공연", location: "서울 송파구", location_label: "올림픽홀" });
  const html = await get(`/sessions/${s}/card`);
  assert.match(html, /올림픽홀/);
  assert.match(html, new RegExp(`href="/projects/${pid}\\?tab=sessions&amp;open=${s}#sess-${s}"`));
  const room = Number(D.prepare("INSERT INTO rooms (name) VALUES ('Studio Z')").run().lastInsertRowid);
  const r = session(pid, day(4));
  D.prepare("UPDATE sessions SET room_id = ? WHERE id = ?").run(room, r);
  assert.match(await get(`/sessions/${r}/card`), /Studio Z/);
});
