"use strict";

/**
 * 청구 대기 · 청구서 작성(docs/redesign/10-one-sheet.md §6).
 * 대기 = 청구처 → 프로젝트마다 아직 청구하지 않은 세션·작업 → 골라서 → 작성 화면에서 내용·금액을 직접 적고 → 발행.
 * 무JS 동작: 대기는 GET 폼(체크 → /invoices/new?items=…), 작성은 일반 POST. JS는 선택 표시·합계·줄 추가/빼기·0원 확인만.
 */

const { esc, pageHeader, dateCombo, payerCombo, emptyState, tabBar, detailsChevron } = require("./views");
const { canBill, canPayout, canRevenue, isOwner } = require("./auth");
const { clientOptions, contactOptions, payerDocMeta, peekInvoiceNumber } = require("./data");
const { docNumberWithType, DOC_TYPES } = require("./config");
const { formatYmdShort, todayYmd } = require("./lib/date");

/** '청구' 메뉴의 탭 — 외주 정산·매출은 권한이 있을 때만(대표는 왼쪽 메뉴에 따로 있고, 청구서가 앞이다). */
const BILLING_TABS = { inbox: "/invoices/inbox", list: "/invoices", workers: "/workers", revenue: "/revenue" };
function billingTabs(active, { user = null, count = null } = {}) {
  const inbox = { key: "inbox", label: `청구 대기${count != null ? ` ${count}` : ""}` };
  const list = { key: "list", label: "청구서" };
  return tabBar({
    tabs: isOwner(user) ? [list, inbox] : [inbox, list, ...(canPayout(user) ? [{ key: "workers", label: "외주 정산" }] : []), ...(canRevenue(user) ? [{ key: "revenue", label: "매출" }] : [])],
    activeKey: active,
    hrefFn: (k) => BILLING_TABS[k],
  });
}

/** 청구서 목록·청구 대기를 묶어 부르는 이름 — 메뉴 이름과 같아야 한다(대표 '계산서'). */
const billingName = (user) => (isOwner(user) ? "계산서" : "청구");

/** 청구 대기·청구서·외주 정산·매출 화면의 머리. 대표와 청구서 권한이 없는 사람의 외주 정산·매출은 자기 메뉴라 탭 없이 제 이름으로 연다. */
function billingHead(active, { user = null, count = null, action = "" } = {}) {
  const own = isOwner(user) || !canBill(user) ? { workers: "외주 정산", revenue: "매출" }[active] : "";
  return pageHeader({ title: own || billingName(user), action }) + (own ? "" : billingTabs(active, { user, count }));
}

const PAYER_MISSING_LABEL = { PAYER_TAX_INFO_REQUIRED: "사업자등록번호 없음", PAYER_CASH_RECEIPT_REQUIRED: "현금영수증·사업자 번호 없음" };

/** 대기 한 줄. 금액은 없다 — 작성 화면에서 처음 정한다. */
function inboxRow(it) {
  const cells = `
    <span class="sheet-date">${esc(it.date ? formatYmdShort(it.date) : "")}</span>
    <span class="sheet-main"><span class="font-medium">${esc(it.what)}</span>${it.time ? ` <span class="tabular">${esc(it.time)}</span>` : ""}${it.place ? `<span class="text-muted"> · ${esc(it.place)}</span>` : ""}</span>
    <span class="sheet-who">${esc(it.engineer || "")}</span>`;
  if (it.waived) {
    const action = it.kind === "session" ? `/sessions/${it.id}/waive` : `/projects/tasks/${it.id}/waive`;
    return `
      <div class="sheet-row"><span class="sheet-check" aria-hidden="true"></span><div class="sheet-cells min-w-0 flex-1 opacity-60">${cells}<span class="sheet-state text-muted">청구 안 함</span></div>
        <button type="submit" formaction="${action}" formmethod="post" class="btn-ghost btn-xs my-1.5 shrink-0">청구하기</button></div>`;
  }
  return `
    <div class="sheet-row" data-inbox-row>
      <span class="sheet-check"><input type="checkbox" name="items" value="${esc(it.key)}" id="ib-${esc(it.key)}" data-inbox-item${it.future ? " data-confirm-pending" : ""} /></span>
      <label for="ib-${esc(it.key)}" class="row-link sheet-cells min-w-0 flex-1 cursor-pointer">${cells}<span class="sheet-state text-muted">${it.future ? "예정" : ""}</span></label>
    </div>`;
}

/** 묶음의 [청구서 만들기] — 지금 청구할 것 전부를 그 청구처로 연다. */
function inboxBillLink(due, payer, ret) {
  if (!due.length) return "";
  const href = `/invoices/new?${due.map((k) => `items=${k}`).join("&")}${payer ? `&payer=${payer.id}` : ""}&return=${encodeURIComponent(ret)}`;
  return `<a href="${esc(href)}" class="btn-ghost btn-sm shrink-0" data-inbox-bill>청구서 만들기</a>`;
}

const inboxAll = (label) => `<span class="sheet-check -my-1 -mr-3"><input type="checkbox" aria-label="${esc(label)} 모두 고르기" data-inbox-all hidden /></span>`;

/** 프로젝트 하나. 청구처를 모르는 프로젝트만 제 단추를 갖는다 — 아는 것은 회사 단추 하나로. */
function inboxGroup(g, ret) {
  const p = g.project;
  return `
      <section class="mt-3" data-inbox-scope data-inbox-group data-payer="${g.payer ? g.payer.id : ""}">
        <div class="flex min-h-[2.125rem] flex-wrap items-center gap-x-3 gap-y-1">
          ${inboxAll(p.title)}
          <h3 class="min-w-0 flex-1 break-keep px-2 text-sm"><a href="/projects/${p.id}" class="font-medium hover:underline">${esc(p.title)}</a>${p.artist ? ` <span class="text-muted">${esc(p.artist)}</span>` : ""}</h3>
          ${g.payer ? "" : inboxBillLink(g.due, null, ret)}
        </div>
        <div class="border-t border-border">${g.items.map(inboxRow).join("")}</div>
      </section>`;
}

/**
 * 청구처별 묶음(2026-12-31 사용자 요청: 같은 회사 일이 일정 순으로 흩어져 찾아다녔다).
 * 회사 순서 = 가장 오래된 미청구 일이 있는 곳부터(groups가 이미 그 순서다). 청구처를 모르는 프로젝트는 맨 뒤에 모은다.
 */
function inboxByPayer(groups, ret) {
  const by = new Map();
  for (const g of groups) {
    const k = g.payer ? g.payer.id : 0;
    if (!by.has(k)) by.set(k, []);
    by.get(k).push(g);
  }
  const unknown = by.get(0);
  by.delete(0);
  const known = [...by.values()].map((gs) => {
    const payer = gs[0].payer;
    const missing = PAYER_MISSING_LABEL[payer.missing];
    return `
    <section class="mt-10" data-inbox-scope data-inbox-company="${payer.id}">
      <div class="flex min-h-[2.125rem] flex-wrap items-center gap-x-3 gap-y-1">
        ${inboxAll(payer.name)}
        <h2 class="min-w-0 flex-1 break-keep px-2 text-base font-semibold">${esc(payer.name)}${missing ? ` <span class="text-sm font-normal text-warning">${missing}</span>` : ""}</h2>
        ${inboxBillLink(gs.flatMap((g) => g.due), payer, ret)}
      </div>${gs.map((g) => inboxGroup(g, ret)).join("")}
    </section>`;
  });
  return known.join("") + (unknown ? `
    <section class="mt-10" data-inbox-company="">
      <h2 class="px-2 text-base font-semibold text-muted">청구처 모름</h2>${unknown.map((g) => inboxGroup(g, ret)).join("")}
    </section>` : "");
}

/**
 * 청구 대기.
 * @param {{groups:Array, count:number, postprod:Array, filters:object, ret:string}} o listBillingInbox 결과 + 화면 상태
 */
function inboxPage({ groups, count, postprod = [], filters = {}, ret = "/invoices/inbox", user = null }) {
  // 지금 청구할 것(또는 청구 안 함)이 있는 프로젝트가 먼저. 아직 일정 전뿐인 프로젝트는 맨 아래에 접는다.
  const now = groups.filter((g) => g.items.some((i) => !i.future));
  const later = groups.filter((g) => !g.items.some((i) => !i.future));
  const project = filters.projectId ? `<input type="hidden" name="project" value="${Number(filters.projectId)}" />` : "";
  const empty = filters.q ? "검색 결과가 없습니다." : "청구할 항목이 없습니다.";
  return `
    ${billingHead("inbox", { user, count })}
    <form method="get" action="/invoices/inbox" class="flex flex-wrap items-center gap-x-4 gap-y-2">
      ${project}
      <input class="input min-w-[12rem] flex-1" type="search" name="q" value="${esc(filters.q || "")}" placeholder="검색" aria-label="프로젝트·아티스트·회사·청구처 검색" autocomplete="off" />
      <label class="flex items-center gap-1.5 text-sm text-muted"><input type="checkbox" name="waived" value="1" data-autosubmit ${filters.showWaived ? "checked" : ""} /> 청구 안 함 보기</label>
    </form>
    ${postprod.length ? `<p class="mt-4 text-sm text-warning" data-postprod="${postprod.length}">작업을 추가해야 청구할 수 있습니다: ${postprod.map((p) => `<a href="/projects/${p.id}?tab=tracks" class="underline">${esc(p.title)}</a>`).join(", ")}</p>` : ""}
    <form method="get" action="/invoices/new" data-inbox-form>
      <button type="submit" disabled hidden aria-hidden="true"></button>
      <input type="hidden" name="return" value="${esc(ret)}" />
      <input type="hidden" name="payer" value="" data-inbox-payer />
      ${now.length ? inboxByPayer(now, ret) : emptyState(empty)}
      ${later.length ? `
      <details class="group mt-8"${now.length ? "" : " open"}>
        <summary class="row-link sheet-fold border-t">예정 ${later.length}개 프로젝트 ${detailsChevron()}</summary>
        ${inboxByPayer(later, ret)}
      </details>` : ""}
      ${groups.length ? `
      <div class="sheet-bill"><div class="flex items-center justify-end gap-3" data-inbox-bar>
        <span class="text-sm text-muted" data-inbox-count></span>
        <button class="btn-ghost btn-sm" type="submit" formaction="/invoices/waive" formmethod="post" data-waive-btn>청구 안 함</button>
        <button class="btn-primary btn-sm" type="submit">청구서 만들기</button>
      </div></div>` : ""}
    </form>`;
}

/** 청구처 추천 칩 — 고른 항목들이 속한 프로젝트의 당사자 전부(제작/운영·소속·아티스트, 중복 제거). */
function payerSuggestChipsFor(projects) {
  const seen = new Set();
  const chips = [];
  for (const p of projects) {
    for (const c of [
      { id: p.production_id, role: "제작/운영", name: p.production_company },
      { id: p.agency_id, role: "소속/레이블", name: p.artist_company },
      { id: p.artist_id, role: "아티스트", name: String(p.artist || "").split(",")[0].trim() },
    ]) {
      if (!c.id || !c.name || seen.has(Number(c.id))) continue;
      seen.add(Number(c.id));
      chips.push(c);
    }
  }
  if (!chips.length) return "";
  return `<div class="mt-1.5 flex flex-wrap items-center gap-1.5">
      ${chips.map((c) => `<button type="button" class="rounded-full border border-border px-2.5 py-1 text-xs hover:border-primary hover:text-primary"
           data-payer-suggest="${Number(c.id)}" data-payer-suggest-name="${esc(c.name)}">${esc(c.role)} ${esc(c.name)}</button>`).join("")}
    </div>`;
}

/** 참고 금액 — 칸은 비워 두고 옆에 보여 준다. 누르면 그 줄 금액칸에 들어간다(app.js [data-last-fill]). */
function lastAmountHint(ref) {
  return ref ? `<button type="button" class="text-xs text-muted hover:text-fg" data-last-fill="${Number(ref.amount)}" title="누르면 금액칸에 넣습니다">${esc(ref.text)}</button>` : "";
}

/** 작성 화면 한 줄. kind=session/task는 고른 항목(설명·금액만 고침), free는 직접 적는 줄(날짜도). */
function composeLine(l, ref) {
  const free = l.kind === "free";
  // 세션은 내용이 날짜로 시작하므로 따로 보이지 않는다. 직접 적는 줄만 날짜를 적는다.
  const dateCell = free
    ? `<input class="input w-20 shrink-0 px-2" type="text" name="line_date" value="${esc(l.date || "")}" placeholder="날짜" aria-label="날짜" autocomplete="off" />`
    : `<input type="hidden" name="line_date" value="" />${l.kind === "task" && l.date ? `<span class="shrink-0 text-sm text-muted">${esc(formatYmdShort(l.date))}</span>` : ""}`;
  return `
    <div class="compose-line" data-compose-line>
      <input type="hidden" name="line_kind" value="${esc(l.kind)}" />
      <input type="hidden" name="line_id" value="${l.id ? Number(l.id) : ""}" />
      <div class="flex min-w-0 items-center gap-2 max-sm:col-span-2">${dateCell}<input class="input min-w-0 flex-1" name="line_desc" value="${esc(l.description != null ? l.description : l.label || "")}" placeholder="내용" aria-label="내용" autocomplete="off" /></div>
      <input class="input w-full text-right tabular" name="line_amount" inputmode="numeric" value="${l.amount != null && l.amount !== "" ? esc(String(l.amount).replace(/\B(?=(\d{3})+(?!\d))/g, ",")) : ""}" placeholder="금액" aria-label="금액" autocomplete="off" data-compose-amount />
      <button type="button" class="text-muted hover:text-danger" title="이 줄 빼기" aria-label="이 줄 빼기" data-compose-remove>✕</button>
      ${free ? "" : `<div class="col-span-2 text-right empty:hidden" data-last-amount="${l.kind === "session" ? "s" : "t"}${Number(l.id)}">${lastAmountHint(ref)}</div>`}
    </div>`;
}

/**
 * 청구서 작성 — 왼쪽 = 누구에게·무엇을, 오른쪽 = 날짜·금액·발행.
 * @param {{lines:Array, projects:Array, values?:object, error?:string, skipped?:number}} o
 *   lines = [{kind, id, label|description, date, amount, future}] (직접 적는 줄은 kind='free')
 *   ret = 연 화면(프로젝트·청구 대기) — 취소하면 돌아가고 발행 뒤 뒤로 링크가 된다
 *   refs = lastAmounts 결과(참고 금액, 청구처를 알 때만)
 */
function composePage({ lines, projects, values = {}, error = "", skipped = 0, refs = {}, ret = "", user = null }) {
  const payerId = Number(values.client_id) || Number(values.payer_contact_id) || null;
  const issued = values.issued_date || todayYmd();
  const one = projects.length === 1 ? projects[0] : null;
  const title = values.title != null ? values.title : one ? `${one.title} 청구` : "";
  const base = peekInvoiceNumber(issued);
  const preview = (t) => `<button class="btn-ghost btn-xs" type="submit" formmethod="get" formaction="/invoices/preview/${encodeURIComponent(t)}/${encodeURIComponent(docNumberWithType(base, t))}.pdf" formtarget="_blank">${esc(t)}</button>`;
  const back = ret || "/invoices/inbox";
  return `
    ${pageHeader({ title: "청구서 작성", back: { href: back, label: back.startsWith("/projects/") ? "프로젝트" : billingName(user) } })}
    ${error ? `<p class="mb-3 text-sm text-danger" role="alert">${esc(error)}</p>` : ""}
    ${skipped ? `<p class="mb-3 text-sm text-warning">이미 청구됐거나 청구할 수 없는 항목 ${skipped}건은 뺐습니다.</p>` : ""}
    <form method="post" action="/invoices" class="composer composer-flat sheet" data-compose-form data-ref-payer="${payerId || ""}">
      <button type="submit" disabled hidden aria-hidden="true"></button><!-- 엔터=암묵 제출이 첫 버튼(미리보기)을 열지 않게 -->
      ${ret ? `<input type="hidden" name="return" value="${esc(ret)}" />` : ""}
      <input type="hidden" name="confirm_zero_amount" value="0" data-compose-zero />
      <div class="min-w-0 space-y-6">
        <section class="compose-payer">
          <h2 class="mb-1.5 text-sm font-semibold">청구처</h2>
          ${payerCombo({ selectedId: payerId, clientOptions: clientOptions(), contactOptions: contactOptions(), ...payerDocMeta() })}
          ${payerSuggestChipsFor(projects)}
          <div data-payer-fix class="mt-2 hidden">
            <p data-payer-warn class="text-sm text-warning"></p>
            <div data-payer-tax-toggle class="mt-2 hidden flex gap-4">
              <label class="flex items-center gap-1 text-sm"><input type="radio" name="inline_tax_type" value="cash" checked> 현금영수증</label>
              <label class="flex items-center gap-1 text-sm"><input type="radio" name="inline_tax_type" value="biz"> 세금계산서</label>
            </div>
            <div class="mt-2 flex gap-2">
              <input type="text" data-payer-fix-input class="input flex-1" autocomplete="off" />
              <button type="button" data-payer-fix-btn class="btn-ghost shrink-0">청구처에 저장</button>
            </div>
          </div>
          <div data-payer-email-row class="mt-3 hidden">
            <label class="label-sm mb-0">이 청구서의 발행 이메일<input class="input mt-1 block" type="text" name="payer_email" inputmode="email" autocomplete="off" data-payer-email /></label>
            <input type="hidden" name="payer_email_set" value="0" data-payer-email-set />
          </div>
        </section>
        <label class="block text-sm font-semibold">제목<input class="input mt-1.5 block font-normal" name="title" value="${esc(title)}" placeholder="청구처 ${Number(issued.slice(5, 7))}월 청구" autocomplete="off" /></label>
        <section>
          <h2 class="mb-1.5 text-sm font-semibold">항목</h2>
          <div class="border-t border-border" data-compose-lines>${lines.map((l) => composeLine(l, refs[`${l.kind === "session" ? "s" : "t"}${Number(l.id)}`])).join("")}</div>
          <template data-compose-free-template>${composeLine({ kind: "free" })}</template>
          <button type="button" class="btn-ghost btn-sm mt-2" data-compose-add>+ 항목</button>
        </section>
      </div>
      <aside class="min-w-0">
        <dl class="border-t border-border">
          <div class="side-row items-center"><dt>발행일</dt><dd>${dateCombo("issued_date", issued, { label: "발행일", inputCls: "input w-full text-right" })}</dd></div>
          <div class="side-row"><dt>공급가</dt><dd class="tabular" data-compose-supply>₩0</dd></div>
          <div class="side-row items-center"><dt>할인</dt><dd class="flex gap-1.5">
            <span class="relative w-24"><input class="input pr-6 text-right tabular" inputmode="numeric" name="discount_amount" value="${esc(values.discount_amount || "")}" placeholder="0" aria-label="할인 금액" autocomplete="off" data-compose-discount /><span class="compose-unit">원</span></span>
            <span class="relative w-16"><input class="input pr-6 text-right tabular" inputmode="decimal" name="discount_pct" value="${esc(values.discount_pct || "")}" placeholder="0" aria-label="할인율" autocomplete="off" data-compose-pct /><span class="compose-unit">%</span></span>
          </dd></div>
          <div class="side-row"><dt><label class="flex cursor-pointer items-center gap-1.5"><input type="checkbox" name="vat_included" value="1" ${values.vat_included === undefined || values.vat_included ? "checked" : ""} data-compose-vat /> 부가세</label></dt><dd class="tabular" data-compose-tax>₩0</dd></div>
          <div class="side-row"><dt>증빙</dt><dd data-inv-doc>계산서</dd></div>
          <div class="side-row items-baseline"><dt>합계</dt><dd class="text-xl font-semibold tabular" data-compose-total>₩0</dd></div>
        </dl>
        <button class="btn-primary mt-4 w-full" type="submit" data-compose-submit>발행</button>
        <div class="mt-6">
          <h2 class="mb-1.5 text-sm font-semibold">미리보기</h2>
          <div class="flex flex-wrap gap-1.5">${DOC_TYPES.map(preview).join("")}</div>
        </div>
        <div class="mt-4 flex items-center gap-3 text-xs text-muted"><span class="empty:hidden" data-compose-saved aria-live="polite"></span><button type="button" class="hidden hover:text-fg" data-compose-reset>처음부터 다시</button></div>
      </aside>
    </form>`;
}

/**
 * 미리보기 PDF 오류 화면 — 미리보기는 새 탭으로 열리므로 공용 errorPage(큰 코드 + 홈으로) 대신
 * 원인 + [이 창 닫기]/[청구 대기로]를 보여 준다(2026-08-13 사용자 리포트 '404 같다'의 해법을 이어받음).
 */
function invoicePreviewErrorPage(user, message) {
  const { layout } = require("./views");
  const body = `
    <div class="mx-auto max-w-md py-16 text-center">
      <h1 class="text-base font-medium">${esc(message)}</h1>
      <p class="mt-1 text-sm text-muted">이 창을 닫고 작성 화면에서 고친 뒤 다시 시도하세요.</p>
      <div class="mt-6 flex justify-center gap-2">
        <button type="button" class="btn-primary" data-close-tab>이 창 닫기</button>
        <a href="/invoices/inbox" class="btn-ghost">청구 대기로</a>
      </div>
    </div>`;
  return layout({ title: "문서를 만들 수 없습니다", user, body });
}

module.exports = { inboxPage, composePage, billingTabs, billingHead, billingName, invoicePreviewErrorPage };
