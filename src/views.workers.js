"use strict";
/** 외주 정산 화면 — 왼쪽 이름 목록 + 고른 작업자의 정산(docs/redesign/10-one-sheet.md §7-3). 골격은 contactPanes 공용. */
const { esc, formatKRW, listGroup, detailsChevron, dateCombo, copyable, dirtyActionRow } = require("./views");
const { withholding33 } = require("./lib/tax");
const { formatYmdShort, todayYmd } = require("./lib/date");

/**
 * 왼쪽 이름 목록(마스터). 연락처의 `contactNameList`를 쓰지 않는 이유: 그쪽은 초성 헤더+인덱스 레일이 붙는데
 * 외주는 몇 명 수준이라 헤더가 목록보다 커진다. 대신 **한 줄에 정산 상태**를 담는다(미지급이 목록의 존재 이유).
 * @param {{rows:{worker:object,summary:object}[], selectedId?:number, hrefFn:(w:object)=>string}} o
 */
function workerNameList({ rows, selectedId = null, hrefFn }) {
  const items = rows.map(({ worker: w, summary: s }) => {
    const active = Number(selectedId) === Number(w.id);
    const cls = active ? "bg-primary/10" : "";
    // 오른쪽 = 미지급(정산 화면의 주인공). 없으면 조용히 비운다 — '0원'을 쓰면 눈이 매번 걸린다.
    const right = s.unpaidCount
      ? `<div class="shrink-0 text-right">
           <div class="tabular text-sm font-semibold text-danger">${formatKRW(s.unpaidAmt)}</div>
           <div class="text-xs text-muted">미지급 ${s.unpaidCount}건</div>
         </div>`
      : "";
    // 계좌 미등록은 지급을 막는 조건이라 목록에서 바로 보이게(번호는 노출하지 않는다 — 사용자 결정).
    const warn = s.hasAccount ? "" : ` <span class="badge badge-warning">계좌 미등록</span>`;
    return `<a href="${esc(hrefFn(w))}" class="row-link flex items-center justify-between gap-3 px-3 py-2 ${cls}"${active ? ' aria-current="true"' : ""}>
        <span class="min-w-0">
          <span class="block truncate text-sm font-medium">${esc(w.name)}${w.active ? "" : ` <span class="badge badge-neutral">비활성</span>`}</span>
          <span class="block truncate text-xs text-muted">${esc(w.phone || w.email || "연락처 없음")}${warn}</span>
        </span>
        ${right}
      </a>`;
  });
  return `<div data-nav-list="workers" class="lg:min-h-0 lg:overflow-y-auto">${listGroup({ rows: items })}</div>`;
}

/** 목록 아래 [+ 작업자] — 치프만. */
function workerAddForm() {
  return `<details class="group mt-3">
      <summary class="btn-ghost btn-sm inline-flex cursor-pointer list-none">+ 작업자</summary>
      <form method="post" action="/workers" class="composer composer-flat mt-3 space-y-2">
        <input class="input" name="worker_name" placeholder="이름" aria-label="이름" autocomplete="off" required />
        <input class="input" name="phone" placeholder="전화" aria-label="전화" autocomplete="off" />
        <input class="input" name="email" placeholder="이메일" aria-label="이메일" autocomplete="off" />
        <button class="btn-primary btn-sm" type="submit">추가</button>
      </form>
    </details>`;
}

const itemHref = (x) => esc(x.kind === "session" ? `/projects/${x.projectId}?tab=sessions&open=${x.id}#sess-${x.id}` : `/projects/${x.projectId}?tab=tracks&expand=${x.id}#task-${x.id}`);

/** 정산 한 줄 — 미지급은 체크칸, 지급한 것은 [취소]. 줄을 누르면 그 세션·작업으로 간다(단가는 거기서 고친다). */
function payRow(workerId, x) {
  const name = `${x.project} ${x.label}`;
  const check = x.paid
    ? `<span class="sheet-check" aria-hidden="true"></span>`
    : `<label class="sheet-check"><input type="checkbox" name="items" value="${x.key}" form="pay-form" data-pay-item data-rate="${Number(x.rate)}" aria-label="${esc(name)} 고르기" /></label>`;
  const undo = x.paid
    ? `<form method="post" action="/workers/${workerId}/${x.kind === "session" ? "session-payout" : "payout"}/${x.id}" class="shrink-0 py-1.5" data-confirm="${esc(`${name} 지급을 취소할까요? 지급일(${x.paidDate || "없음"})도 지워집니다.`)}"><button class="btn-ghost btn-xs" type="submit">취소</button></form>`
    : "";
  return `
    <div class="sheet-row">
      ${check}
      <a href="${itemHref(x)}" class="sheet-cells row-link min-w-0 flex-1">
        <span class="sheet-date tabular">${esc(formatYmdShort(x.paid ? x.paidDate || x.date : x.date))}</span>
        <span class="sheet-main"><span class="font-medium">${esc(x.project)}</span>${x.sub ? ` <span class="text-muted">${esc(x.sub)}</span>` : ""}
          <span class="block text-muted">${esc(x.label)}${x.canceled ? " · 취소된 일정" : ""}</span></span>
        <span class="sheet-state tabular">${x.rate > 0 ? formatKRW(x.rate) : `<span class="${x.paid ? "text-muted" : "text-warning"}">${x.paid ? "₩0" : "단가 없음"}</span>`}</span>
      </a>
      ${undo}
    </div>`;
}

/** 지급한 것 — 지급한 달별로 접는다(원천세 신고가 지급월 기준). */
function paidMonths(workerId, items) {
  const months = new Map();
  for (const x of items) {
    const ym = x.paidDate.slice(0, 7);
    if (!months.has(ym)) months.set(ym, []);
    months.get(ym).push(x);
  }
  return [...months.keys()].sort().reverse().map((ym) => {
    const rows = months.get(ym);
    const wh = withholding33(rows.reduce((n, x) => n + x.rate, 0));
    return `<details class="group">
        <summary class="row-link sheet-fold flex-wrap justify-between !pl-2">
          <span class="flex items-center gap-1 text-fg">${ym ? `${Number(ym.slice(0, 4))}년 ${Number(ym.slice(5))}월` : "지급일 없음"} ${detailsChevron()}</span>
          <span class="tabular">${formatKRW(wh.gross)} · 원천세 ${formatKRW(wh.total)} · 실지급 ${formatKRW(wh.net)}</span>
        </summary>
        ${rows.map((x) => payRow(workerId, x)).join("")}
      </details>`;
  }).join("");
}

/** 지급 칸 — 고르지 않으면 보이는 미지급 전부(all), 고르면 고른 것만. 합계는 app.js가 고른 것으로 바꾼다. */
function payBox(worker, s) {
  if (!s.unpaidCount) return "";
  const wh = withholding33(s.unpaidAmt);
  return `
    <form id="pay-form" method="post" action="/workers/${worker.id}/payout-all" class="composer composer-flat" data-pay-form data-confirm="${esc(`${s.unpaidCount}건 ${formatKRW(s.unpaidAmt)}을 지급 처리할까요?`)}">
      <input type="hidden" name="all" value="${s.items.map((x) => x.key).join(",")}" />
      <dl class="border-t border-border">
        <div class="side-row items-baseline"><dt data-pay-count>미지급 ${s.unpaidCount}건</dt><dd class="text-xl font-semibold tabular" data-pay-sum>${formatKRW(s.unpaidAmt)}</dd></div>
        <div class="side-row"><dt>원천세 3.3%</dt><dd class="tabular" data-pay-tax>−${formatKRW(wh.total)}</dd></div>
        <div class="side-row"><dt>실지급</dt><dd class="font-medium tabular" data-pay-net>${formatKRW(wh.net)}</dd></div>
        <div class="side-row items-center"><dt>지급일</dt><dd>${dateCombo("paid_on", todayYmd(), { label: "지급일", inputCls: "input w-full text-right" })}</dd></div>
      </dl>
      <button class="btn-primary mt-4 w-full" type="submit">지급 처리</button>
    </form>`;
}

/** 첨부 서류 한 종류(치프) — 보기·삭제 + 끌어 놓기·붙여넣기·파일 찾기. ok=false는 저장소에 파일이 없는 기록. */
function fileRow(workerId, { key, label, file, ok }) {
  return `
    <div class="mt-3">
      <div class="flex items-baseline justify-between gap-3 text-sm">
        <span>${esc(label)}</span>
        ${file ? `<span class="flex gap-3">
          ${ok ? `<a href="/workers/${workerId}/files/${key}/view" target="_blank" rel="noopener" data-popup-view class="underline">보기</a>` : `<span class="text-danger">파일 없음</span>`}
          <form method="post" action="/workers/${workerId}/files/${key}/delete" data-confirm="${esc(ok ? `${label}을 삭제할까요?` : "파일이 없는 기록을 지울까요?")}"><button class="text-danger" type="submit">삭제</button></form></span>` : ""}
      </div>
      <form enctype="multipart/form-data" method="post" action="/workers/${workerId}/files/${key}" class="composer composer-flat mt-1.5 flex items-center gap-2">
        <div class="relative min-w-0 flex-1" data-dropzone>
          <input type="file" name="file" accept="image/png,image/jpeg,application/pdf" class="sr-only" aria-label="${esc(label)}" />
          <div class="input flex cursor-pointer select-none items-center text-sm text-muted" data-dropzone-display tabindex="0" role="button" aria-label="${esc(label)} 붙여넣기(Ctrl+V)"><span class="truncate" data-dropzone-label>붙여넣기 Ctrl+V</span></div>
        </div>
        <button class="btn-ghost btn-sm shrink-0" type="button" data-dropzone-pick>찾기</button>
        <noscript><button class="btn-ghost btn-sm" type="submit">업로드</button></noscript>
      </form>
    </div>`;
}

/** 정보 수정(치프) — 주민번호는 여기서만 푼다. id_number·account_number는 라우트가 복호화해 넘긴다. */
function editBox(w, { files, fileErr, unpaidAmt }) {
  const field = (label, name, value, extra = "") => `<label class="block text-sm text-muted">${label}<input class="input mt-1" name="${name}" value="${esc(value || "")}" autocomplete="off" ${extra}/></label>`;
  return `
    <details class="group mt-6"${fileErr ? " open" : ""}>
      <summary class="btn-ghost btn-sm inline-flex cursor-pointer list-none">정보 수정</summary>
      <form method="post" action="/workers/${w.id}/edit" class="composer composer-flat mt-4 space-y-3" data-dirty-form>
        ${field("이름", "worker_name", w.name, "required ")}
        ${field("전화", "phone", w.phone)}
        ${field("이메일", "email", w.email)}
        ${field("은행", "bank_name", w.bank_name)}
        ${field("계좌번호", "account_number", w.accountNumber)}
        ${field("예금주", "account_holder", w.account_holder)}
        ${field("주민·사업자번호", "id_number", w.idNumber)}
        ${dirtyActionRow({ deleteFormId: "worker-delete" })}
      </form>
      <form id="worker-delete" method="post" action="/workers/${w.id}/delete" data-confirm="${esc(`${w.name} 작업자를 삭제할까요?${unpaidAmt > 0 ? ` 미지급 ${formatKRW(unpaidAmt)} 기록이 함께 사라집니다.` : ""}`)}"></form>
      <h3 class="mt-6 text-sm font-semibold">서류</h3>
      ${fileErr ? `<p class="mt-2 text-sm text-danger">${esc(fileErr)}</p>` : ""}
      ${files.map((f) => fileRow(w.id, f)).join("")}
    </details>`;
}

/**
 * 작업자 한 명 — 왼쪽 미지급 줄·지급한 것, 오른쪽 지급 칸·계좌·정보 수정.
 * @param {{worker:object, summary:object, files?:object[]|null, fileErr?:string}} o files가 있으면 치프(정보 수정·서류 관리)
 */
function workerSheet({ worker: w, summary: s, files = null, fileErr = "" }) {
  const account = [w.bank_name ? esc(w.bank_name) : "", copyable(w.accountNumber, { cls: "tabular" }), w.account_holder ? copyable(w.account_holder) : ""].filter(Boolean).join(" ");
  return `
    <h2 class="mb-6 truncate text-xl font-semibold">${w.party_id ? `<a href="/contacts/${w.party_id}" target="_blank" rel="noopener" class="hover:underline">${esc(w.name)}</a>` : esc(w.name)}</h2>
    <div class="sheet">
      <div class="min-w-0">
        <h3 class="border-b border-border pb-2 text-sm font-semibold">미지급</h3>
        ${s.items.length ? s.items.map((x) => payRow(w.id, x)).join("") : `<p class="px-2 py-2.5 text-sm text-muted">없음</p>`}
        ${s.paidItems.length ? `<h3 class="mt-8 border-b border-border pb-2 text-sm font-semibold">지급한 것</h3>${paidMonths(w.id, s.paidItems)}` : ""}
      </div>
      <aside class="min-w-0">
        ${payBox(w, s)}
        <dl class="border-t border-border${s.unpaidCount ? " mt-6" : ""}">
          <div class="side-row"><dt>계좌</dt><dd>${s.hasAccount ? account : `<span class="text-warning">없음</span>${account ? ` ${account}` : ""}`}</dd></div>
          <div class="side-row"><dt>서류</dt><dd>${s.hasFiles ? "있음" : `<span class="text-warning">없음</span>`}</dd></div>
        </dl>
        ${files ? editBox(w, { files, fileErr, unpaidAmt: s.unpaidAmt }) : ""}
      </aside>
    </div>`;
}

module.exports = { workerNameList, workerAddForm, workerSheet };
