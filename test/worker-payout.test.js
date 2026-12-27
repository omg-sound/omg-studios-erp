"use strict";

// ── 외주 정산 화면(docs/redesign/10-one-sheet.md §7-3) ──
// 잠그는 계약: 고른 것만 지급, 안 고르면 화면에 보인 미지급 전부 · 이미 지급한 것의 날짜는 안 바뀐다 · 남의 항목은 못 바꾼다 ·
//             지급 취소는 취소만 한다 · 계좌번호는 목록에 없다 · 정보 수정·서류는 치프만
process.env.NODE_ENV = "test";
process.env.DEV_LOGIN = "1";
process.env.PORT = String(5000 + (process.pid % 90));
const { tempDbPath, cleanupDb } = require("./helpers");
process.env.DB_PATH = tempDbPath();
const test = require("node:test");
const assert = require("node:assert/strict");
const { mountDom, fire } = require("./helpers-dom");
const { init, db, encrypt } = require("../src/db");
const { withholding33 } = require("../src/lib/tax");
init();
const D = db();
for (const r of ["chief", "owner"]) D.prepare("INSERT INTO users (email, role, name, active) VALUES (?, ?, ?, 1)").run(`${r}@t.t`, r, r);
const server = require("../src/server");
let base;
const cookies = {};
const post = (as, path, body) => fetch(base + path, { method: "POST", redirect: "manual", body: new URLSearchParams(body), headers: { cookie: cookies[as] || "", origin: base, "sec-fetch-site": "same-origin" } });
const get = async (as, path) => (await fetch(base + path, { headers: { cookie: cookies[as] } })).text().then((h) => h.slice(h.indexOf("<main"), h.indexOf("</main>")));
test.before(async () => {
  await new Promise((r) => (server.listening ? r() : server.once("listening", r)));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const as of ["chief", "owner"]) cookies[as] = (await post("", "/dev-login", { as })).headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
});
test.after(() => { server.close(); cleanupDb(process.env.DB_PATH, D); });

const worker = (name) => Number(D.prepare("INSERT INTO project_managers (name, active, bank_name, account_number) VALUES (?, 1, '국민', ?)").run(name, encrypt("110-9876")).lastInsertRowid);
const project = (title) => Number(D.prepare("INSERT INTO projects (title) VALUES (?)").run(title).lastInsertRowid);
const task = (w, rate, paidDate = null) => Number(D.prepare(
  "INSERT INTO track_tasks (project_id, task_type, billing_type, quantity, unit_price, total_price, engineer_id, worker_rate, worker_paid, worker_paid_date, status) VALUES (?, 'Mixing', 'Fixed_Per_Track', 1, 0, 0, ?, ?, ?, ?, 'Pending')"
).run(project("정산곡"), w, rate, paidDate ? 1 : 0, paidDate).lastInsertRowid);
const session = (w, rate) => {
  const s = Number(D.prepare("INSERT INTO sessions (project_id, session_type, session_date, status) VALUES (?, '녹음', '2026-07-01', '예정')").run(project("정산세션")).lastInsertRowid);
  D.prepare("INSERT INTO session_engineers (session_id, manager_id, worker_rate) VALUES (?, ?, ?)").run(s, w, rate);
  return s;
};
const T = (id) => D.prepare("SELECT worker_paid AS p, worker_paid_date AS d FROM track_tasks WHERE id = ?").get(id);
const S = (id, w) => D.prepare("SELECT worker_paid AS p, worker_paid_date AS d FROM session_engineers WHERE session_id = ? AND manager_id = ?").get(id, w);

test("🔒 고른 것만 지급한다 — 지급일도 그날로, 나머지는 그대로", async () => {
  const w = worker("고르기"), a = task(w, 100000), b = task(w, 200000), s = session(w, 300000);
  const body = new URLSearchParams([["all", `t${a},t${b},s${s}`], ["items", `t${a}`], ["items", `s${s}`], ["paid_on", "2026-11-30"]]);
  const r = await post("owner", `/workers/${w}/payout-all`, body);
  assert.match(r.headers.get("location"), new RegExp(`^/workers/${w}\\?`));
  assert.deepEqual({ ...T(a) }, { p: 1, d: "2026-11-30" });
  assert.deepEqual({ ...S(s, w) }, { p: 1, d: "2026-11-30" });
  assert.deepEqual({ ...T(b) }, { p: 0, d: null });
});

test("🔒 안 고르면 화면에 보인 미지급 전부 — 그 뒤에 생긴 것과 이미 지급한 것은 건드리지 않는다", async () => {
  const w = worker("전부"), a = task(w, 0), s = session(w, 300000), old = task(w, 50000, "2026-05-02"), later = task(w, 70000);
  await post("chief", `/workers/${w}/payout-all`, { all: `t${a},s${s},t${old}`, paid_on: "2026-11-30" });
  assert.deepEqual([T(a).p, S(s, w).p, T(later).p], [1, 1, 0]);
  assert.equal(T(old).d, "2026-05-02", "이미 지급한 날짜 유지");
  await post("chief", `/workers/${w}/payout-all`, { paid_on: "2026-11-30" });
  assert.equal(T(later).p, 0, "무엇을 지급할지 안 오면 아무것도 지급하지 않는다");
});

test("🔒 다른 작업자의 항목은 바뀌지 않는다", async () => {
  const w = worker("나"), other = worker("남"), t = task(other, 100000), s = session(other, 100000);
  await post("chief", `/workers/${w}/payout-all`, { items: `t${t}`, all: `t${t},s${s}` });
  await post("chief", `/workers/${w}/payout-all`, { all: `t${t},s${s}` });
  assert.deepEqual([T(t).p, S(s, other).p], [0, 0]);
});

test("🔒 지급 취소는 취소만 한다 — 두 번 눌러도 다시 지급되지 않는다", async () => {
  const w = worker("취소"), t = task(w, 100000, "2026-05-02"), s = session(w, 100000);
  for (let i = 0; i < 2; i++) await post("chief", `/workers/${w}/payout/${t}`, {});
  await post("chief", `/workers/${w}/session-payout/${s}`, {});
  assert.deepEqual([T(t).p, T(t).d, S(s, w).p], [0, null, 0]);
});

test("화면: 미지급 줄·달별 지급·단가 없음, 계좌는 상세에만, 정보 수정은 치프만", async () => {
  const w = worker("화면"), a = task(w, 0), s = session(w, 300000);
  task(w, 50000, "2026-05-02"); task(w, 60000, "2026-06-02");
  const chief = await get("chief", `/workers/${w}`), owner = await get("owner", `/workers/${w}`);
  assert.match(chief, new RegExp(`value="t${a}"[\\s\\S]*단가 없음`));
  assert.match(chief, new RegExp(`tab=sessions&amp;open=${s}#sess-${s}`));
  assert.ok(chief.indexOf("2026년 6월") > 0 && chief.indexOf("2026년 6월") < chief.indexOf("2026년 5월"));
  assert.match(owner, /110-9876/, "이체하는 사람이 계좌를 본다");
  assert.match(chief, /name="id_number"/);
  assert.doesNotMatch(owner, /name="id_number"|\/files\/|\/delete"/);
  assert.doesNotMatch(await get("chief", "/workers"), /110-9876/, "목록에는 번호가 없다");
});

test("화면: 고르면 합계·원천세·확인 문구가 고른 것으로 바뀐다(계산은 서버와 같다)", async () => {
  const w = worker("합계"), a = task(w, 123456); task(w, 200000);
  const { win } = mountDom(await get("chief", `/workers/${w}`));
  const form = win.document.querySelector("[data-pay-form]"), text = (k) => form.querySelector(`[data-pay-${k}]`).textContent;
  const won = (n) => "₩" + n.toLocaleString("en-US");
  const same = (g) => { const x = withholding33(g); assert.deepEqual([text("sum"), text("tax"), text("net")], [won(g), "−" + won(x.total), won(x.net)]); };
  same(323456);
  const box = win.document.querySelector(`[value="t${a}"]`);
  box.checked = true; fire(win, box, "change");
  same(123456);
  assert.match(form.getAttribute("data-confirm"), /1건 ₩123,456/);
  assert.match(text("count"), /1건/);
  box.checked = false; fire(win, box, "change");
  same(323456);
});
