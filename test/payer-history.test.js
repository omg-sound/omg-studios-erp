"use strict";

// ── 과거 청구 기록에서 얻는 것: 예상 청구처·참고 금액 + 청구 대기 라우트 ──
// 잠그는 계약:
//  · 청구처 추정은 과거 청구 기록으로만. 제작/운영이 있는데 기록이 없거나 갈리면 '미정'(소속·아티스트로 내려가지 않는다)
//  · 청구 대기의 건수 = 지금 청구할 것(일정 전·청구 안 함 제외)
//  · 참고 금액은 같은 청구처·같은 종류만, 금액칸은 비워 둔다
process.env.NODE_ENV = "test";
process.env.DEV_LOGIN = "1";
process.env.PORT = String(5800 + (process.pid % 200));
const { tempDbPath, cleanupDb } = require("./helpers");
process.env.DB_PATH = tempDbPath();

const test = require("node:test");
const assert = require("node:assert");
const { db, init } = require("../src/db");
init();
const D = require("../src/data");
const { composePage } = require("../src/views.billing");
const { mountDom, fire, tick } = require("./helpers-dom");

const CHIEF = { id: 1, role: "chief", email: "chief@omg.test" };
const d = db();
let server = null;
test.after(() => { if (server) server.close(); cleanupDb(process.env.DB_PATH, d); });

let seq = 0;
const company = (name, biz = true) => D.createCompany({ name, biz_no: biz ? `123-45-${String(70000 + ++seq)}` : "" });
function project(title, { production = null, agency = null, artist = null } = {}) {
  return Number(d.prepare("INSERT INTO projects (title, project_type, rate, production_id, agency_id, artist_id) VALUES (?, 'session', 0, ?, ?, ?)").run(title, production, agency, artist).lastInsertRowid);
}
function session(pid, date, { type = "녹음", start = "14:00", end = "17:00" } = {}) {
  return Number(d.prepare("INSERT INTO sessions (project_id, session_type, session_date, start_time, end_time) VALUES (?, ?, ?, ?, ?)").run(pid, type, date, start, end).lastInsertRowid);
}
const bill = (payerId, sid, issueDate, amount = "300000", extra = {}) => D.createInvoice(CHIEF, { payerId, issueDate, lines: [{ kind: "session", id: sid, amount }], ...extra });
const TODAY = "2026-12-27";
const guess = (pid, today = TODAY) => D.guessPayers([d.prepare("SELECT * FROM projects WHERE id = ?").get(pid)], today).get(pid);

test("청구처 추정: 내 기록 → 같은 제작/운영 → (제작/운영이 없을 때만) 소속·아티스트, 갈리거나 없으면 미정", () => {
  const [prod, payA, payB, agency] = ["추정제작", "추정A", "추정B", "추정소속"].map((n) => company(n));
  const p1 = project("추정1", { production: prod, agency });
  const p2 = project("추정2", { production: prod });
  assert.equal(guess(p2), undefined, "기록이 없으면 제작사가 있어도 미정");
  bill(payA, session(p1, "2026-10-01"), "2026-10-31");
  assert.equal(guess(p1), payA, "이 프로젝트의 기록");
  assert.equal(guess(p2), payA, "같은 제작/운영의 기록");
  assert.equal(guess(p2, "2027-11-01"), undefined, "12개월 지난 다른 프로젝트 기록은 쓰지 않는다");
  assert.equal(guess(p1, "2027-11-01"), payA, "내 기록은 기간 제한 없음");

  assert.equal(guess(project("추정3", { agency })), payA, "제작/운영이 비었으면 소속으로");
  const other = company("추정다른제작");
  assert.equal(guess(project("추정4", { production: other, agency })), undefined, "제작/운영이 있으면 소속으로 내려가지 않는다");

  const p5 = project("추정5", { production: prod });
  bill(payB, session(p5, "2026-11-01"), "2026-11-30");
  assert.equal(guess(p2), undefined, "같은 제작/운영의 청구처가 갈리면 미정");
  assert.equal(guess(p5), payB, "갈려도 자기 기록이 우선");
});

test("청구 대기: 프로젝트마다 예상 청구처, 건수는 지금 청구할 것만", () => {
  const pay = company("대기청구처"), prod = company("대기제작");
  const a = project("대기A", { production: prod }), b = project("대기B", { production: prod }), c = project("대기미정");
  bill(pay, session(a, "2026-01-01"), "2026-01-28");
  const s1 = session(a, "2026-01-05"), s2 = session(b, "2026-01-06"), waived = session(b, "2026-01-07"), future = session(b, "2099-01-01"), un = session(c, "2026-01-08");
  D.setSessionWaived(CHIEF, waived);
  const r = D.listBillingInbox(CHIEF, { q: "대기" });
  assert.deepEqual(r.groups.map((g) => [g.project.id, g.payer && g.payer.id, g.due]), [[a, pay, [`s${s1}`]], [b, pay, [`s${s2}`]], [c, null, [`s${un}`]]]);
  assert.equal(r.count, 3);
  assert.ok(r.groups[1].items.some((i) => i.id === future && i.future), "일정 전 세션도 고를 수는 있다");
  assert.deepEqual(D.listBillingInbox(CHIEF, { q: "대기청구" }).groups.map((g) => g.project.id), [a, b], "프로젝트에 안 적힌 예상 청구처 이름으로도 찾는다");
  const all = D.listBillingInbox(CHIEF, { q: "대기", showWaived: true });
  assert.equal(all.count, 3, "청구 안 함을 보여도 건수는 그대로");
  assert.ok(all.groups[1].items.some((i) => i.id === waived));
});

test("참고 금액: 같은 청구처·같은 종류의 최근 1건 — 다른 청구처·다른 종류는 없음, 금액칸은 빈칸", () => {
  const pay = company("참고청구처"), other = company("참고남");
  const p = project("참고");
  bill(pay, session(p, "2026-09-01"), "2026-09-30", "200000");
  bill(pay, session(p, "2026-10-12"), "2026-10-31", "300000", { discount: 50000 });
  bill(other, session(p, "2026-11-12"), "2026-11-30", "990000");
  const s = session(p, "2026-12-03"), live = session(p, "2026-12-04", { type: "공연" });
  const refs = D.lastAmounts(pay, [{ kind: "session", id: s }, { kind: "session", id: live }]);
  assert.equal(refs[`s${s}`].amount, 300000);
  assert.match(refs[`s${s}`].text, /지난번 ₩300,000 · 3시간 · 10월 12일 · 할인 있던 청구서/);
  assert.equal(refs[`s${live}`], undefined, "그 종류의 기록이 없으면 비운다");
  assert.deepEqual(D.lastAmounts(null, [{ kind: "session", id: s }]), {});
  const { lines, projects } = D.composeLinesForKeys([`s${s}`]);
  const html = composePage({ lines, projects, values: { client_id: pay }, refs });
  assert.match(html, /name="line_amount"[^>]*value=""/, "칸은 비어 있다");
  assert.match(html, /data-last-fill="300000"/);
  assert.match(html, new RegExp(`name="client_id" value="${pay}"`), "카드의 청구처가 채워진다");
});

test("작성 화면(jsdom): 참고 금액을 누르면 그 줄에만 들어가고, 청구처를 바꾸면 새로 받는다", async () => {
  const pay = company("돔청구처"), pay2 = company("돔청구처둘");
  const p = project("돔");
  const s1 = session(p, "2026-12-03"), s2 = session(p, "2026-12-05");
  const { lines, projects } = D.composeLinesForKeys([`s${s1}`, `s${s2}`]);
  const html = composePage({ lines, projects, values: { client_id: pay }, refs: { [`s${s1}`]: { amount: 300000, text: "지난번 ₩300,000" } } });
  const { win, doc, fetchCalls } = mountDom(html, { fetchImpl: () => Promise.resolve({ ok: true, json: () => Promise.resolve({ [`s${s2}`]: { amount: 70000, text: "지난번 ₩70,000" } }) }) });
  const refCalls = () => fetchCalls.filter((c) => c.url.includes("last-amounts"));
  assert.equal(refCalls().length, 0, "처음엔 서버가 그린 것을 쓴다");
  fire(win, doc.querySelector("[data-last-fill]"), "click");
  const amounts = Array.from(doc.querySelectorAll("[data-compose-amount]")).map((x) => x.value);
  assert.deepEqual(amounts.slice(0, 2), ["300,000", ""]);
  assert.equal(doc.querySelector("[data-compose-total]").textContent, "₩330,000");
  doc.querySelector("[data-picker-combo]").__pkSet({ cid: String(pay2) });
  await tick();
  assert.equal(refCalls().length, 1);
  assert.match(refCalls()[0].url, new RegExp(`payer=${pay2}&items=s${s1},s${s2}`));
  assert.equal(doc.querySelector(`[data-last-amount="s${s1}"]`).textContent, "", "앞 청구처의 금액은 지운다");
  assert.equal(doc.querySelector(`[data-last-amount="s${s2}"]`).textContent, "지난번 ₩70,000");
});

test("라우트: 옛 주소도 같은 목록 · 청구처 채워 열기 → 오류 → 발행 → 돌아갈 곳 · 한꺼번에 청구 안 함", async () => {
  d.prepare("INSERT INTO users (email, role, name, active) VALUES ('drafts-chief@t.t','chief','초안치프',1)").run();
  server = require("../src/server");
  await new Promise((r) => (server.listening ? r() : server.once("listening", r)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const H = { "content-type": "application/x-www-form-urlencoded", origin: base, "sec-fetch-site": "same-origin" };
  const login = await fetch(base + "/dev-login", { method: "POST", headers: H, body: "as=chief", redirect: "manual" });
  const cookie = login.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const get = async (p) => { const r = await fetch(base + p, { headers: { cookie } }); assert.equal(r.status, 200, p); return r.text(); };
  for (const q of ["", "?view=payer&month=2026-11", "?view=project", "?project=1", "?waived=1&q=x"]) assert.match(await get("/invoices/inbox" + q), /data-inbox-form/, q);

  const back = await fetch(base + "/invoices/new?items=s999999", { headers: { cookie }, redirect: "manual" });
  assert.match(back.headers.get("location"), /^\/invoices\/inbox\?notice=/, "항목이 이미 청구됐으면 목록으로");
  assert.equal((await fetch(base + "/invoices/last-amounts?payer=1&items=s1", { redirect: "manual" })).status, 302, "로그인 필요");

  const person = Number(d.prepare("INSERT INTO parties (kind, name, cash_receipt_no) VALUES ('person', '담당개인', '010-0000-0000')").run().lastInsertRowid);
  const s = session(project("라우트"), "2026-11-03");
  const compose = await get(`/invoices/new?items=s${s}&payer=${person}&return=%2Finvoices%2Finbox`);
  assert.match(compose, new RegExp(`name="payer_contact_id" value="${person}"`), "담당자(개인) 청구처도 채워진다");
  assert.deepEqual(await (await fetch(`${base}/invoices/last-amounts?payer=${person}&items=s${s},x`, { headers: { cookie } })).json(), {});
  const body = (amount) => new URLSearchParams({ payer_contact_id: person, return: "/invoices/inbox", line_kind: "session", line_id: s, line_date: "", line_desc: "녹음", line_amount: amount, vat_included: "1" }).toString();
  const bad = await fetch(base + "/invoices", { method: "POST", headers: { ...H, cookie }, body: body("") });
  const badHtml = await bad.text();
  assert.equal(bad.status, 400);
  assert.match(badHtml, /name="return" value="\/invoices\/inbox"/, "오류로 돌아와도 돌아갈 곳이 남는다");
  assert.match(badHtml, new RegExp(`name="payer_contact_id" value="${person}"`), "청구처도 남는다");
  const ok = await fetch(base + "/invoices", { method: "POST", headers: { ...H, cookie }, body: body("100,000"), redirect: "manual" });
  assert.match(ok.headers.get("location"), /flash=created&return=%2Finvoices%2Finbox$/);
  await get(ok.headers.get("location"));

  const p = project("한꺼번에"), w1 = session(p, "2026-11-04"), w2 = session(p, "2026-11-05"), keep = session(p, "2026-11-06");
  const post = (items) => fetch(base + "/invoices/waive", { method: "POST", headers: { ...H, cookie }, body: new URLSearchParams([...items.map((k) => ["items", k]), ["return", "/invoices/inbox?q=한꺼번에"]]).toString(), redirect: "manual" });
  const state = () => [w1, w2, keep, s].map((id) => d.prepare("SELECT waived FROM sessions WHERE id = ?").get(id).waived);
  const r = await post([`s${w1}`, `s${w2}`, `s${s}`]);
  assert.equal(r.status, 303);
  assert.match(decodeURIComponent(r.headers.get("location")), /q=한꺼번에&notice=2건을/);
  assert.deepEqual(state(), [1, 1, 0, 0], "이미 청구된 것은 그대로");
  await post([`s${w1}`]);
  assert.deepEqual(state(), [1, 1, 0, 0], "다시 보내도 되돌아가지 않는다");
});
