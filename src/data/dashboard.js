"use strict";

/**
 * '오늘' 화면의 데이터(개편 9단계 — docs/redesign/09-today.md): 이번 주 일정 + 처리할 일.
 * 🔒 줄의 건수는 **눌러서 도착한 화면의 건수와 같아야 한다** — 그래서 따로 세지 않고 도착 화면과 같은 함수를 쓴다.
 */

const { db } = require("../db");
const { canBill, canInvoice, canPayout, isOwner } = require("../auth");
const { listInvoices, listBillableItems, invoiceTaxTab, balanceOf } = require("./invoices");
const { listBillingInbox } = require("./payer-history");
const { listProjectManagers, getManagerByUserId } = require("./parties");
const { workerPayoutSummary } = require("./worker-summary");
const { upcomingSessions } = require("./sessions");
const { todayYmd, daysUntilYmd, formatYmdShort } = require("../lib/date");

const PREVIEW = 3; // 종류마다 오래된 것부터 보여 줄 줄 수

/** 오늘부터 7일(오늘 포함)의 세션. `mine`=내 담당, `unassigned`=담당 엔지니어 없음(대관은 원래 없어 제외). */
function weekSessions(user) {
  const rows = upcomingSessions(user, { limit: 200 }).filter((s) => daysUntilYmd(s.session_date) <= 6);
  const me = user && user.id ? getManagerByUserId(user.id) : null;
  const assigned = db().prepare("SELECT manager_id FROM session_engineers WHERE session_id = ?");
  return rows.map((s) => {
    const ids = [s.engineer_id, ...assigned.all(s.id).map((r) => r.manager_id)].filter(Boolean).map(Number);
    return {
      ...s,
      mine: !!me && ids.includes(Number(me.id)),
      unassigned: !ids.length && !s.engineer_name && !/대관$/.test(s.session_type || ""),
    };
  });
}

/** 미지급이 있는 외주 작업자. `payableFirst` = 단가가 있어 바로 지급할 수 있는 사람부터. */
const unpaidWorkers = (payableFirst = false) => listProjectManagers({ includeInactive: true, externalOnly: true })
  .map((w) => ({ w, s: workerPayoutSummary(w) }))
  .filter((x) => x.s.unpaidCount)
  .sort((a, b) => (payableFirst ? (b.s.unpaidAmt > 0) - (a.s.unpaidAmt > 0) : 0));

/**
 * 처리할 일 — 0건인 종류는 빠진다. 계산서·입금·외주 지급은 그 권한이 있는 사람에게만.
 * 대표에게는 청구할 일(치프·스태프가 만든다)을 빼고, 외주 지급은 바로 지급할 수 있는 작업자부터 보인다.
 * @returns {Array<{key, count, amount?:number, noRate?:number, href, items:Array<{title, sub?:string, date?:string, count?:number, amount?:number, href}>}>}
 */
function todoList(user) {
  const out = [];
  const owner = isOwner(user);
  if (canBill(user) && !owner) {
    const href = "/invoices/inbox";
    const r = listBillingInbox(user);
    const projects = r.groups.filter((g) => g.due.length)
      .map((g) => ({ title: g.project.title, count: g.due.length, date: g.items.filter((i) => !i.future).map((i) => i.sortDate).filter(Boolean).sort()[0] || "", href: `/projects/${g.project.id}?tab=invoice` }))
      .sort((a, b) => a.date.localeCompare(b.date));
    out.push({ key: "bill", count: r.count, href, items: projects });
    out.push({ key: "postprod", count: r.postprod.length, href, items: r.postprod.map((p) => ({ title: p.title, href: `/projects/${p.id}?tab=tracks` })) });
  }
  if (canInvoice(user)) {
    const invoices = listInvoices(user, {}).reverse(); // 발행일 오래된 순
    const group = (key, amountOf) => {
      const rows = invoices.filter((i) => invoiceTaxTab(i) === key);
      return {
        count: rows.length, amount: rows.reduce((n, i) => n + amountOf(i), 0), href: `/invoices?filter=${key}`,
        items: rows.map((i) => ({ title: i.title, sub: i.client_name || "", date: i.issued_date || "", amount: amountOf(i), href: `/invoices/${i.id}` })),
      };
    };
    out.push({ key: "tax", ...group("todo", (i) => Number(i.amount) || 0) });
    out.push({ key: "collect", ...group("done", balanceOf) });
  }
  if (canPayout(user)) {
    const workers = unpaidWorkers(owner);
    const noRate = (s) => s.items.filter((i) => !i.rate).length;
    const sum = (f) => workers.reduce((n, x) => n + f(x.s), 0);
    out.push({
      key: "payout", count: sum((s) => s.unpaidCount), amount: sum((s) => s.unpaidAmt), noRate: sum(noRate), href: "/workers",
      items: workers.map(({ w, s }) => ({ title: w.name, count: s.unpaidCount, amount: s.unpaidAmt, noRate: owner ? noRate(s) : 0, href: `/workers/${w.id}` })),
    });
  }
  return out.filter((t) => t.count).map((t) => ({ ...t, items: t.items.slice(0, PREVIEW) }));
}

const SHORTCUTS = 5; // 왼쪽 메뉴의 묶음마다 보일 줄 수

/** 왼쪽 메뉴의 바로가기 — 일정이 가까운 프로젝트와, 이미 한 일 중 청구가 안 된 프로젝트(오래된 것부터). 대표는 계산서 발행할 청구서와 지급할 작업자. */
function sidebarShortcuts(user) {
  if (!user) return { upcoming: [], billable: [] };
  if (isOwner(user)) {
    const tax = !canInvoice(user) ? [] : listInvoices(user, {}).filter((i) => invoiceTaxTab(i) === "todo").reverse().slice(0, SHORTCUTS)
      .map((i) => ({ title: i.title, note: i.issued_date ? formatYmdShort(i.issued_date) : "", href: `/invoices/${i.id}?return=${encodeURIComponent("/invoices?filter=todo")}` }));
    const payout = !canPayout(user) ? [] : unpaidWorkers(true).slice(0, SHORTCUTS).map(({ w, s }) => ({ title: w.name, note: String(s.unpaidCount), href: `/workers/${w.id}` }));
    return { upcoming: [], billable: [], tax, payout };
  }
  const upcoming = db().prepare(
    `SELECT p.id, p.title, MIN(s.session_date) AS date FROM sessions s JOIN projects p ON p.id = s.project_id
     WHERE s.session_date >= ? AND s.status <> '취소' GROUP BY p.id ORDER BY date, MIN(s.start_time), p.id LIMIT ?`
  ).all(todayYmd(), SHORTCUTS)
    .map((p) => ({ title: p.title, note: p.date === todayYmd() ? "오늘" : formatYmdShort(p.date), href: `/projects/${p.id}` }));
  const billable = !canBill(user) ? [] : listBillableItems(user, { pastOnly: true }).groups.slice(0, SHORTCUTS)
    .map((g) => ({ title: g.project.title, note: String(g.items.length), href: `/projects/${g.project.id}?tab=invoice` }));
  return { upcoming, billable };
}

module.exports = { weekSessions, todoList, sidebarShortcuts };
