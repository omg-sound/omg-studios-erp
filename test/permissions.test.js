"use strict";

// 사람별 권한(환경설정 › 권한) — 켜고 끄면 메뉴·화면·주소가 함께 바뀌는지 실서버로 확인한다.
process.env.NODE_ENV = "test";
process.env.DEV_LOGIN = "1";
process.env.PORT = String(6700 + (process.pid % 200));
const { tempDbPath, cleanupDb } = require("./helpers");
process.env.DB_PATH = tempDbPath();

const test = require("node:test");
const assert = require("node:assert");
const { JSDOM } = require("jsdom");
const { mountDom, tick } = require("./helpers-dom");
const { db, init } = require("../src/db");
init();

const { config } = require("../src/config");
const { signToken, findUserById, permsOf } = require("../src/auth");
const D = require("../src/data");

const addUser = (role) => Number(db().prepare("INSERT INTO users (email, role, name, active) VALUES (?,?,?,1)").run(`pm-${role}@t.t`, role, `권한${role}`).lastInsertRowid);
const ids = { chief: addUser("chief"), owner: addUser("owner"), staff: addUser("staff") };
const perms = (role) => permsOf(findUserById(ids[role]));
const raw = (role) => findUserById(ids[role]).permissions;

let server, base, project, invoice;
const cookie = (role) => `${config.cookieName}=${signToken(findUserById(ids[role]))}`;
const get = (role, p) => fetch(base + p, { headers: { cookie: cookie(role), accept: "text/html" }, redirect: "manual" });
const html = async (role, p) => { const r = await get(role, p); assert.equal(r.status, 200, `${role} ${p}`); return r.text(); };
const post = (role, p, body) => fetch(base + p, { method: "POST", redirect: "manual", body: new URLSearchParams(body).toString(),
  headers: { cookie: cookie(role), accept: "text/html", "content-type": "application/x-www-form-urlencoded", origin: base, "sec-fetch-site": "same-origin" } });
/** 권한 화면의 저장과 같은 요청. set = { staff: ["bill"] } */
const save = (set, as = "chief") => post(as, "/settings/permissions", Object.entries(set).flatMap(([role, keys]) => [["user_id", ids[role]], ...keys.map((k) => [`perm_${ids[role]}`, k])]));
const nav = (page) => [...new JSDOM(page).window.document.querySelectorAll("nav a.side-link, [data-account-menu] a[data-nav-key]")].map((a) => a.textContent.trim());

test.before(async () => {
  server = require("../src/server");
  await new Promise((r) => (server.listening ? r() : server.once("listening", r)));
  base = `http://127.0.0.1:${server.address().port}`;
  const chief = findUserById(ids.chief);
  const payer = Number(db().prepare("INSERT INTO parties (kind, name, biz_no) VALUES ('company','권한 회사','123-45-67890')").run().lastInsertRowid);
  project = Number(db().prepare("INSERT INTO projects (title, project_type) VALUES ('권한 프로젝트','session')").run().lastInsertRowid);
  const task = (song) => Number(db().prepare("INSERT INTO track_tasks (project_id, task_type, song_title) VALUES (?, 'mixing', ?)").run(project, song).lastInsertRowid);
  const billed = task("청구한 곡");
  task("남은 곡");
  invoice = D.createInvoice(chief, { payerId: payer, title: "권한 청구서", issueDate: "2026-12-01", lines: [{ kind: "task", id: billed, description: "믹싱", amount: "777,000" }] });
});
test.after(async () => { await new Promise((r) => server.close(r)); cleanupDb(process.env.DB_PATH, db()); });

test("권한 화면: 치프만 보고 바꾼다. 치프 줄은 잠겨 있고 저장에 실리지 않는다", async () => {
  const doc = new JSDOM(await html("chief", "/settings?s=perms")).window.document;
  const row = (role) => [...doc.querySelectorAll("[data-perm-row]")].find((r) => r.textContent.includes(`권한${role}`));
  const checked = (role) => [...row(role).querySelectorAll("input[type=checkbox]")].map((c) => c.checked);
  assert.deepEqual(checked("staff"), [true, false, false, false, true, true]);
  assert.deepEqual(checked("owner"), [true, true, true, true, false, false]);
  assert.ok([...row("chief").querySelectorAll("input[type=checkbox]")].every((c) => c.checked && c.disabled));
  assert.equal(row("chief").querySelector("[name=user_id]"), null);

  assert.doesNotMatch(await html("staff", "/settings?s=perms"), /data-perm-form/, "스태프에게는 권한 화면이 없다");
  assert.equal((await save({ staff: ["revenue"] }, "staff")).status, 403);
  assert.equal((await save({ staff: ["revenue"] }, "owner")).status, 403);
  await save({ chief: [] });
  assert.equal(perms("chief").length, 6, "치프의 권한은 요청을 꾸며도 꺼지지 않는다");
});

test("켜고 끈 대로 주소가 열리고 막힌다", async () => {
  const PAGES = { bill: ["/invoices", "/invoices/inbox", `/invoices/${invoice.id}`], tax: ["/invoices/export.csv"], payout: ["/workers"], revenue: ["/revenue"], deliver: ["/deliverables"], settings: ["/settings"] };
  for (const role of ["owner", "staff"]) {
    for (const set of [["bill"], ["tax", "bill"], ["payout"], ["revenue"], ["deliver"], ["settings"], []]) {
      await save({ [role]: set });
      for (const [key, pages] of Object.entries(PAGES)) for (const p of pages) {
        assert.equal((await get(role, p)).status, set.includes(key) ? 200 : 403, `${role} [${set}] ${p}`);
      }
      for (const p of ["/", "/sessions", "/projects", `/projects/${project}`, "/contacts", "/clients"]) assert.equal((await get(role, p)).status, 200, `${role} [${set}] ${p}`);
    }
  }
});

test("메뉴와 할 일은 켜진 것만", async () => {
  await save({ staff: [], owner: [] });
  assert.deepEqual(nav(await html("staff", "/")), ["오늘", "일정", "프로젝트", "연락처", "장비"]);
  assert.deepEqual(nav(await html("owner", "/")), ["오늘", "일정", "프로젝트", "연락처", "장비"]);
  assert.doesNotMatch(await html("staff", "/"), /권한 청구서|청구할 (일|것)/);

  await save({ staff: ["payout", "revenue"], owner: ["bill", "settings"] });
  assert.deepEqual(nav(await html("staff", "/")).slice(0, 6), ["오늘", "일정", "프로젝트", "연락처", "외주 정산", "매출"], "얹힐 청구 메뉴가 없으면 제자리에 선다");
  assert.doesNotMatch(await html("staff", "/revenue"), /href="\/invoices/, "청구서로 가는 길이 없다");
  assert.ok(nav(await html("owner", "/")).includes("환경설정"));

  await save({ staff: ["bill", "tax", "revenue"] });
  const list = await html("staff", "/invoices");
  assert.match(list, /href="\/revenue"/);
  assert.doesNotMatch(list, /href="\/workers"/);
  assert.match(await html("staff", "/"), /권한 청구서/, "계산서 발행할 것이 할 일에 뜬다");
});

test("청구서를 끄면 프로젝트·검색·업체에서도 금액과 청구서가 안 보이고, 청구 안 함도 막힌다", async () => {
  const pages = [`/projects/${project}`, "/projects?mine=0&tab=billing", `/search?q=${encodeURIComponent("권한")}`, `/clients/${db().prepare("SELECT payer_id FROM invoices WHERE id=?").get(invoice.id).payer_id}`];
  await save({ staff: ["bill"] });
  for (const p of pages) assert.match(await html("staff", p), /777,000|권한 청구서|\/invoices\/\d/, p);
  await save({ staff: ["deliver"] });
  for (const p of pages) assert.doesNotMatch(await html("staff", p), /777,000|권한 청구서|\/invoices|청구 안 함/, p);
  const t = db().prepare("SELECT id FROM track_tasks WHERE song_title='남은 곡'").get().id;
  assert.equal((await post("staff", `/projects/tasks/${t}/waive`, {})).status, 403);
});

test("저장: 바뀐 사람만 기록하고, 기본값과 같으면 비워 두며, 역할을 바꾸면 기본값으로 돌아간다", async () => {
  await save({ staff: ["bill", "deliver", "settings"], owner: ["bill", "tax", "payout", "revenue"] });
  assert.equal(raw("staff"), null);
  assert.equal(raw("owner"), null);
  const count = () => db().prepare("SELECT COUNT(*) n FROM audit_log WHERE action='user.perm'").get().n;
  const n = count();
  await save({ staff: ["bill", "deliver", "settings"], owner: ["tax"] });
  assert.equal(count(), n + 1, "안 바뀐 스태프는 기록하지 않는다");
  assert.equal(db().prepare("SELECT target FROM audit_log WHERE action='user.perm' ORDER BY id DESC").get().target, "pm-owner@t.t 외주 정산 끔 · 매출 끔");
  assert.deepEqual(perms("owner"), ["bill", "tax"], "계산서·입금만 와도 청구서가 함께 켜진다");

  await save({ staff: ["revenue"] });
  assert.deepEqual(perms("owner"), ["bill", "tax"], "화면에 없던 사람은 그대로");
  await post("chief", `/settings/users/${ids.staff}/role`, { role: "owner" });
  assert.equal(raw("staff"), null);
  await post("chief", `/settings/users/${ids.staff}/role`, { role: "staff" });
});

test("화면에서 계산서·입금과 청구서가 서로 맞춰진다", async () => {
  await save({ staff: [] });
  const { doc } = mountDom(new JSDOM(await html("chief", "/settings?s=perms")).window.document.querySelector("main").outerHTML);
  await tick();
  const box = (key) => doc.querySelector(`[name="perm_${ids.staff}"][value="${key}"]`);
  const button = doc.querySelector("[data-dirty-save]");
  assert.equal(button.disabled, true);
  box("tax").click();
  assert.equal(box("bill").checked, true);
  assert.equal(button.disabled, false);
  box("bill").click();
  assert.equal(box("tax").checked, false);
  assert.equal(button.disabled, true, "처음과 같아지면 저장할 것이 없다");
});
