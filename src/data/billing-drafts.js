"use strict";

/**
 * 청구처별 청구 초안(개편 6단계, 2026-12-27 — docs/redesign/06-billing-drafts.md).
 * 초안은 **저장하지 않는다** — 열 때마다 청구 대기함(listBillableItems)에서 계산하므로 항목이 늘거나 청구되면 바로 반영된다.
 * 발행 규칙은 여기 없다(createInvoice가 유일). 이 모듈은 '무엇을 누구에게 묶어 보여 줄까'와 참고 금액만 안다.
 */

const { db } = require("../db");
const { todayYmd, formatYmdShort, minutesBetween, durationKo, daysSpan } = require("../lib/date");
const { getParty } = require("./parties");
const { listBillableItems, payerDocMissing, payerDisplayName } = require("./invoices");

const pad2 = (n) => String(n).padStart(2, "0");

/** 'YYYY-MM' 유효하면 그대로, 아니면 "". */
function cleanMonth(v) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(v || ""));
  return m && Number(m[2]) >= 1 && Number(m[2]) <= 12 ? m[0] : "";
}
function shiftMonth(ym, n) {
  const t = Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1 + n;
  return `${Math.floor(t / 12)}-${pad2((t % 12) + 1)}`;
}
function monthEnd(ym) {
  return `${ym}-${pad2(new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).getUTCDate())}`;
}
/** 기본으로 여는 달 — 1~15일이면 지난달(월초에 지난달 것을 청구한다), 16일부터 이번 달. */
function defaultDraftMonth(today = todayYmd()) {
  const ym = today.slice(0, 7);
  return Number(today.slice(8, 10)) <= 15 ? shiftMonth(ym, -1) : ym;
}

/**
 * 프로젝트별 청구처 추정 — **과거에 실제로 청구한 기록만** 근거로 쓴다('제작/운영 = 결제자' 가정은 2026-07-15 폐기).
 *  1) 이 프로젝트의 가장 최근 청구서 청구처
 *  2) 제작/운영이 같은 프로젝트들의 최근 12개월 청구처가 전부 같으면 그곳
 *  3) 제작/운영이 **비어 있을 때만** 소속 → 아티스트로 같은 판정
 * 🔒 3)의 조건을 풀지 말 것 — 운영 기록 역검증(2026-12-27, 청구서 160건)에서 이 규칙은 맞음 86·틀림 0·미정 75였고,
 *    제작/운영이 있는데 그 기록이 없다고 소속·아티스트로 내려가면 틀림이 4건 생겼다. 틀린 추정은 '미정'보다 해롭다.
 * @returns {Map<number, number>} projectId → payerId(추정 못 하면 없음)
 */
function guessPayers(projects, today = todayYmd()) {
  const out = new Map();
  if (!projects.length) return out;
  const since = `${Number(today.slice(0, 4)) - 1}${today.slice(4)}`;
  // (청구서, 프로젝트) 쌍 — 프로젝트는 라인에서 파생하고, 라인 연결이 없는 옛 청구서는 invoices.project_id로.
  const rows = db().prepare(
    `SELECT x.payer_id, x.issued_date, p.id AS pid, p.production_id, p.agency_id, p.artist_id
       FROM (SELECT i.id, i.payer_id, i.issued_date, i.project_id AS pid FROM invoices i WHERE i.project_id IS NOT NULL
             UNION
             SELECT i.id, i.payer_id, i.issued_date, COALESCE(s.project_id, t.project_id) AS pid
               FROM invoice_items ii JOIN invoices i ON i.id = ii.invoice_id
               LEFT JOIN sessions s ON s.id = ii.session_id
               LEFT JOIN track_tasks t ON t.id = ii.task_id) x
       JOIN projects p ON p.id = x.pid
      WHERE x.payer_id IS NOT NULL
      ORDER BY x.issued_date DESC, x.id DESC`
  ).all();
  const recent = rows.filter((r) => String(r.issued_date || "") >= since);
  for (const p of projects) {
    const own = rows.find((r) => r.pid === p.id);
    if (own) { out.set(p.id, Number(own.payer_id)); continue; }
    for (const col of p.production_id ? ["production_id"] : ["agency_id", "artist_id"]) {
      if (!p[col]) continue;
      const payers = new Set(recent.filter((r) => r[col] === p[col]).map((r) => Number(r.payer_id)));
      if (!payers.size) continue;
      if (payers.size === 1) out.set(p.id, [...payers][0]);
      break; // 기록이 갈리면 더 약한 근거로 내려가지 않는다
    }
  }
  return out;
}

/**
 * 청구처별 초안 — 그 달 말일까지의 미청구 전부(이전 달에 빠뜨린 것 포함, 오늘 이후 세션 제외).
 * @param {object} f month='YYYY-MM'(없으면 기본 달), q=프로젝트 검색, showWaived
 * @returns {{month, drafts:Array<{payer:{id,name,missing}, groups, keys, count, early}>, undecided:Array<{project, items, keys, count, early}>, count, laterCount, postprod}}
 */
function listBillingDrafts(user, f = {}) {
  const month = cleanMonth(f.month) || defaultDraftMonth();
  const start = `${month}-01`;
  const base = { q: f.q, showWaived: f.showWaived };
  const r = listBillableItems(user, { ...base, to: monthEnd(month), pastOnly: true });
  const guess = guessPayers(r.groups.map((g) => g.project));
  const stat = (items) => {
    const live = items.filter((i) => !i.waived);
    return { keys: live.map((i) => i.key), count: live.length, early: live.filter((i) => i.sortDate && i.sortDate < start).length };
  };
  const byPayer = new Map(); // 삽입 순서 = 가장 오래된 미청구가 있는 청구처부터(listBillableItems의 프로젝트 순서)
  const undecided = [];
  for (const g of r.groups) {
    const payer = guess.has(g.project.id) ? getParty(guess.get(g.project.id)) : null;
    if (!payer) { undecided.push({ ...g, ...stat(g.items) }); continue; }
    if (!byPayer.has(payer.id)) byPayer.set(payer.id, { payer: { id: payer.id, name: payerDisplayName(payer), missing: payerDocMissing(payer) }, groups: [] });
    byPayer.get(payer.id).groups.push(g);
  }
  const drafts = [...byPayer.values()].map((d) => ({ ...d, ...stat(d.groups.flatMap((g) => g.items)) }));
  const count = [...drafts, ...undecided].reduce((n, d) => n + d.count, 0);
  // 이 화면에 안 올라온 나머지(다음 달 것·오늘 이후 세션) — 사라진 게 아니라고 알려 주기 위한 수.
  const total = listBillableItems(user, { q: f.q }).count;
  return { month, drafts, undecided, count, laterCount: Math.max(0, total - count), postprod: r.postprod };
}

/**
 * 참고 금액 — 이 청구처에 가장 최근 청구한 **같은 종류** 1건(세션=세션 종류, 작업=작업 종류). 다른 청구처 금액은 쓰지 않는다.
 * 🔒 작성 화면의 금액칸을 채우지 않는다(2026-10-14 '미리 적힌 금액이 헷갈린다') — 칸 옆에 보여 주고 누를 때만 들어간다.
 * @param {Array<{kind:string,id:number}>} lines
 * @returns {Object<string,{amount:number,text:string}>} 's12'·'t34' → 참고 금액
 */
function lastAmounts(payerId, lines) {
  const out = {};
  if (!Number(payerId)) return out;
  const d = db();
  // 옛 청구서는 세션 하나가 여러 줄(기본가·초과)로 나뉘어 있을 수 있어 청구서 안에서 합친다.
  const sessionSql = d.prepare(
    `SELECT SUM(ii.amount) AS amount, i.discount_amount, s.session_date AS date, s.start_time, s.end_time, s.all_day, s.end_date
       FROM invoice_items ii JOIN invoices i ON i.id = ii.invoice_id JOIN sessions s ON s.id = ii.session_id
      WHERE i.payer_id = ? AND s.session_type = ?
      GROUP BY i.id, s.id HAVING SUM(ii.amount) > 0
      ORDER BY i.issued_date DESC, i.id DESC, s.session_date DESC, s.id DESC LIMIT 1`
  );
  const taskSql = d.prepare(
    `SELECT ii.amount, i.discount_amount, COALESCE(i.issued_date, ii.item_date) AS date
       FROM invoice_items ii JOIN invoices i ON i.id = ii.invoice_id
      WHERE i.payer_id = ? AND ii.task_type = ? AND ii.amount > 0
      ORDER BY i.issued_date DESC, i.id DESC, ii.id DESC LIMIT 1`
  );
  const cache = new Map();
  for (const l of lines) {
    if (l.kind !== "session" && l.kind !== "task") continue;
    const isS = l.kind === "session";
    const row = isS ? d.prepare("SELECT session_type AS type FROM sessions WHERE id = ?").get(Number(l.id)) : d.prepare("SELECT task_type AS type FROM track_tasks WHERE id = ?").get(Number(l.id));
    if (!row) continue;
    const ck = `${l.kind}:${row.type}`;
    if (!cache.has(ck)) {
      const h = (isS ? sessionSql : taskSql).get(Number(payerId), row.type);
      if (!h) cache.set(ck, null);
      else {
        let len = "";
        if (isS && h.all_day) { const n = h.end_date ? daysSpan(h.date, h.end_date) : 1; len = n > 1 ? `종일 ${n}일` : "종일"; }
        else if (isS) { const m = minutesBetween(h.start_time, h.end_time); len = m > 0 ? durationKo(m) : ""; }
        cache.set(ck, {
          amount: h.amount,
          text: [`지난번 ₩${Number(h.amount).toLocaleString("en-US")}`, len, h.date ? formatYmdShort(h.date) : "", h.discount_amount > 0 ? "할인 있던 청구서" : ""].filter(Boolean).join(" · "),
        });
      }
    }
    if (cache.get(ck)) out[`${isS ? "s" : "t"}${Number(l.id)}`] = cache.get(ck);
  }
  return out;
}

module.exports = { listBillingDrafts, guessPayers, lastAmounts, defaultDraftMonth, cleanMonth, shiftMonth };
