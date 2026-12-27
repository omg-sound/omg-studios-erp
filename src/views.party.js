"use strict";
/** 사람·업체·작업자 상세가 함께 쓰는 조각(docs/redesign/10-one-sheet.md §7-2) — 이름표+값 줄, 프로젝트·세션·청구서 줄, 서류 한 줄. */
const { esc, formatKRW } = require("./views");
const { kstYmd } = require("./lib/date"); // DB는 UTC — 표시는 KST

/** 왼쪽 목록이 작업 맥락이라 상세 밖으로 나가는 링크는 새 탭. */
const OUT = ' target="_blank" rel="noopener"';
const outLink = (href, label) => `<a href="${esc(href)}"${OUT} class="hover:underline">${esc(label)}</a>`;
const MISSING = '<span class="text-warning">없음</span>';

/** 이름 + 역할(흐린 글씨) + [편집]. */
function partyHead({ title, roles = [], editHref }) {
  return `<div class="mb-4 flex items-start justify-between gap-3">
      <div class="min-w-0">
        <h2 class="break-keep text-xl font-semibold">${esc(title)}</h2>
        ${roles.length ? `<p class="mt-0.5 text-sm text-muted">${esc(roles.join(" · "))}</p>` : ""}
      </div>
      <a href="${esc(editHref)}" class="btn-ghost btn-sm shrink-0">편집</a>
    </div>`;
}

/** 읽기 줄 — 값(신뢰 HTML)이 있는 것만 그린다. @param {[string, string][]} rows */
function facts(rows) {
  const shown = rows.filter(([, html]) => html);
  if (!shown.length) return "";
  return `<dl class="border-t border-border">${shown.map(([label, html]) => `<div class="fact-row"><dt>${esc(label)}</dt><dd>${html}</dd></div>`).join("")}</dl>`;
}

/** 편집 줄 — 읽기와 같은 자리에 칸. wrap=칸 하나짜리는 label로 감싼다(콤보는 안에 버튼·모달이 있어 감싸지 않는다). */
function fieldRow(label, controlHtml, { wrap = true } = {}) {
  const tag = wrap ? "label" : "div";
  return `<${tag} class="fact-row fact-field"><span>${esc(label)}</span><div class="min-w-0">${controlHtml}</div></${tag}>`;
}

const day = (ymd) => `<span class="sheet-date tabular sm:!w-24">${esc(ymd || "")}</span>`;
const row = (href, cells, dim = false) => `<a href="${esc(href)}"${OUT} class="sheet-row sheet-cells row-link${dim ? " opacity-60" : ""}">${cells}</a>`;
const section = (title, count, rows, right = "") => (count
  ? `<section class="mt-8"><h3 class="flex flex-wrap items-baseline justify-between gap-x-3 border-b border-border pb-2 text-sm font-semibold"><span>${title} ${count}</span>${right}</h3>${rows.join("")}</section>`
  : "");

function projectRows(projects) {
  return section("프로젝트", projects.length, projects.map((p) => row(`/projects/${p.id}`,
    `${day(kstYmd(p.created_at))}<span class="sheet-main"><span class="font-medium">${esc(p.title || "")}</span>${p.artist ? ` <span class="text-muted">${esc(p.artist)}</span>` : ""}</span>`)));
}

function sessionRows(sessions) {
  return section("세션", sessions.length, sessions.map((s) => {
    const time = s.all_day ? "종일" : s.start_time ? `${s.start_time}${s.end_time ? `–${s.end_time}` : ""}` : "";
    const canceled = s.status === "취소";
    return row(`/projects/${s.project_id}?tab=sessions`,
      `${day(s.session_date)}<span class="sheet-main"><span class="font-medium">${esc(s.project_title || "")}</span> <span class="text-muted">${esc(s.session_type)}</span></span><span class="sheet-state tabular text-muted">${canceled ? "취소" : esc(time)}</span>`, canceled);
  }));
}

/** 이 사람·업체가 청구처인 청구서. 제목 줄에 합계와 미수. */
function invoiceRows(invoices) {
  const { invoiceBadge } = require("./views.invoices"); // 지연 require(순환 회피)
  const total = invoices.reduce((n, i) => n + (i.amount || 0), 0);
  const due = total - invoices.reduce((n, i) => n + (i.paid_amount || 0), 0);
  const sum = `<span class="font-normal tabular text-muted">합계 ${formatKRW(total)}${due > 0 ? ` · <span class="text-danger">미수 ${formatKRW(due)}</span>` : ""}</span>`;
  return section("청구서", invoices.length, invoices.map((inv) => row(`/invoices/${inv.id}`,
    `${day(String(inv.issued_date || "").slice(0, 10))}<span class="sheet-main"><span class="font-medium">${esc(inv.title || "")}</span></span>${invoiceBadge(inv)}<span class="sheet-state tabular sm:!min-w-[6rem]">${formatKRW(inv.amount)}</span>`)), sum);
}

/**
 * 첨부 서류 한 종류 — 보기·삭제 + 끌어 놓기·붙여넣기·파일 찾기.
 * @param {string} base 소유자 주소(`/clients/3`·`/workers/5`)
 * @param {{key:string,label:string,file:object|null,ok:boolean,note?:string}} o ok=false는 저장소에 파일이 없는 기록
 */
function fileRow(base, { key, label, file, ok, note = "" }) {
  return `
    <div class="mt-3">
      <div class="flex items-baseline justify-between gap-3 text-sm">
        <span>${esc(label)}${note ? ` <span class="text-warning">${esc(note)}</span>` : ""}</span>
        ${file ? `<span class="flex gap-3">
          ${ok ? `<a href="${base}/files/${key}/view" target="_blank" rel="noopener" data-popup-view class="underline">보기</a>` : `<span class="text-danger">파일 없음</span>`}
          <form method="post" action="${base}/files/${key}/delete" data-confirm="${esc(ok ? `${label}을 삭제할까요?` : "파일이 없는 기록을 지울까요?")}"><button class="text-danger" type="submit">삭제</button></form></span>` : ""}
      </div>
      <form enctype="multipart/form-data" method="post" action="${base}/files/${key}" class="composer composer-flat mt-1.5 flex items-center gap-2">
        <div class="relative min-w-0 flex-1" data-dropzone>
          <input type="file" name="file" accept="image/png,image/jpeg,application/pdf" class="sr-only" aria-label="${esc(label)}" />
          <div class="input flex cursor-pointer select-none items-center text-sm text-muted" data-dropzone-display tabindex="0" role="button" aria-label="${esc(label)} 붙여넣기(Ctrl+V)"><span class="truncate" data-dropzone-label>붙여넣기 Ctrl+V</span></div>
        </div>
        <button class="btn-ghost btn-sm shrink-0" type="button" data-dropzone-pick>찾기</button>
        <noscript><button class="btn-ghost btn-sm" type="submit">업로드</button></noscript>
      </form>
    </div>`;
}

module.exports = { outLink, MISSING, partyHead, facts, fieldRow, projectRows, sessionRows, invoiceRows, fileRow };
