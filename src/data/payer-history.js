"use strict";

/**
 * 과거 청구 기록으로 알 수 있는 것 — 프로젝트의 예상 청구처와 참고 금액(docs/redesign/06-billing-drafts.md).
 * 청구 대기 목록(listBillingInbox)은 저장하지 않고 열 때마다 계산한다. 발행 규칙은 여기 없다(createInvoice가 유일).
 */

const { db } = require("../db");
const { todayYmd, formatYmdShort, minutesBetween, durationKo, daysSpan } = require("../lib/date");
const { getParty } = require("./parties");
const { listBillableItems, payerDocMissing, payerDisplayName } = require("./invoices");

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
 * 청구 대기 목록 — 프로젝트마다 예상 청구처(payer, 모르면 null)와 지금 청구할 것의 키(due)를 붙인다.
 * 🔒 count = 지금 청구할 것(날짜가 안 된 세션·청구 안 함 제외) — 탭·'오늘'의 숫자와 같다.
 * 검색은 프로젝트에 적힌 이름뿐 아니라 예상 청구처 이름으로도 찾는다(회사별로 묶어 보이므로 보이는 이름은 찾아져야 한다).
 * @param {object} f q=검색, projectId=한 프로젝트만, showWaived
 */
function listBillingInbox(user, f = {}) {
  const base = { projectId: f.projectId, showWaived: f.showWaived };
  const q = String(f.q || "").trim().toLowerCase();
  const r = listBillableItems(user, base);
  const hit = q ? listBillableItems(user, { ...base, q }) : r;
  const hitIds = new Set(hit.groups.map((g) => g.project.id));
  const guess = guessPayers(r.groups.map((g) => g.project));
  const groups = r.groups.map((g) => {
    const p = guess.has(g.project.id) ? getParty(guess.get(g.project.id)) : null;
    return {
      ...g,
      payer: p ? { id: p.id, name: payerDisplayName(p), missing: payerDocMissing(p) } : null,
      due: g.items.filter((i) => !i.waived && !i.future).map((i) => i.key),
    };
  }).filter((g) => hitIds.has(g.project.id) || (g.payer && g.payer.name.toLowerCase().includes(q)));
  return { groups, count: groups.reduce((n, g) => n + g.due.length, 0), postprod: hit.postprod };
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

module.exports = { listBillingInbox, guessPayers, lastAmounts };
