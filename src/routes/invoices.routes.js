"use strict";

const express = require("express");
const { db } = require("../db");
const { requireBilling, requireInvoice, canBill, canInvoice } = require("../auth");
const { normalizeTaxStatus, normalizeDocType, DOC_TYPES, docNumberWithType } = require("../config");
const { cleanYmd } = require("../lib/forms");
const {
  listInvoices,
  invoiceCsv,
  getInvoiceForUser,
  listInvoiceItemsForInvoice,
  balanceOf,
  invoiceTaxTab,
  deleteInvoice,
  getStudioInfo,
  getStudioLogo,
  getParty,
  getClientFile,
  listOrgContacts,
  snapshotPayer,
  refreshedPayerSnapshot,
  payerSnapshotChanged,
  ensureInvoiceNumber,
  recomputePaid,
  listBillableItems,
  listBillingDrafts,
  lastAmounts,
  defaultDraftMonth,
  cleanMonth,
  shiftMonth,
  composeLinesForKeys,
  createInvoice,
  invoicePreviewDraft,
  getProjectForUser,
  projectsForInvoice,
} = require("../data");
const { inboxPage, draftsPage, nextDraftBanner, composePage, billingTabs, invoicePreviewErrorPage } = require("../views.billing");
const { parseMoney } = require("../lib/forms");
const { notifyInvoiceIssued } = require("../notify");
const { layout, pageHeader, esc, formatKRW, flashBanner, errorPage, emptyState, capList, filterChips, searchBox, copyable, dateCombo } = require("../views");
const { invoiceTable, invoiceBulkBar, payerInfoCard, taxToggleButtons } = require("../views.invoices");
const { formatYmdShort, todayYmd } = require("../lib/date"); // ddayLabel 미사용(마감일 개념 삭제, 2026-07-05)
const { asyncHandler } = require("../lib/async");
const { logAudit } = require("../lib/audit"); // 파괴적·재무 액션 기록(fail-safe)
const { safePath } = require("../lib/nav"); // open-redirect 차단(공용, test/nav.test.js)
const { renderInvoicePdf } = require("../invoice-pdf");

const router = express.Router();

/**
 * 변경 후 복귀 경로: 폼이 보낸 return이 안전하면 그쪽, 아니면 fallback(청구 상세).
 * extra(예: {open: newId})를 쿼리에 덧붙이고 flash로 마무리.
 */
function returnTo(req, fallback, flash, extra) {
  let path = safePath(req.body && req.body.return) || fallback;
  const params = Object.assign({}, extra, { flash });
  for (const [k, val] of Object.entries(params)) {
    path += (path.includes("?") ? "&" : "?") + k + "=" + encodeURIComponent(val);
  }
  return path;
}

// (수동 청구 생성 폼·resolveInvoiceRefs·projectOptions는 2026-07-08 폐지 — 청구는 프로젝트 청구 탭에서만 생성.
//  임의(커스텀) 청구가 필요해지면 그때 다시 빌드하기로 사용자 결정.)

// ── 목록(URL = 필터) ──

// ── 기간 필터(2026-08-03 사용자 요청 — 부가세는 분기 단위라 연/월로는 세 번 받아 붙여야 했다) ──
const pad2 = (n) => String(n).padStart(2, "0");
const lastDayOf = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate(); // m=1~12
const monthRange = (y, from, to) => ({ from: `${y}-${pad2(from)}-01`, to: `${y}-${pad2(to)}-${pad2(lastDayOf(y, to))}` });

/** 기간 프리셋 — 이름 → {from,to}. '전체'는 null(조건 없음). */
function periodPresets() {
  const today = todayYmd();
  const y = Number(today.slice(0, 4));
  const q = Math.floor((Number(today.slice(5, 7)) - 1) / 3) + 1; // 1~4
  const prevQ = q === 1 ? { y: y - 1, q: 4 } : { y, q: q - 1 };
  const qr = (yy, qq) => monthRange(yy, (qq - 1) * 3 + 1, (qq - 1) * 3 + 3);
  return [
    { key: "", label: "전체", range: null },
    { key: "q", label: `${q}분기`, range: qr(y, q) },
    { key: "pq", label: `${prevQ.q}분기${prevQ.y !== y ? ` (${prevQ.y})` : ""}`, range: qr(prevQ.y, prevQ.q) },
    { key: "y", label: `${y}년`, range: monthRange(y, 1, 12) },
    { key: "py", label: `${y - 1}년`, range: monthRange(y - 1, 1, 12) },
  ];
}

/**
 * 🔒 목록 화면과 CSV가 **이 함수 하나로** 걸러진다. 갈리면 "화면엔 12건인데 파일엔 30건"이 되고,
 * 그 순간 파일을 신고 자료로 못 쓴다(무엇이 빠졌는지 사람이 알 수 없다).
 * 기간은 **발행일** 기준 — 세무 신고가 발행일로 이뤄지고 청구 목록 정렬 기준도 발행일이다.
 */
// preloadedRows(선택, 2026-08-22 감사): 이미 listInvoices(user,{})를 불러온 호출부가 그 배열을 넘기면
// 다시 조회하지 않는다 — 청구 목록 라우트가 같은 전체 목록을 요청당 3번(allRows + 이 함수 2회 호출) 읽던 것.
function filteredInvoices(user, { filter = "all", q = "", from = "", to = "" } = {}, preloadedRows = null) {
  let rows = preloadedRows || listInvoices(user, {});
  if (filter !== "all") rows = rows.filter((i) => invoiceTaxTab(i) === filter);
  if (from || to) {
    rows = rows.filter((i) => {
      const d = String(i.issued_date || "");
      if (!d) return false; // 발행일이 없으면 어느 기간에도 못 넣는다(기간을 고른 순간 판단 불가는 제외가 맞다)
      return (!from || d >= from) && (!to || d <= to);
    });
  }
  if (q) {
    const ql = q.toLowerCase();
    rows = rows.filter((i) =>
      (i.title || "").toLowerCase().includes(ql) ||
      (i.invoice_number || "").toLowerCase().includes(ql) ||
      (i.client_name || "").toLowerCase().includes(ql));
  }
  return rows;
}

// 기간 필터의 유효 날짜 검증은 lib/forms.cleanYmd(달력상 실재하는 날짜인지까지 확인) 공용 사용
// — 2026-08-22 감사: 이 파일만 정규식 형식 검사뿐이라 2026-13-45 같은 존재하지 않는 날짜가
// 조용히 통과했다(세무사 제출용 CSV라 조용한 오차가 특히 나쁘다).

// ── 청구 내역 CSV(세무사·홈택스 제출용, 2026-08-03) ──
// 🔒 **화면에서 보고 있는 그대로** 내려준다 — 같은 filteredInvoices를 쓰므로 목록 건수와 파일 줄 수가 같다.
// 권한은 requireInvoice(대표·치프) — 사업자번호·발행 이메일이 들어가므로 목록(requireBilling)보다 좁힌다.
router.get("/export.csv", requireInvoice, (req, res) => {
  const filter = ["todo", "done", "paid"].includes(req.query.filter) ? req.query.filter : "all";
  const from = cleanYmd(req.query.from);
  const to = cleanYmd(req.query.to);
  const rows = filteredInvoices(req.user, { filter, q: (req.query.q || "").toString().trim(), from, to });
  const label = { all: "전체", todo: "발행필요", done: "발행완료", paid: "입금완료" }[filter];
  const period = from || to ? `_${from || "처음"}~${to || "끝"}` : "";
  const fname = `청구내역_${label}${period}.csv`;
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(fname)}`);
  res.setHeader("Cache-Control", "no-store"); // 거래처 사업자번호·금액 = 민감
  res.send(invoiceCsv(rows));
});

// ── 청구 대기함(개편 3단계, 2026-10-13 — docs/redesign/03-billing-inbox.md) ──
// 모든 프로젝트의 미청구 세션·작업 → 골라서(GET /invoices/new?items=…) → 작성 → 발행(POST /invoices).
function inboxFilters(q) {
  return {
    q: String(q.q || "").trim(),
    from: cleanYmd(q.from),
    to: cleanYmd(q.to),
    pastOnly: q.past === "1",
    showWaived: q.waived === "1",
    projectId: Number(q.project) || null,
  };
}
// 보기 = 청구처별 초안(기본, 개편 6단계) | 프로젝트별. 프로젝트별에만 있는 조건(프로젝트·기간·지난 일정만)이 실린 링크는 프로젝트별로.
router.get("/inbox", requireBilling, (req, res) => {
  const filters = inboxFilters(req.query);
  const byProject = req.query.view === "project" || (req.query.view !== "payer" && !!(filters.projectId || filters.from || filters.to || filters.pastOnly));
  if (!byProject) {
    const thisMonth = todayYmd().slice(0, 7);
    const asked = cleanMonth(req.query.month);
    const month = asked && asked <= thisMonth ? asked : defaultDraftMonth();
    const drafts = listBillingDrafts(req.user, { month, q: filters.q, showWaived: filters.showWaived });
    const body = draftsPage({ ...drafts, user: req.user, filters, ret: safePath(req.originalUrl) || "/invoices/inbox", prevMonth: shiftMonth(month, -1), nextMonth: month < thisMonth ? shiftMonth(month, 1) : "" });
    return res.send(layout({ title: "청구 대기", user: req.user, current: "/invoices/inbox", body: flashBanner(req.query) + body, wide: true }));
  }
  const r = listBillableItems(req.user, filters);
  const ret = safePath(req.originalUrl) || "/invoices/inbox";
  res.send(layout({ title: "청구 대기", user: req.user, current: "/invoices/inbox", body: flashBanner(req.query) + inboxPage({ ...r, filters, ret, user: req.user }), wide: true }));
});

/** 작성 화면 제출값 → 라인 배열(인덱스 페어링: line_kind·line_id·line_date·line_desc·line_amount). */
function linesFromBody(b) {
  const arr = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]);
  const kinds = arr(b.line_kind), ids = arr(b.line_id), dates = arr(b.line_date), descs = arr(b.line_desc), amts = arr(b.line_amount);
  return kinds.map((k, i) => ({ kind: k, id: ids[i], date: String(dates[i] || "").trim(), description: descs[i], amount: amts[i] }));
}
/** 자유 줄 날짜 입력("10/3"·"2026-10-03" 등) → YYYY-MM-DD(올해 기준). 못 읽으면 빈 값. */
function normalizeLineDate(v, issued) {
  const s = String(v || "").trim();
  if (!s) return "";
  if (cleanYmd(s)) return s;
  const m = /^(\d{1,2})[./-](\d{1,2})$/.exec(s);
  if (!m) return "";
  const y = String(issued || todayYmd()).slice(0, 4);
  return cleanYmd(`${y}-${String(m[1]).padStart(2, "0")}-${String(m[2]).padStart(2, "0")}`) || "";
}
function composeOpts(b) {
  const issueDate = cleanYmd(b.issued_date);
  return {
    payerId: (b.client_id ? Number(b.client_id) : null) || (b.payer_contact_id ? Number(b.payer_contact_id) : null),
    title: b.title,
    titleMonth: cleanMonth(b.month),
    issueDate,
    discount: parseMoney(b.discount_amount),
    discountPct: b.discount_pct,
    vatIncluded: b.vat_included != null,
    lines: linesFromBody(b).map((l) => ({ ...l, date: normalizeLineDate(l.date, issueDate) })),
    confirmZero: b.confirm_zero_amount === "1",
    payerEmail: b.payer_email,
    payerEmailSet: b.payer_email_set === "1",
  };
}
const COMPOSE_ERRORS = {
  PAYER_REQUIRED: "청구처를 선택하세요. (제작/운영이 결제한다고 가정하지 않습니다 — 실제 결제하는 곳·사람을 고르세요.)",
  TASK_IDS_REQUIRED: "청구할 줄이 없습니다.",
  TASK_NOT_BILLABLE: "이미 청구됐거나 청구할 수 없는 항목이 있습니다. 청구 대기함에서 다시 고르세요.",
  CLIENT_NOT_FOUND: "선택한 청구처를 찾을 수 없습니다.",
  LINE_DESC_REQUIRED: "내용이 빈 줄이 있습니다. 내용을 적거나 그 줄을 빼세요.",
  TASK_AMOUNT_REQUIRED: "금액이 비었거나 0원인 줄이 있습니다. 그대로 발행하려면 확인 후 다시 시도하세요.",
  PAYER_TAX_INFO_REQUIRED: "청구처(회사)에 세금계산서 정보(사업자등록번호)가 없습니다. 업체 상세에서 입력한 뒤 발행하세요.",
  PAYER_CASH_RECEIPT_REQUIRED: "청구처(개인)에 세무 증빙 정보(현금영수증 번호 또는 사업자등록번호)가 없습니다. 청구처 상세에서 입력한 뒤 발행하세요.",
  PAYER_EMAIL_INVALID: "세금계산서 발행 이메일 형식이 올바르지 않습니다. (예: name@example.com)",
};
/** 작성 화면 렌더 — 처음(대기함에서 고른 키) 또는 오류로 되돌릴 때(제출한 줄·값 그대로). */
function renderCompose(req, res, { lines, projects, values = {}, month = "", error = "", skipped = 0, status = 200 }) {
  const ret = safePath(req.method === "POST" ? req.body.return : req.query.return) || "";
  const refs = lastAmounts(Number(values.client_id) || Number(values.payer_contact_id), lines);
  res.status(status).send(layout({ title: "청구서 작성", user: req.user, current: "/invoices/inbox", body: composePage({ lines, projects, values, month, refs, error, skipped, ret }) }));
}

router.get("/new", requireBilling, (req, res) => {
  const { lines, projects, skipped } = composeLinesForKeys(req.query.items);
  if (!lines.length) return res.redirect(`/invoices/inbox?view=${cleanMonth(req.query.month) ? `payer&month=${cleanMonth(req.query.month)}` : "project"}&notice=` + encodeURIComponent("청구할 항목이 없습니다. 이미 청구됐거나 고른 항목이 없어요.") + "&notice_warn=1");
  // payer = 초안 카드에 적힌 청구처. 그 카드를 보고 연 것이 '고른 것'이다(2026-12-27 사용자 결정) — 카드 밖에서는 여전히 미리 고르지 않는다.
  const payer = Number(req.query.payer) ? getParty(Number(req.query.payer)) : null;
  renderCompose(req, res, { lines, projects, skipped, month: cleanMonth(req.query.month), values: payer ? { client_id: payer.id } : {} });
});

// 작성 화면에서 청구처를 바꾸면 참고 금액도 그 청구처 것으로(JSON). items = 's12,t34'.
router.get("/last-amounts", requireBilling, (req, res) => {
  const lines = String(req.query.items || "").split(",").slice(0, 300)
    .map((k) => /^([st])(\d+)$/.exec(k)).filter(Boolean)
    .map((m) => ({ kind: m[1] === "s" ? "session" : "task", id: Number(m[2]) }));
  res.setHeader("Cache-Control", "private, no-store");
  res.json(lastAmounts(Number(req.query.payer), lines));
});

router.post("/", requireBilling, (req, res) => {
  const b = req.body;
  const opts = composeOpts(b);
  try {
    const inv = createInvoice(req.user, opts);
    if (!inv) return res.status(403).send(errorPage({ code: 403, title: "권한이 없습니다", message: "청구서를 만들 권한이 없습니다.", user: req.user }));
    notifyInvoiceIssued(inv); // 발행 알림(fail-safe·비차단)
    logAudit(req.user, "invoice.create", `#${inv.id} ${inv.title || ""} ${formatKRW(inv.amount || 0)}`);
    const month = cleanMonth(b.month);
    res.redirect(`/invoices/${inv.id}?flash=created${month ? `&draft=${month}` : ""}${safePath(b.return) ? `&return=${encodeURIComponent(b.return)}` : ""}`);
  } catch (e) {
    if (!COMPOSE_ERRORS[e.message]) throw e; // 알 수 없는 오류는 전역 핸들러로(검증 실패로 위장 방지)
    // 입력을 잃지 않게 같은 화면으로 되돌린다 — 대기함 항목 줄은 프로젝트(추천 칩)를 다시 찾는다.
    const keys = opts.lines.filter((l) => l.kind === "session" || l.kind === "task").map((l) => (l.kind === "session" ? "s" : "t") + Number(l.id));
    const ref = composeLinesForKeys(keys);
    const byKey = new Map(ref.lines.map((l) => [l.key, l]));
    const lines = opts.lines
      .filter((l) => l.kind === "free" ? String(l.description || "").trim() || String(l.amount || "").trim() : true)
      .map((l) => {
        if (l.kind === "free") return { kind: "free", description: l.description, amount: l.amount, date: l.date };
        const r = byKey.get((l.kind === "session" ? "s" : "t") + Number(l.id));
        return r ? { ...r, description: l.description, amount: l.amount } : null;
      })
      .filter(Boolean);
    renderCompose(req, res, { lines, projects: ref.projects, values: b, month: cleanMonth(b.month), error: COMPOSE_ERRORS[e.message], status: 400 });
  }
});

// 발행 전 미리보기 PDF(견적서·내역서·거래명세서) — 쓰기 없음. GET(폼 formmethod=get): Chrome PDF 뷰어의 '다운로드'가
// 같은 URL을 GET 재요청하므로. 유형·번호는 경로(:type/:name), 줄은 쿼리.
router.get("/preview/:type/:name", requireBilling, asyncHandler(async (req, res) => {
  let draft;
  try {
    draft = invoicePreviewDraft(req.user, composeOpts(req.query));
  } catch (e) {
    if (!COMPOSE_ERRORS[e.message]) throw e;
    return res.status(400).send(invoicePreviewErrorPage(req.user, COMPOSE_ERRORS[e.message]));
  }
  if (!draft) return res.status(403).send(errorPage({ code: 403, title: "권한이 없습니다", message: "", user: req.user }));
  const docType = normalizeDocType(req.params.type);
  const pdf = await renderInvoicePdf({ studio: getStudioInfo(), logo: getStudioLogo(), client: draft.client, invoice: draft.invoice, items: draft.items, docType });
  res.setHeader("Content-Type", "application/pdf");
  const fname = (docNumberWithType(draft.invoice.invoice_number, docType) || docType) + ".pdf";
  res.setHeader("Content-Disposition", `inline; filename="${fname}"; filename*=UTF-8''${encodeURIComponent(fname)}`);
  res.setHeader("Cache-Control", "private, no-store");
  res.send(pdf);
}));

router.get("/", requireBilling, (req, res) => {
  const user = req.user;
  const invoicer = canInvoice(user); // 계산서·입금 처리(상태 토글) = 대표·치프만
  const q = (req.query.q || "").toString().trim();
  // 상태 필터(2026-07-16 사용자 요청 — 탭 → 상태 컬럼 + 필터칩): 전체(기본) / 발행 필요(계산서 미발행) /
  // 발행 완료(계산서만 발행, 입금 전) / 입금완료. invoiceTaxTab이 각 인보이스의 상태 그룹(todo/done/paid)을 반환.
  const filter = ["todo", "done", "paid"].includes(req.query.filter) ? req.query.filter : "all";
  const from = cleanYmd(req.query.from);
  const to = cleanYmd(req.query.to);
  const allRows = listInvoices(user, {});
  // 상태 칩 건수는 **기간 안에서** 센다 — 기간을 걸어 두고 칩 숫자만 전체면 눌렀을 때 수가 안 맞는다.
  const inPeriod = filteredInvoices(user, { filter: "all", q, from, to }, allRows);
  const counts = { all: inPeriod.length, todo: 0, done: 0, paid: 0 };
  for (const i of inPeriod) counts[invoiceTaxTab(i)]++;
  const rows = filteredInvoices(user, { filter, q, from, to }, allRows);

  const totalDue = allRows.reduce((s, i) => s + (i.status === "발행" ? balanceOf(i) : 0), 0); // 미수금 합계=전체 기준(필터 무관)
  // 이번 달 발행액(VAT 포함) — status<>'미발행' & 발행일 YYYY-MM=이번 달(2026-07-18 사용자 요청).
  const thisMonth = todayYmd().slice(0, 7);
  const thisYear = todayYmd().slice(0, 4);
  const issuedInPeriod = (len, period) => allRows.reduce((s, i) => s + (i.status !== "미발행" && String(i.issued_date || "").slice(0, len) === period ? (i.amount || 0) : 0), 0);
  const thisMonthIssued = issuedInPeriod(7, thisMonth);
  const thisYearIssued = issuedInPeriod(4, thisYear); // 올해 발행액(VAT 포함, 2026-07-18 사용자 요청)

  // 🔒 기간은 상태 칩·검색·더보기·행 복귀 **전부**에 실어야 한다 — 한 곳만 빠져도 거기서 기간이 풀린다.
  const periodQ = (from ? `&from=${from}` : "") + (to ? `&to=${to}` : "");
  const qQ = q ? "&q=" + encodeURIComponent(q) : "";
  const chips = filterChips({
    chips: [
      { key: "all", label: `전체 ${counts.all}` },
      { key: "todo", label: `발행 필요 ${counts.todo}` },
      { key: "done", label: `발행 완료 ${counts.done}` },
      { key: "paid", label: `입금완료 ${counts.paid}` },
    ],
    activeKey: filter,
    hrefFn: (k) => `/invoices?filter=${k}${qQ}${periodQ}`,
  });
  // 기간 줄 = 프리셋(분기·연도) + 직접 입력. 부가세 신고 단위가 분기라 한 번에 잡히게 둔다.
  const presets = periodPresets()
    .map((p) => {
      const active = (p.range ? p.range.from : "") === from && (p.range ? p.range.to : "") === to;
      const href = `/invoices?filter=${filter}${qQ}` + (p.range ? `&from=${p.range.from}&to=${p.range.to}` : "");
      return `<a href="${href}" class="rounded-md px-2.5 py-1 text-sm ${active ? "bg-primary text-primary-fg" : "text-muted hover:text-fg"}">${esc(p.label)}</a>`;
    })
    .join("");
  const periodBar = `<div class="mb-3 flex flex-wrap items-center gap-x-2 gap-y-1.5">
      <span class="text-sm text-muted">기간</span>
      <div class="flex flex-wrap items-center gap-0.5 rounded-lg border border-border p-0.5">${presets}</div>
      <form method="get" action="/invoices" class="flex items-center gap-1.5">
        <input type="hidden" name="filter" value="${esc(filter)}" />
        ${q ? `<input type="hidden" name="q" value="${esc(q)}" />` : ""}
        ${dateCombo("from", from, { label: "시작 발행일", inputCls: "input w-[9rem] py-1.5 text-sm", placeholder: "시작일" })}
        <span class="text-muted">~</span>
        ${dateCombo("to", to, { label: "종료 발행일", inputCls: "input w-[9rem] py-1.5 text-sm", placeholder: "종료일" })}
        <button class="btn-ghost btn-sm shrink-0 whitespace-nowrap" type="submit">적용</button>
      </form>
    </div>`;

  const searchBar = searchBox({
    action: "/invoices",
    q,
    placeholder: "제목 · 청구번호 · 청구처 검색",
    label: "청구 검색",
    liveFilter: true, // 타이핑 시 로드된 표 행 즉시 필터(2026-07-16 사용자 요청). 검색 버튼=캡 넘는 서버 전체 검색.
    hidden: `<input type="hidden" name="filter" value="${esc(filter)}" />`
      + (from ? `<input type="hidden" name="from" value="${esc(from)}" />` : "")
      + (to ? `<input type="hidden" name="to" value="${esc(to)}" />` : ""),
  });
  const resultNote = q
    ? `<div class="mb-3 text-sm text-muted">"${esc(q)}" 결과 ${rows.length}건 · <a href="/invoices?filter=${filter}${periodQ}" class="text-primary hover:underline">검색 초기화</a></div>`
    : "";

  const retPath = `/invoices?filter=${filter}${qQ}${periodQ}`;
  // 목록 상한(2026-07-09 스케일 점검) — 입금완료가 해가 갈수록 누적되므로 기본 100건 + 더 보기.
  const cap = capList(rows, req.query, (n) => `${retPath}&limit=${n}`);
  const shown = cap.shown;
  // 행의 복귀 경로엔 limit(더 보기 상태)을 보존 — 안 실으면 100번째 이후 행을 처리하고 돌아올 때 기본 100건으로 리셋.
  const limitQ = Number(req.query.limit) > 0 ? `&limit=${Number(req.query.limit)}` : "";
  const ret = retPath + limitQ;
  const bulkBar = invoicer ? invoiceBulkBar(ret) : ""; // 대표·치프만 일괄 처리
  const list = shown.length
    ? `${invoicer ? bulkBar : ""}<div class="inv-table-wrap overflow-hidden rounded-lg border border-border/50 bg-surface">${invoiceTable(shown, { isInvoicer: invoicer, ret, filterList: true })}</div>${cap.more}`
    : q
      ? emptyState(`"${esc(q)}" 검색 결과가 없습니다.`, { card: true })
      : emptyState("청구 내역이 없습니다.", { card: true });

  // 상단 개요 3장(2026-07-18 사용자 요청): 미수금 합계 · 이번 달 발행액 · 올해 발행액. 탭(건수)과 안 겹치게 금액만.
  // '발행액'=발행(청구) 기준 발생주의(입금 아님·부가세 포함) — 매출(공급가·VAT 제외)은 매출 화면 전용(2026-07-19).
  // ⚠️ 카드 안에서 라벨은 줄이고(min-w-0 + 줄바꿈 허용) 금액은 안 줄인다(shrink-0) — 금액이 잘리면 못 읽는다.
  const statCard = (label, value, tone = "text-fg") => `<div class="card flex items-center justify-between gap-2">
      <span class="min-w-0 text-sm text-muted">${label}</span>
      <span class="tabular shrink-0 text-lg font-bold ${tone}">${formatKRW(value)}</span>
    </div>`;
  // 3열은 **lg부터**(2026-07-20 메인터넌스 실측): 사이드바가 나타나는 sm(640)~md 구간은 본문이 ~396px뿐이라
  // 3열이면 카드 한 칸이 124px로 쪼그라들어 금액(₩6,800,000 = 109px)이 카드 밖으로 삐져나갔다(640px에서 47px 넘침).
  const overview = `<div class="mb-4 grid gap-3 lg:grid-cols-3">
      ${statCard("미수금 합계", totalDue, totalDue > 0 ? "text-danger" : "text-fg")}
      ${statCard(`이번 달 발행액 <span class="font-normal opacity-70">· ${esc(String(Number(thisMonth.slice(5, 7))))}월</span>`, thisMonthIssued)}
      ${statCard(`올해 발행액 <span class="font-normal opacity-70">· ${esc(thisYear)}</span>`, thisYearIssued)}
    </div>`;

  const body = `
    ${flashBanner(req.query)}
    ${pageHeader({
      title: "청구",
      action: invoicer ? `<a href="/invoices/export.csv?filter=${filter}${qQ}${periodQ}" class="btn-ghost btn-sm">청구 CSV</a>` : "",
    })}
    ${billingTabs("list", { user })}
    ${overview}
    ${periodBar}
    ${chips}
    ${searchBar}
    ${resultNote}
    ${list}`;
  res.send(layout({ title: "청구", user, current: "/invoices/inbox", body, wide: true })); // 넓은 표 — 데스크톱 넓게(2026-07-16)
});

// (GET /new·POST / 수동 청구 라우트는 2026-07-08 폐지 — 청구 생성은 프로젝트 청구 탭 from-tasks 경로만.)

// ── 상세 ──
// 청구처 정보: 발행 시점 스냅샷(payer_snapshot) 우선 — 이후 클라이언트 정보가 바뀌어도 과거 청구서 표시/PDF 고정.
// 없으면(레거시 청구서) 실시간 party 폴백. { client, contacts } 반환.
function payerView(inv) {
  if (inv && inv.payer_snapshot) {
    try { const s = JSON.parse(inv.payer_snapshot); return { client: s, contacts: s.contacts || [] }; }
    catch (_e) { /* 파싱 실패 시 실시간 폴백 */ }
  }
  const client = inv && inv.payer_id ? getParty(inv.payer_id) : null;
  return { client, contacts: client ? listOrgContacts(client.id) : [] }; // 담당자로 지정된 사람만
}

router.get("/:id", requireBilling, (req, res) => {
  const inv = getInvoiceForUser(req.user, Number(req.params.id));
  if (!inv) return res.status(404).send(errorPage({ code: 404, title: "청구를 찾을 수 없습니다", message: "삭제되었거나 주소가 잘못되었습니다. 정정(삭제 후 재발행)된 청구일 수 있으니 청구 목록에서 최신 청구서를 확인하세요.", user: req.user }));
  const admin = canBill(req.user); // 보기·삭제 권한(치프·대표·스태프)
  const canProcess = canInvoice(req.user); // 계산서·입금 처리 = 대표·치프
  // 목록에서 넘어온 복귀 경로(?return= — 보던 탭·검색·open 카드 보존, 2026-07-08 사용자 요청
  // '입금완료 탭에서 상세 갔다가 뒤로 가면 발행 필요로 떨어짐'). 내부 절대경로만(safePath), 없으면 기본 목록.
  const backHref = safePath(req.query.return) || "/invoices";
  // 상세에서 계산서·입금 토글 후에도 상세로 복귀하되 return을 유지해 백링크가 계속 원래 탭을 가리키게.
  const selfRet = `/invoices/${inv.id}` + (backHref !== "/invoices" ? `?return=${encodeURIComponent(backHref)}` : "");
  const itemBundle = listInvoiceItemsForInvoice(req.user, inv.id);
  const items = itemBundle ? itemBundle.rows : [];
  const pdfTypes = DOC_TYPES; // 3종 모두 상태 무관 발행 허용(미발행 초안도 견적서·내역서·거래명세서)
  // 청구처 정보(대표자·사업자번호·담당자 연락처) — 발행 시점 스냅샷 우선(payerView). biz_license 파일 링크만 실시간(현재 첨부).
  const { client: payerClient, contacts: payerContacts } = payerView(inv);
  // 발행 후 클라이언트 정보가 바뀐 경우에만 카드 우하단에 경고 + 새로고침(스냅샷만 현재 정보로 갱신 — 금액·항목·번호 불변, 2026-07-08 사용자 요청).
  const payerStaleFooter = payerSnapshotChanged(inv)
    ? `<div class="mt-2 flex flex-wrap items-center justify-end gap-2 border-t border-border pt-2">
         <span aria-hidden="true">⚠️</span>
         <span class="text-xs text-warning">청구처 정보가 업데이트되었습니다 — 아래는 발행 당시 정보입니다.</span>
         <form method="post" action="/invoices/${inv.id}/refresh-payer"><input type="hidden" name="return" value="${esc(selfRet)}" /><button class="btn-ghost btn-sm" type="submit">새로고침</button></form>
       </div>`
    : "";
  const payerCard = payerClient
    ? payerInfoCard(payerClient, payerContacts, payerClient.id ? !!getClientFile(payerClient.id, "biz_license") : false, { footer: payerStaleFooter, returnTo: selfRet })
    : "";

  // 행 자체엔 줄 없음(2026-07-08 사용자 요청 '청구번호-발행일, 소계-VAT-총액 사이 줄 없애줘') — 구분선은 그룹 래퍼(border)로만.
  const row = (label, value) =>
    `<div class="flex justify-between py-1.5"><span class="text-sm text-muted">${esc(label)}</span><span class="text-sm font-medium">${value}</span></div>`;

  // PDF 발행 + 계산서·입금 처리(대표·치프만)를 한 줄에(2026-07-06 사용자 요청 — 이전엔 각자 border-t로 줄이 나뉘어 있었음).
  // 왼쪽=PDF 발행(항상), 오른쪽=처리 토글 버튼 2개(canProcess만, 청구 목록 '발행 필요' 카드와 동일한 taxToggleButtons 공용).
  const pdfSection = `
      <div class="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
        <div class="flex flex-wrap items-center gap-1.5">
          <span class="text-xs text-muted">PDF 발행:</span>
          ${pdfTypes.map((t) => `<a href="/invoices/${inv.id}/statement/${encodeURIComponent(docNumberWithType(inv.invoice_number, t) || t)}.pdf?type=${encodeURIComponent(t)}" class="btn-ghost btn-sm" target="_blank" rel="noopener">${esc(t)}</a>`).join("")}
        </div>
        ${canProcess ? `<div class="flex flex-wrap gap-2">${taxToggleButtons(inv, selfRet)}</div>` : ""}
      </div>`;
  // 삭제(치프·대표·스태프=canBill). 청구 생성자가 잘못 만든 청구를 정리.
  const deleteBlock = admin
    ? `
    <div class="card mt-3 flex flex-wrap items-center gap-2">
      <form method="post" action="/invoices/${inv.id}/delete" data-confirm="이 청구를 삭제할까요? 발행한 청구는 수정 대신 삭제 후 다시 발행합니다."><button class="btn-ghost btn-sm text-danger">삭제</button></form>
      <span class="text-xs text-muted">수정이 필요하면 삭제 후 다시 발행하세요.</span>
    </div>`
    : "";

  // 레이아웃(2026-07-05 사용자 요청, 2026-07-08 순서 재배치 '헷갈린다'): 청구처 정보 최상단 →
  // 통합 카드(청구번호 → 발행일 → 프로젝트 → 청구 항목 → 소계·할인·VAT·총액[영수증식 아래 합산] → PDF·처리) → 메모 → 삭제.
  const body = `
    ${flashBanner(req.query)}
    ${cleanMonth(req.query.draft) ? nextDraftBanner(listBillingDrafts(req.user, { month: req.query.draft })) : ""}
    ${pageHeader({ title: inv.title, back: { href: backHref, label: backHref.startsWith("/projects/") ? "프로젝트" : "청구" } })}
    ${payerCard}
    <div class="card mt-3">
      <div class="border-b border-border pb-1">
        ${inv.invoice_number ? row("청구번호", esc(inv.invoice_number)) : ""}
        ${row("발행일", inv.issued_date ? esc(formatYmdShort(inv.issued_date)) : "<span class='text-muted'>미정</span>")}
        ${inv.project_id
          ? (inv.project_title ? row("프로젝트", `<a href="/projects/${inv.project_id}" class="text-primary hover:underline">${esc(inv.project_title)}</a>`) : "")
          : (() => { const ps = projectsForInvoice(inv.id); return ps.length ? row("프로젝트", ps.map((x) => `<a href="/projects/${x.id}" class="text-primary hover:underline">${esc(x.title)}</a>`).join(", ")) : ""; })()}
      </div>
      ${invoiceItemsSection(items)}
      <div${items.length ? ' class="border-t border-border pt-1"' : ' class="pt-1"'}>
        ${items.length ? row("소계", copyable(String(items.reduce((s, it) => s + (it.amount || 0), 0)), { display: formatKRW(items.reduce((s, it) => s + (it.amount || 0), 0)) })) : ""}
        ${inv.discount_amount ? row("할인", copyable(String(inv.discount_amount), { cls: "text-success", display: `-${formatKRW(inv.discount_amount)}` })) : ""}
        ${inv.tax_amount ? row("VAT", copyable(String(inv.tax_amount), { display: formatKRW(inv.tax_amount) })) : ""}
        ${row("총액", copyable(String(inv.amount || 0), { cls: "text-base font-semibold", display: formatKRW(inv.amount) }))}
      </div>
      ${pdfSection}
    </div>
    ${inv.memo ? `<div class="card mt-3"><div class="mb-1 text-sm text-muted">메모</div><div class="whitespace-pre-wrap text-sm">${esc(inv.memo)}</div></div>` : ""}
    ${deleteBlock}`;
  res.send(layout({ title: inv.title, user: req.user, current: "/invoices/inbox", body, recent: { cat: "청구", label: inv.invoice_number || inv.title, href: `/invoices/${inv.id}` } }));
});

// ── 거래명세서 PDF (발행/입금완료 또는 견적서 타입은 미발행도 허용. PII → 인증 필수·no-store·즉석 스트리밍) ──
router.get(["/:id/statement.pdf", "/:id/statement/:name"], requireBilling, asyncHandler(async (req, res) => {
  let inv = getInvoiceForUser(req.user, Number(req.params.id));
  if (!inv) return res.status(404).send(errorPage({ code: 404, title: "청구를 찾을 수 없습니다", message: "삭제되었거나 주소가 잘못되었습니다. 정정(삭제 후 재발행)된 청구일 수 있으니 청구 목록에서 최신 청구서를 확인하세요.", user: req.user }));
  const docType = normalizeDocType(req.query.type);
  inv = ensureInvoiceNumber(inv); // 수동 발행분도 채번 보장(발행/입금완료 한정, 내부 가드 있음)
  // 3종 문서(견적서·내역서·거래명세서) 모두 상태 무관 발행 허용 — 참고용 문서라 미발행 초안에서도 뽑을 수 있게(사용자 요청).
  const bundle = listInvoiceItemsForInvoice(req.user, inv.id);
  const items = bundle ? bundle.rows : [];
  const client = payerView(inv).client || { name: inv.client_name || "" }; // 발행 시점 스냅샷 우선(레거시=실시간/JOIN 폴백)
  const pdf = await renderInvoicePdf({ studio: getStudioInfo(), logo: getStudioLogo(), client, invoice: inv, items, docType });
  res.setHeader("Content-Type", "application/pdf");
  const fname = (docNumberWithType(inv.invoice_number, docType) || docType) + ".pdf"; // 다운로드 파일명 = 문서번호(견적서=OMG-EST-…), 미발행 초안은 유형명
  res.setHeader("Content-Disposition", `inline; filename="${fname}"; filename*=UTF-8''${encodeURIComponent(fname)}`);
  res.setHeader("Cache-Control", "private, no-store");
  res.send(pdf);
}));

/** 청구 항목 섹션 — 통합 카드 내부용(카드 래퍼 없음, 2026-07-05 재배치: 청구번호·금액과 같은 카드). */
function invoiceItemsSection(items) {
  if (!items.length) return "";
  const rows = items
    .map(
      (item) => `
      <div class="flex items-start justify-between gap-3 py-1.5">
        <div class="min-w-0">
          <div class="text-sm">${copyable(item.description, { cls: "font-medium" })}</div>
          <div class="mt-0.5 text-xs text-muted">${esc(String(item.quantity))} x ${formatKRW(item.unit_price)}</div>
        </div>
        ${copyable(String(item.amount || 0), { cls: "shrink-0 text-sm font-semibold", display: formatKRW(item.amount) })}
      </div>`
    )
    .join("");
  // border-t 없음(2026-07-06 사용자 리포트 '프로젝트랑 청구 항목 사이에 줄이 2개') — 바로 위 row()가 이미
  // border-b를 그리므로 여기서 또 border-t를 그으면 사실상 같은 자리에 선이 두 겹으로 겹쳐 보인다.
  // 헤더 우측 '공급가'는 제거(2026-07-08 사용자 요청) — 항목 아래 '소계' 행이 그 역할(supply는 라우트에서 소계 행으로 렌더).
  return `
    <div class="mt-3">
      <h2 class="mb-2 font-display text-base font-semibold">청구 항목</h2>
      ${rows}
    </div>`;
}

// ── 수정 라우트 없음: 발행=확정 원칙. 발행된 청구의 내용 변경은 삭제(POST /:id/delete) 후 다시 발행한다. ──

// (수동 입금(/pay)·입금 이력 삭제 라우트는 2026-07-05 폐기 — 입금 처리는 [입금완료] 토글(tax-status)만. payments 인프라는 토글의 자동 완납·되돌리기가 사용.)


// (청구서 상태 변경 라우트 폐기 — 생성=발행 단일 흐름이라 미발행↔발행 전환 UI·호출부 없음, 2026-07-04 죽은 라우트 제거)

// ── 청구처 스냅샷 새로고침 ── 발행 후 클라이언트 정보가 보강·수정된 경우 payer_snapshot만 현재 party 정보로 갱신.
// 금액·항목·청구번호·입금 상태는 불변(정보 보정일 뿐 재발행 아님). 변경 없으면 상세 카드에 버튼 자체가 안 뜬다(payerSnapshotChanged).
router.post("/:id/refresh-payer", requireBilling, (req, res) => {
  const inv = db().prepare("SELECT * FROM invoices WHERE id = ?").get(Number(req.params.id));
  if (!inv) return res.status(404).send(errorPage({ code: 404, title: "청구를 찾을 수 없습니다", message: "삭제되었거나 주소가 잘못되었습니다.", user: req.user }));
  // 건별 임의 발행 이메일(email_overridden)은 보존 — 새로고침은 party 정보 보정이지 override 취소가 아니다(2026-07-27).
  if (inv.payer_id) db().prepare("UPDATE invoices SET payer_snapshot = ? WHERE id = ?").run(refreshedPayerSnapshot(inv), inv.id);
  res.redirect(returnTo(req, `/invoices/${inv.id}`, "saved"));
});

// 한 인보이스의 계산서·입금 상태 전환을 **호출부의 트랜잭션 안에서** 적용(단건·일괄 공용, 2026-07-16 추출).
// 입금완료 선택=완납(잔금만큼 자동 입금 1건), 입금완료 되돌리기=자동 완납 입금만 제거해 잔금 복원
// (사용자 직접 입금 이력은 auto=0이라 보존). addPayment/deletePayment는 자체 BEGIN이라 중첩 불가 → 같은 로직 인라인.
// 🔒 자동 입금 식별은 `auto` 플래그로 한다(2026-08-22 감사) — 예전엔 memo='입금완료 처리' 문자열로
// 식별해, 사용자가 직접 입금 메모에 우연히 같은 문구를 쓰면 입금완료 해제 시 그 행까지 삭제될 수 있었다.
function applyTaxStatusTx(d, inv, tax) {
  if (tax === "입금완료") {
    const bal = balanceOf(inv);
    if (bal > 0) {
      d.prepare("INSERT INTO payments (invoice_id, amount, paid_on, memo, auto) VALUES (?, ?, ?, ?, 1)").run(inv.id, bal, todayYmd(), "입금완료 처리");
      recomputePaid(inv.id);
    }
  } else if (inv.tax_status === "입금완료") {
    d.prepare("DELETE FROM payments WHERE invoice_id = ? AND auto = 1").run(inv.id);
    recomputePaid(inv.id);
  }
  d.prepare("UPDATE invoices SET tax_status=? WHERE id=?").run(tax, inv.id);
  ensureInvoiceNumber({ ...inv, tax_status: tax }); // 계산서 발행/입금완료면 채번 보장(내부 트랜잭션 없음 — 호출부 트랜잭션에 참여)
}

// ── 계산서·입금 상태 변경(관리자) ── 계산서 미발행 → 계산서 발행 → 입금완료(자유 선택). 입금완료 선택=완납, 벗어나면 입금액 0.
router.post("/:id/tax-status", requireInvoice, (req, res) => {
  const inv = db().prepare("SELECT * FROM invoices WHERE id = ?").get(Number(req.params.id));
  if (!inv) return res.status(404).send(errorPage({ code: 404, title: "청구를 찾을 수 없습니다", message: "삭제되었거나 주소가 잘못되었습니다.", user: req.user }));
  const tax = normalizeTaxStatus(req.body.tax_status);
  // 입금 이력 변경 + tax_status UPDATE + 채번을 **한 트랜잭션**으로(2026-07-09 감사 — 이전엔 UPDATE 실패 시 자동 완납 입금만 남는 틈).
  const d = db();
  d.exec("BEGIN IMMEDIATE");
  try {
    applyTaxStatusTx(d, inv, tax);
    d.exec("COMMIT");
  } catch (e) {
    try { d.exec("ROLLBACK"); } catch (_) { /* ignore */ }
    throw e;
  }
  logAudit(req.user, "invoice.tax", `#${inv.id} ${inv.title || ""} → ${tax}`);
  res.redirect(returnTo(req, `/invoices/${inv.id}`, "saved"));
});

// ── 계산서·입금 상태 일괄 변경(2026-07-16 사용자 요청 — 청구 목록에서 체크 후 한 번에) ── 대표·치프만.
// 선택 행 id(콤마 목록) + tax_status를 받아 한 트랜잭션으로 전부 적용. 없는 id는 건너뜀(중간 실패 없이 진행).
router.post("/bulk-tax-status", requireInvoice, (req, res) => {
  const ids = String(req.body.ids || "")
    .split(",")
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isInteger(n) && n > 0);
  const tax = normalizeTaxStatus(req.body.tax_status);
  if (ids.length) {
    const d = db();
    const sel = d.prepare("SELECT * FROM invoices WHERE id = ?");
    d.exec("BEGIN IMMEDIATE");
    try {
      for (const id of ids) {
        const inv = sel.get(id);
        if (inv) applyTaxStatusTx(d, inv, tax);
      }
      d.exec("COMMIT");
    } catch (e) {
      try { d.exec("ROLLBACK"); } catch (_) { /* ignore */ }
      throw e;
    }
    logAudit(req.user, "invoice.tax.bulk", `${ids.length}건 → ${tax}`);
  }
  res.redirect(returnTo(req, "/invoices", "saved"));
});

// ── 삭제(관리자) ── 연결 작업의 청구 잠금을 먼저 해제(좀비 작업 방지). data.js deleteInvoice 트랜잭션.
// 계산서가 나갔거나 입금이 있는 건은 치프·대표만(invoiceIsSettled) — payments가 CASCADE로 함께 사라지는 비가역 작업.
router.post("/:id/delete", requireBilling, (req, res) => {
  let del;
  try {
    del = deleteInvoice(req.user, Number(req.params.id));
  } catch (e) {
    if (e.message === "INVOICE_SETTLED_FORBIDDEN")
      return res.status(403).send(
        errorPage({
          code: 403,
          title: "삭제 권한이 없습니다",
          message: "계산서가 발행됐거나 입금이 있는 청구서는 치프·대표만 삭제할 수 있습니다. 정정이 필요하면 치프에게 요청하세요.",
          user: req.user,
        })
      );
    throw e;
  }
  // 금액·입금·세금상태까지 남긴다 — 삭제하면 청구서와 입금 이력이 함께 사라져 사후 추적 수단이 이 줄뿐이다.
  if (del) logAudit(req.user, "invoice.delete", `#${del.id} ${del.invoice_number || ""} ${del.title || ""} ${formatKRW(del.amount)} 입금 ${formatKRW(del.paid_amount)} ${del.tax_status || ""}`.replace(/\s+/g, " ").trim());
  // 삭제 후엔 인보이스가 없으니 청구 탭 복귀 시 open=ID는 무시됨(그 행 미생성). 기본은 청구 목록.
  res.redirect(returnTo(req, "/invoices", "deleted"));
});

module.exports = router;
// 회귀 테스트 재사용 — 화면과 CSV가 같은 필터를 쓰는지 검증한다(둘이 갈리면 파일을 신고 자료로 못 쓴다).
module.exports.filteredInvoices = filteredInvoices;
module.exports.periodPresets = periodPresets;
module.exports.applyTaxStatusTx = applyTaxStatusTx; // 단건·일괄 공용 상태전환(테스트용 노출)
