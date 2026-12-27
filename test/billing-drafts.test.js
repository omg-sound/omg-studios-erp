"use strict";

// ── 개편 6단계: 청구처별 청구 초안 (docs/redesign/06-billing-drafts.md) ──
// 잠그는 계약:
//  · 청구처 추정은 과거 청구 기록으로만. 제작/운영이 있는데 기록이 없거나 갈리면 '미정'(소속·아티스트로 내려가지 않는다)
//  · 초안 = 그 달 말일까지 미청구 전부(이월 포함, 오늘 이후 세션 제외). 대기함과 같은 항목
//  · 참고 금액은 같은 청구처·같은 종류만, 금액칸은 비워 둔다
//  · 자동 저장은 '달+청구처' — 항목이 늘어도 적던 금액이 남고, 뺀 줄은 뺀 채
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
const { composePage, draftsPage } = require("../src/views.billing");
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

test("초안: 여러 프로젝트를 청구처로 묶고, 달 경계·이월·오늘 이후를 가른다", () => {
  const month = require("../src/lib/date").todayYmd().slice(0, 7);
  const prev = D.shiftMonth(month, -1), prev2 = D.shiftMonth(month, -2);
  const pay = company("묶음청구처");
  const prod = company("묶음제작");
  const a = project("묶음A", { production: prod }), b = project("묶음B", { production: prod }), c = project("묶음미정");
  bill(pay, session(a, `${prev2}-01`), `${prev2}-28`);
  const early = session(a, `${prev2}-20`), s1 = session(a, `${prev}-05`), s2 = session(b, `${prev}-28`);
  const cur = session(b, `${month}-01`), future = session(b, "2099-01-01"), un = session(c, `${prev}-10`);
  const r = D.listBillingDrafts(CHIEF, { month: prev, q: "묶음" });
  assert.equal(r.drafts.length, 1);
  assert.equal(r.drafts[0].payer.id, pay);
  assert.deepEqual([...r.drafts[0].keys].sort(), [`s${early}`, `s${s1}`, `s${s2}`].sort(), "그 달 말일까지 + 이월");
  assert.equal(r.drafts[0].early, 1, "지난달 이전 1건");
  assert.deepEqual(r.undecided.map((u) => u.keys), [[`s${un}`]]);
  assert.equal(r.laterCount, 2, "이번 달 것·미래 세션은 '이후 일정'으로 센다");
  assert.equal(r.count + r.laterCount, D.listBillableItems(CHIEF, { q: "묶음" }).count, "두 보기의 항목 합계가 같다");
  const now = D.listBillingDrafts(CHIEF, { month, q: "묶음" });
  assert.ok(now.drafts[0].keys.includes(`s${cur}`) && !now.drafts[0].keys.includes(`s${future}`), "이번 달 = 오늘까지");
  const html = draftsPage({ ...r, prevMonth: prev2, nextMonth: month });
  assert.match(html, /묶음청구처/);
  assert.match(html, new RegExp(`name="payer" value="${pay}"`));
  assert.doesNotMatch(html, /₩/, "초안 카드에 금액 없음");
  D.setSessionWaived(CHIEF, s1);
  assert.ok(!D.listBillingDrafts(CHIEF, { month: prev, q: "묶음" }).drafts[0].keys.includes(`s${s1}`), "청구 안 함은 빠진다");
});

test("기본 달: 15일까지는 지난달, 16일부터 이번 달(연도 넘김 포함)", () => {
  assert.equal(D.defaultDraftMonth("2027-01-15"), "2026-12");
  assert.equal(D.defaultDraftMonth("2027-01-16"), "2027-01");
  assert.equal(D.shiftMonth("2026-12", 1), "2027-01");
  assert.equal(D.cleanMonth("2026-13"), "");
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
  const html = composePage({ lines, projects, values: { client_id: pay }, month: "2026-12", refs });
  assert.match(html, /name="line_amount"[^>]*value=""/, "칸은 비어 있다");
  assert.match(html, /data-last-fill="300000"/);
  assert.match(html, new RegExp(`name="client_id" value="${pay}"`), "카드의 청구처가 채워진다");
});

test("제목을 비우면 발행 달이 아니라 초안의 달로 — 1월에 발행하는 12월분", () => {
  const pay = company("제목청구처");
  const a = session(project("제목A"), "2026-12-01"), b = session(project("제목B"), "2026-12-02");
  const lines = [a, b].map((id) => ({ kind: "session", id, amount: "1000" }));
  const draft = D.buildInvoiceDraft(CHIEF, { payerId: pay, issueDate: "2027-01-03", titleMonth: "2026-12", lines });
  assert.equal(draft.title, "제목청구처 12월 청구");
  assert.equal(D.buildInvoiceDraft(CHIEF, { payerId: pay, issueDate: "2027-01-03", lines }).title, "제목청구처 1월 청구", "초안이 아니면 종전대로");
});

test("작성 화면(jsdom): 참고 금액을 누르면 그 줄에만 들어가고, 청구처를 바꾸면 새로 받는다", async () => {
  const pay = company("돔청구처"), pay2 = company("돔청구처둘");
  const p = project("돔");
  const s1 = session(p, "2026-12-03"), s2 = session(p, "2026-12-05");
  const { lines, projects } = D.composeLinesForKeys([`s${s1}`, `s${s2}`]);
  const html = composePage({ lines, projects, values: { client_id: pay }, month: "2026-12", refs: { [`s${s1}`]: { amount: 300000, text: "지난번 ₩300,000" } } });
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

test("초안 자동 저장(jsdom): 항목이 늘어도 적던 금액 복원 · 새 항목은 빈칸으로 · 뺀 줄은 뺀 채", async () => {
  const pay = company("저장청구처");
  const p = project("저장");
  const [s1, s2, s3] = ["2026-12-01", "2026-12-02", "2026-12-03"].map((x) => session(p, x));
  const page = (ids) => { const r = D.composeLinesForKeys(ids.map((i) => `s${i}`)); return composePage({ ...r, values: { client_id: pay }, month: "2026-12" }); };
  const KEY = `invcompose:draft:2026-12:payer${pay}`;
  const row = (doc, id) => Array.from(doc.querySelectorAll("[data-compose-line]")).find((x) => x.querySelector('[name="line_id"]').value === String(id));
  const a = mountDom(page([s1, s2]));
  const amt = row(a.doc, s1).querySelector("[data-compose-amount]");
  amt.value = "450,000"; fire(a.win, amt, "input");
  fire(a.win, row(a.doc, s2).querySelector("[data-compose-remove]"), "click");
  await tick(500);
  const stored = a.win.localStorage.getItem(KEY);
  assert.ok(stored, "달+청구처로 저장");
  const b = mountDom(page([s1, s2, s3]), { storage: { [KEY]: stored } });
  assert.equal(row(b.doc, s1).querySelector("[data-compose-amount]").value, "450,000");
  assert.ok(!row(b.doc, s2), "뺀 줄은 뺀 채");
  assert.equal(row(b.doc, s3).querySelector("[data-compose-amount]").value, "", "새 항목은 남는다");
  assert.ok(!b.doc.querySelector("[data-compose-reset]").classList.contains("hidden"), "처음부터 다시");
});

test("초안 자동 저장(jsdom): 이미 청구된 옛 초안은 버리고, 프로젝트별에서 쓰던 저장본은 이어받는다 — 발행하면 둘 다 삭제", async () => {
  const pay = company("이어받기청구처");
  const s1 = session(project("이어받기"), "2026-12-09");
  const html = composePage({ ...D.composeLinesForKeys([`s${s1}`]), values: { client_id: pay }, month: "2026-12" });
  const KEY = `invcompose:draft:2026-12:payer${pay}`, ITEMS = `invcompose:session${s1}`;
  const free = { k: "free", i: "", d: "", t: "계약금", a: "500,000" };
  const save = (id, a) => JSON.stringify({ l: [{ k: "session", i: String(id), t: "녹음", a }, free], rm: [], vat: true });
  const stale = mountDom(html, { storage: { [KEY]: save(999999, "1") } });
  assert.ok(!Array.from(stale.doc.querySelectorAll('[name="line_desc"]')).some((x) => x.value === "계약금"), "겹치는 항목이 없으면 자유 줄을 되살리지 않는다");
  assert.equal(stale.win.localStorage.getItem(KEY), null);
  const carry = mountDom(html, { storage: { [ITEMS]: save(s1, "777,000") } });
  assert.equal(carry.doc.querySelector("[data-compose-amount]").value, "777,000", "초안 기능 이전에 쓰던 내용");
  const amt = carry.doc.querySelector("[data-compose-amount]");
  amt.value = "778,000"; fire(carry.win, amt, "input");
  await tick(500);
  assert.ok(carry.win.localStorage.getItem(KEY));
  carry.doc.querySelector("[data-compose-form]").dispatchEvent(new carry.win.Event("submit", { bubbles: true, cancelable: true }));
  assert.equal(carry.win.localStorage.getItem(KEY), null);
  assert.equal(carry.win.localStorage.getItem(ITEMS), null);
});

test("라우트: 첫 화면=청구처별 · 옛 링크=프로젝트별 · 초안→발행→다음 초안", async () => {
  d.prepare("INSERT INTO users (email, role, name, active) VALUES ('drafts-chief@t.t','chief','초안치프',1)").run();
  server = require("../src/server");
  await new Promise((r) => (server.listening ? r() : server.once("listening", r)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const H = { "content-type": "application/x-www-form-urlencoded", origin: base, "sec-fetch-site": "same-origin" };
  const login = await fetch(base + "/dev-login", { method: "POST", headers: H, body: "as=chief", redirect: "manual" });
  const cookie = login.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const get = async (p) => { const r = await fetch(base + p, { headers: { cookie } }); assert.equal(r.status, 200, p); return r.text(); };
  assert.match(await get("/invoices/inbox"), /data-draft-form|월분으로 청구할 항목이 없습니다/);
  for (const q of ["?project=1", "?past=1", "?view=project"]) assert.doesNotMatch(await get("/invoices/inbox" + q), /data-draft-form/, q);

  const back = await fetch(base + "/invoices/new?items=s999999&payer=1&month=2026-11", { headers: { cookie }, redirect: "manual" });
  assert.match(back.headers.get("location"), /view=payer&month=2026-11/, "항목이 이미 청구됐으면 보던 달로");
  assert.equal((await fetch(base + "/invoices/last-amounts?payer=1&items=s1", { redirect: "manual" })).status, 302, "로그인 필요");

  const person = Number(d.prepare("INSERT INTO parties (kind, name, cash_receipt_no) VALUES ('person', '담당개인', '010-0000-0000')").run().lastInsertRowid);
  const s = session(project("라우트"), "2026-11-03");
  const compose = await get(`/invoices/new?items=s${s}&payer=${person}&month=2026-11`);
  assert.match(compose, new RegExp(`name="payer_contact_id" value="${person}"`), "담당자(개인) 청구처도 채워진다");
  assert.deepEqual(await (await fetch(`${base}/invoices/last-amounts?payer=${person}&items=s${s},x`, { headers: { cookie } })).json(), {});
  const body = (amount) => new URLSearchParams({ payer_contact_id: person, month: "2026-11", draft_who: `payer${person}`, line_kind: "session", line_id: s, line_date: "", line_desc: "녹음", line_amount: amount, vat_included: "1" }).toString();
  const bad = await fetch(base + "/invoices", { method: "POST", headers: { ...H, cookie }, body: body("") });
  const badHtml = await bad.text();
  assert.equal(bad.status, 400);
  assert.match(badHtml, new RegExp(`data-draft-key="2026-11:payer${person}"`), "오류로 돌아와도 같은 초안");
  assert.match(badHtml, new RegExp(`name="payer_contact_id" value="${person}"`), "청구처도 남는다");
  const ok = await fetch(base + "/invoices", { method: "POST", headers: { ...H, cookie }, body: body("100,000"), redirect: "manual" });
  assert.match(ok.headers.get("location"), /flash=created&draft=2026-11$/);
  assert.match(await get(ok.headers.get("location")), /data-next-draft/);
});
