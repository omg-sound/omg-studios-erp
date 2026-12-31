"use strict";
// 매출 전용 뷰 — 기간·보기 전환·요약 한 줄·SVG 막대·순위 줄·드릴다운(docs/redesign/10-one-sheet.md §7-4). 계산은 data/revenue.js.
const { esc, formatKRW, filterChips } = require("./views");
const { facts } = require("./views.party");

const MONTHS = Array.from({ length: 12 }, (_, k) => k + 1);
// 기간 쿼리 문자열(링크·폼 유지). month은 숫자 또는 'all'.
function periodQS({ year, month }) { return `year=${Number(year)}&month=${month === "all" ? "all" : Number(month)}`; }
// 순이익은 검정, 적자만 빨강.
function profitCls(v) { return Number(v) < 0 ? "text-danger" : ""; }
/** 요약 한 줄(청구 목록과 같은 모양). items = [이름, 값 HTML][] */
function sumLine(items) {
  return `<dl class="mb-6 flex flex-wrap gap-x-8 gap-y-1 text-sm">${items.map(([label, html]) => `<div class="whitespace-nowrap"><dt class="inline text-muted">${esc(label)}</dt> <dd class="inline">${html}</dd></div>`).join("")}</dl>`;
}
const won = (v, tone = "") => `<span class="font-semibold tabular ${tone}">${formatKRW(v)}</span>`;
const section = (title, inner) => `<section><h2 class="border-b border-border pb-2 text-sm font-semibold">${esc(title)}</h2>${inner}</section>`;
const NONE = `<p class="py-2.5 text-sm text-muted">없음</p>`;

// 기간 칸 하나(GET 폼). **개요 전용** — 목록 탭은 기간 없이 전체 누적이다. 고르면 바로 조회된다(app.js [data-auto-submit]).
function revPeriodControl({ year, month, years, tab }) {
  const yrs = [...new Set([...(years || []), Number(year)])].sort((a, b) => b - a);
  const cur = `${Number(year)}-${month === "all" ? "all" : Number(month)}`;
  const opt = (v, label) => `<option value="${v}"${v === cur ? " selected" : ""}>${label}</option>`;
  const groups = yrs.map((y) => `<optgroup label="${y}년">${opt(`${y}-all`, `${y}년 전체`)}${[...MONTHS].reverse().map((m) => opt(`${y}-${m}`, `${y}년 ${m}월`)).join("")}</optgroup>`).join("");
  return `<form method="get" class="mb-4 flex items-center gap-2" data-auto-submit>
    <input type="hidden" name="tab" value="${esc(tab)}" />
    <select name="period" class="input w-auto" aria-label="기간">${groups}</select>
    <noscript><button type="submit" class="btn-ghost btn-sm">보기</button></noscript>
  </form>`;
}

// 보기 전환(개요/스탭별/업체·개인별). 기간은 개요 링크에만 — 목록 탭은 전체 누적이라 기간 개념이 없다.
function revTabs({ tab, year, month }) {
  const qs = periodQS({ year, month });
  return filterChips({
    chips: [{ key: "overview", label: "개요" }, { key: "staff", label: "스탭별" }, { key: "payer", label: "업체·개인별" }],
    activeKey: tab,
    hrefFn: (k) => (k === "overview" ? `/revenue?tab=overview&${qs}` : `/revenue?tab=${k}`),
  });
}

// 월별 매출·순이익 2막대 인라인 SVG(색=CSS 클래스 fill). monthly[k]={month,supply,profit}.
function revBarChart(monthly) {
  const max = Math.max(1, ...monthly.map((m) => m.supply));
  const W = 460, H = 168, base = H - 30, top = 14, n = monthly.length, slot = (W - 8) / n, bw = slot * 0.28;
  const bar = (x, v, cls) => { const h = Math.max(0, Math.round((v / max) * (base - top))); return `<rect x="${x.toFixed(1)}" y="${base - h}" width="${bw.toFixed(1)}" height="${h}" rx="2" class="${cls}"><title>${cls === "rev-bar" ? "매출" : "순이익"} ${formatKRW(v)}</title></rect>`; };
  const parts = monthly.map((m, k) => {
    const cx = 4 + k * slot + slot / 2;
    return bar(cx - bw - 1, m.supply, "rev-bar") + bar(cx + 1, m.profit, "rev-bar-profit")
      + `<text x="${cx.toFixed(1)}" y="${H - 14}" text-anchor="middle" class="rev-bar-label">${m.month}</text>`;
  }).join("");
  // 범례
  const legend = `<rect x="8" y="${H - 9}" width="9" height="9" class="rev-bar"/><text x="21" y="${H - 1}" class="rev-bar-label">매출</text>`
    + `<rect x="60" y="${H - 9}" width="9" height="9" class="rev-bar-profit"/><text x="73" y="${H - 1}" class="rev-bar-label">순이익</text>`;
  return `<svg viewBox="0 0 ${W} ${H}" class="w-full" role="img" aria-label="월별 매출·순이익 추세">${parts}${legend}</svg>`;
}

// 비교 증감(흐린 글씨). 비교할 값이 없으면 그리지 않는다.
function revDelta(label, cur, prev) {
  if (!prev || prev <= 0) return "";
  const pct = Math.round(((cur - prev) / prev) * 100);
  return ` <span class="text-xs text-muted">${label} ${pct >= 0 ? "▲" : "▼"}${Math.abs(pct)}%</span>`;
}

// 종류별 매출 막대(비중 = amount/total). 막대=인라인 SVG(width=pct, viewBox 100 단위).
function revTypeBreakdown(rows) {
  if (!rows.length) return NONE;
  const total = rows.reduce((s, r) => s + r.amount, 0) || 1;
  return rows.map((r) => {
    const pct = Math.round((r.amount / total) * 100);
    return `<div class="flex items-center gap-3 border-b border-border py-2.5 text-sm">
      <span class="w-20 shrink-0 truncate">${esc(r.label)}</span>
      <svg viewBox="0 0 100 8" preserveAspectRatio="none" class="h-2 min-w-0 flex-1" aria-hidden="true"><rect x="0" y="0" width="${pct}" height="8" rx="1" class="rev-bar"/></svg>
      <span class="w-10 shrink-0 text-right text-xs text-muted">${pct}%</span>
      <span class="w-24 shrink-0 text-right tabular">${formatKRW(r.amount)}</span>
    </div>`;
  }).join("");
}

// 세금 참고: 부가세 합계 + 외주 원천징수. 소액부징수·사업자 외주 예외를 반영하지 않아 '참고'라고 적는다.
function revTaxRows(tax) {
  const w = tax.withholding;
  return facts([
    ["부가세", won(tax.vatTotal)],
    ["외주 지급", won(tax.payoutTotal)],
    ["원천징수 3.3%", won(w.total)],
    ["실지급", won(w.net)],
  ]);
}

// 개요 — 요약 한 줄 → 월별 막대·종류별·스탭별·업체별·세금.
function revOverview({ summary, topStaff, topPayer, byType, tax, year, month }) {
  const c = summary.cmp;
  const vs = (curKey, key) => (c.isYear
    ? revDelta("전년", summary[curKey], c[`prevPeriod${key}`])
    : revDelta("전월", summary[curKey], c[`prevPeriod${key}`]) + revDelta("전년", summary[curKey], c[`prevYear${key}`]));
  const yearRows = [
    [`${year}년 매출(공급가)`, won(summary.ytdSupply) + (c.isYear ? vs("periodSupply", "Supply") : "")],
    [`${year}년 순이익`, won(summary.ytdProfit, profitCls(summary.ytdProfit)) + (c.isYear ? vs("periodProfit", "Profit") : "")],
  ];
  // '전체'를 고르면 기간 = 그 해라 같은 숫자를 두 번 적지 않는다.
  const sum = sumLine(c.isYear ? yearRows : [
    [`${Number(month)}월 매출(공급가)`, won(summary.periodSupply) + vs("periodSupply", "Supply")],
    [`${Number(month)}월 순이익`, won(summary.periodProfit, profitCls(summary.periodProfit)) + vs("periodProfit", "Profit")],
    ...yearRows,
  ]);
  const row = (r, href) => `<a href="${href}${r.id}" class="row-link flex items-center justify-between gap-3 border-b border-border px-2 py-2.5 text-sm"><span class="truncate">${esc(r.name)}</span><span class="tabular">${formatKRW(r.supply)}</span></a>`;
  // 상위 5개는 바로, 나머지는 펼침(무JS). unit: 스탭='명', 업체·개인='곳'.
  const top = (rows, href, unit) => {
    if (!rows.length) return NONE;
    const rest = rows.slice(5);
    return rows.slice(0, 5).map((r) => row(r, href)).join("") + (rest.length
      ? `<details><summary class="cursor-pointer px-2 py-2.5 text-sm text-muted hover:text-fg">전체 ${rows.length}${unit} 보기</summary>${rest.map((r) => row(r, href)).join("")}</details>`
      : "");
  };
  return `${sum}
    <div class="grid gap-x-12 gap-y-8 lg:grid-cols-2">
      ${section(`${year}년 월별`, `<div class="pt-3">${revBarChart(summary.monthly)}</div>`)}
      ${section("종류별 매출", revTypeBreakdown(byType))}
      ${section("스탭별 매출", top(topStaff, "/revenue?tab=staff&staff=", "명"))}
      ${section("업체·개인별 매출", top(topPayer, "/revenue?tab=payer&payer=", "곳"))}
      ${section("세금 참고", revTaxRows(tax))}
    </div>`;
}

// ── 마스터-디테일 왼쪽 순위 목록(2026-07-19) ──
// 선택은 URL 쿼리로만 표현하므로 JS 없음(이동 자체는 링크). 선택 행 강조는 연락처와 같은 규약(aria-current + tint).
// tint는 클래스로 직접 주고, [data-nav-list] a[aria-current] CSS(포커스 링 제거·hover 시 tint 유지)도 함께 걸린다
// — 2026-07-19 마커를 붙이며 그 셀렉터를 aria-current 값 무관으로 넓혔다(연락처 "true" / 매출 "page" 둘 다 매칭).
// 2단 배치(2026-07-19 사용자 요청 '건수는 금액 밑으로·라벨은 이름 밑으로'): 왼쪽=이름/부가(배지·건수), 오른쪽=금액/부가.
// 이름 옆 인라인 배지·이름 아래 전폭 한 줄이던 이전 구조는 배지가 이름 폭을 먹고 숫자가 좌우로 흩어져 스캔이 어려웠다.
function revListRow({ href, selected, title, subLeft = "", right, subRight = "" }) {
  const cur = selected ? ` aria-current="page"` : "";
  const tint = selected ? " bg-primary/10 font-semibold" : "";
  return `<a href="${esc(href)}"${cur} class="row-link block px-4 py-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40${tint}">
      <div class="flex items-start justify-between gap-3">
        <div class="min-w-0">
          <div class="truncate">${title}</div>
          ${subLeft ? `<div class="mt-0.5 truncate text-xs text-muted">${subLeft}</div>` : ""}
        </div>
        <div class="shrink-0 text-right">
          <div class="tabular text-sm font-semibold">${right}</div>
          ${subRight ? `<div class="mt-0.5 whitespace-nowrap text-xs text-muted">${subRight}</div>` : ""}
        </div>
      </div>
    </a>`;
}

// "2026-07-16" → "2026.7"(목록의 최근 거래월 표기). 값 없으면 빈 문자열.
function lastSeenLabel(ymd) {
  if (!ymd) return "";
  const s = String(ymd);
  return `최근 ${s.slice(0, 4)}.${Number(s.slice(5, 7))}`;
}

// 스탭 순위 목록(왼쪽 마스터) — 기간 없는 전체 누적(2026-07-19 렌즈 분리: 목록=전체, 드릴다운=기간).
// contactPanes가 고정 높이라 목록은 lg:overflow-y-auto 래퍼 안에서 스크롤한다.
// data-nav-list = 키보드 이동 마커(로드 시 선택 행 포커스+scrollIntoView, ↑↓로 앞뒤 이동).
// 2026-07-19 사용자 요청('업체 선택하면 목록이 맨 위로 간다·화살표로 다니고 싶다')으로 매출에도 부착 —
// 마커 이름이 옛 data-contact-list에서 일반화된 이유가 이것이다(연락처·업체그룹·매출 3화면 공용).
// 선택 행 포커스가 스크롤 위치 문제도 함께 푼다: 서버 렌더라 선택=페이지 재로드인데, 포커스가
// 그 행을 scrollIntoView해 목록이 보던 위치를 유지한다(마커가 없으면 스크롤이 0으로 돌아간다).
function revStaffList(rows, { selId = 0, unattributed = null } = {}) {
  // 미귀속(담당 없는 작업·세션)은 사람이 아니므로 **순위에 끼우지 않고 맨 아래**에 붙인다 —
  // 매출순으로 섞으면 '이번 달 1위'가 사람이 아닐 수 있고, 개요 Top 5도 오염된다(그쪽은 이 함수를 안 쓴다).
  const unatt = unattributed && unattributed.supply > 0 ? unattributed : null;
  if (!rows.length && !unatt) return NONE;
  const list = [...rows.map((r) => {
    const last = lastSeenLabel(r.last_issued);
    return revListRow({
      href: `/revenue?tab=staff&staff=${Number(r.id)}`,
      selected: Number(r.id) === Number(selId),
      title: esc(r.name),
      subLeft: `${r.is_external ? "외주 · " : ""}작업 ${r.task_cnt} · 세션 ${r.session_cnt}${last ? ` · ${esc(last)}` : ""}`,
      right: formatKRW(r.supply),
      subRight: `순이익 <span class="${profitCls(r.profit)}">${formatKRW(r.profit)}</span>`,
    });
  }), ...(unatt ? [revListRow({
    href: `/revenue?tab=staff&staff=none`,
    selected: String(selId) === "none",
    title: "미귀속",
    subLeft: `<span class="text-warning">담당 없음</span> · 작업 ${unatt.task_cnt} · 세션 ${unatt.session_cnt}`,
    right: formatKRW(unatt.supply),
    subRight: `순이익 <span class="${profitCls(unatt.profit)}">${formatKRW(unatt.profit)}</span>`,
  })] : [])].join("");
  // data-nav-list 값 = 스크롤 보존 키(2026-07-20) — 탭별로 따로 기억해야 스탭별↔업체개인별이 섞이지 않는다.
  return `<div data-nav-list="revenue:staff" class="lg:min-h-0 lg:flex-1 lg:overflow-y-auto">${list}</div>`;
}

// 업체·개인 순위 목록(왼쪽 마스터) — 기간 없는 전체 누적. 스크롤 래퍼는 revStaffList와 동일 이유.
function revPayerList(rows, { selId = 0 } = {}) {
  if (!rows.length) return NONE;
  const kindLabel = (k) => (k === "person" ? "개인" : k === "group" ? "그룹" : "업체");
  const list = rows.map((r) => {
    const last = lastSeenLabel(r.last_issued);
    return revListRow({
      href: `/revenue?tab=payer&payer=${Number(r.id)}`,
      selected: Number(r.id) === Number(selId),
      title: esc(r.name),
      subLeft: `${kindLabel(r.kind)}${last ? ` · ${esc(last)}` : ""}`,
      right: formatKRW(r.supply),
      subRight: `청구 ${r.invoice_cnt}건`,
    });
  }).join("");
  return `<div data-nav-list="revenue:payer" class="lg:min-h-0 lg:flex-1 lg:overflow-y-auto">${list}</div>`;
}

// "2026-07" → "2026년 7월". ym이 비면(발행일 없는 항목 — 현재 ISSUED 가드로 도달 불가하나 방어) 안전 문구.
function monthLabel(ym) {
  if (!ym) return "발행일 미상";
  const [y, m] = String(ym).split("-");
  return `${y}년 ${Number(m)}월`;
}

// 발행일 내림차순 배열을 월별로 묶는다(입력 순서 유지 = 최신 월 먼저).
// 각 항목은 {ym, amount, payout} 를 가져야 한다. 월 소계를 함께 계산한다.
function groupByMonth(items) {
  const out = [];
  let cur = null;
  items.forEach((it) => {
    if (!cur || cur.ym !== it.ym) {
      cur = { ym: it.ym, items: [], supply: 0, payout: 0 };
      out.push(cur);
    }
    cur.items.push(it);
    cur.supply += it.amount || 0;
    cur.payout += it.payout || 0;
  });
  return out;
}

// 월 그룹 헤더(월 이름 + 소계). profit=true면 순이익 소계도 함께.
function monthHeader(g, { profit = false } = {}) {
  const p = g.supply - g.payout;
  return `<div class="mt-8 flex items-baseline justify-between border-b border-border px-2 pb-2">
      <h3 class="text-sm font-semibold">${esc(monthLabel(g.ym))}</h3>
      <div class="tabular text-sm">
        <span class="font-semibold">${formatKRW(g.supply)}</span>
        ${profit ? `<span class="ml-2 text-xs text-muted">순이익 <span class="${profitCls(p)}">${formatKRW(p)}</span></span>` : ""}
      </div>
    </div>`;
}

// 행의 이름 = **아티스트**(2026-07-20 사용자 요청 '프로젝트명 말고 아티스트명으로 — 프로젝트명은 크게 중요치 않다').
// 프로젝트명이 '회사명 + 아티스트'를 반복하는 경우가 많아(예: '더블유엠코퍼레이션 차가을') 아티스트가 더 짧고 정확하다.
// 다중 아티스트는 프로젝트 목록과 같은 규칙으로 '첫 외 N'(projectArtistOnly 재사용).
// 아티스트가 비면 프로젝트명으로 폴백한다(실측 프로덕션 92/92가 아티스트를 갖지만 계약상 빈 값이 가능).
function rowName(artist, projectTitle) {
  const { projectArtistOnly } = require("./views.projects"); // 지연 require(순환 회피)
  return projectArtistOnly({ artist }) || projectTitle || "";
}

// "2026-01-31" → "1월 31일"(세션 실제 날짜 — 발행월과 다른 달일 수 있어 월까지 쓴다).
function sessionDayLabel(ymd) {
  const s = String(ymd || "");
  if (s.length < 10) return ""; // 형식이 다르면 'NaN월 NaN일' 대신 생략(issuedDayLabel과 같은 방어)
  return `${Number(s.slice(5, 7))}월 ${Number(s.slice(8, 10))}일`;
}

// "2026-03-08" → "8일"(월 헤더에 년·월이 이미 있으므로 일만 — 칸을 좁혀 이름에 폭을 준다).
function issuedDayLabel(ymd) {
  const s = String(ymd || "");
  return s.length >= 10 ? `${Number(s.slice(8, 10))}일` : "";
}

/**
 * 상세 항목 행(스탭·청구처 공용) — `발행일 | 가운데 | 이름 · 세부 ↗ | 금액` 4칸 정렬
 * (2026-07-19 사용자 요청 '항목별로 나눠'. 청구처 탭에도 2026-07-20 동일 적용).
 * 가운데 칸은 행마다 가장 갈리는 값: 스탭=일의 종류(믹싱·공연·녹음), 청구처=상태(발행·입금).
 * 폭은 `.rev-item` CSS 그리드가 잡는다(서버 렌더 인라인 style은 CSP에 막혀 조용히 무시된다 — 함정 #27).
 * 월 그룹이 여럿이라 표 헤더는 두지 않는다(그룹마다 반복되면 시끄럽고, 내용만으로 각 칸이 무엇인지 읽힌다).
 * @param {{href:string, date:string, mid:string, name:string, detail?:string, amount:number}} it
 *   `mid`는 **이미 빌드된 HTML**(배지 등) — 호출부가 esc 책임을 진다(listRow의 left/right와 같은 관례).
 */
function revItemRow(it) {
  const [open, close] = it.href ? [`<a href="${esc(it.href)}" target="_blank" rel="noopener" class="rev-item row-link`, "</a>"] : [`<div class="rev-item`, "</div>"];
  return `${open} border-b border-border px-2 py-2.5">
      <span class="rev-item-day tabular text-xs text-muted">${esc(issuedDayLabel(it.date))}</span>
      <span class="rev-item-kind truncate text-sm">${it.mid}</span>
      <span class="rev-item-name min-w-0 truncate text-sm" title="${esc(it.detail ? `${it.name} · ${it.detail}` : it.name)}">
        <span class="font-medium">${esc(it.name)}</span>${it.detail ? ` <span class="text-muted">· ${esc(it.detail)}</span>` : ""}
      </span>
      <span class="rev-item-amt tabular text-sm font-semibold">${formatKRW(it.amount)}</span>
    ${close}`;
}

/**
 * 청구처 상세 행의 '세부' — 스탭 상세와 같은 자리(여럿 중 어느 것).
 * 라인 1개: 곡 제목(프로젝트명과 같으면 생략) 또는 세션 날짜. 여러 개: 'N개 항목'.
 */
function payerItemDetail(inv) {
  if (Number(inv.item_count) > 1) return `${inv.item_count}개 항목`;
  const d = inv.work_detail || "";
  if (!d) return "";
  // 세션이면 'YYYY-MM-DD' → '7월 15일', 작업이면 곡 제목(프로젝트명과 같으면 중복이라 생략).
  if (/^\d{4}-\d{2}-\d{2}$/.test(d)) return sessionDayLabel(d);
  // 표시 이름(아티스트)과 같을 때만 생략 — 프로젝트명과 비교하면 안 보이는 값 때문에 곡 제목이 사라진다.
  return d === rowName(inv.artist, inv.project_title) ? "" : d;
}

// 스탭 상세 — 월별 그룹(최신 월 우선). 월 안에서 작업·세션을 **섞어** 날짜순으로 둔다
// (2026-07-19 사용자 확정: 월별 리듬이 목적인데 종류로 먼저 가르면 리듬이 두 번 쪼개진다).
function revStaffDetail(data) {
  const { taskTypeLabel } = require("./data");
  const { tasks, sessions, supply, payout, profit } = data;
  // 종류(kind) = 실제 일의 종류. '작업'/'세션' 배지는 안 붙인다(2026-07-19 사용자 확정) —
  // 작업은 믹싱·보컬튠·스템제작, 세션은 녹음·공연·촬영이라 종류만으로 구분되고 배지는 자리만 먹는다.
  // detail = "여럿 중 어느 것"을 답하는 자리: 후반작업은 곡 제목, 세션은 실제 세션 날짜.
  //   세션 날짜가 여기 오는 이유 — 주 날짜는 **발행일**(매출 기준·월 그룹과 일치)인데, 앵콜 공연 이틀치가
  //   한 청구서에 묶이면 발행일만으론 두 행이 완전히 같아져 몇 건인지도 구분이 안 된다(실데이터 확인).
  const items = [
    ...tasks.map((t) => ({
      ym: String(t.issued_date || "").slice(0, 7), date: String(t.issued_date || ""),
      kind: taskTypeLabel(t.task_type), project: rowName(t.artist, t.project_title),
      // 곡 제목이 **화면에 뜨는 이름**과 같으면 같은 말 두 번 — 생략. 프로젝트명이 아니라 표시 이름과 비교해야 한다
      // (이름이 아티스트로 바뀐 뒤 프로젝트명과 비교하면, 안 보이는 값과 같다는 이유로 곡 제목이 사라진다).
      detail: t.track_title && t.track_title !== rowName(t.artist, t.project_title) ? t.track_title : "",
      href: `/projects/${t.project_id}?tab=tracks`, amount: t.amount || 0, payout: t.worker_rate || 0,
    })),
    ...sessions.map((s) => ({
      ym: String(s.issued_date || "").slice(0, 7), date: String(s.issued_date || ""),
      kind: s.session_type, project: rowName(s.artist, s.project_title), detail: sessionDayLabel(s.session_date),
      href: `/projects/${s.project_id}?tab=sessions`, amount: s.amount || 0, payout: s.payout || 0,
    })),
  ].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  // 항목이 발행일 내림차순이라 첫 항목이 최근 거래(2026-07-19 스펙 §2 — 상단 총계에 최근 거래월 포함).
  const last = items.length ? lastSeenLabel(items[0].date) : "";
  const summary = sumLine([["매출(공급가)", won(supply)], ["외주 지급", won(payout)], ["순이익", won(profit, profitCls(profit))], ...(last ? [["", esc(last)]] : [])]);
  const groups = groupByMonth(items).map((g) => `${monthHeader(g, { profit: true })}
    ${g.items.map((it) => revItemRow({
      href: it.href, date: it.date, name: it.project, detail: it.detail, amount: it.amount,
      // 긴 커스텀 작업 종류는 칸에서 …로 잘리므로 title로 읽히게 한다.
      mid: `<span title="${esc(it.kind)}">${esc(it.kind)}</span>`,
    })).join("")}`).join("");
  return `${summary}${groups}`;
}

// 청구처 상세 — 월별 그룹(최신 월 우선). 월 소계는 매출(공급가)만(청구처엔 외주지급 개념이 없다).
/** `openInvoice`=청구서를 볼 수 있는 사람인지(아니면 줄에 링크가 없다). */
function revPayerDetail(data, { openInvoice = true } = {}) {
  const { invoices, supply, invoice_cnt } = data;
  // 방어적 정렬(발행일 내림차순) — revStaffDetail과 동일 수준: 데이터 레이어 SQL 정렬(ORDER BY issued_date DESC)이
  // 진실원천이지만, 그게 바뀌어도 같은 달이 여러 그룹으로 쪼개지는 조용한 회귀가 나지 않게 뷰에서도 보장한다.
  const sorted = [...invoices].sort((a, b) => (a.issued_date < b.issued_date ? 1 : a.issued_date > b.issued_date ? -1 : 0));
  // 정렬된 배열의 첫 항목이 최근 거래(2026-07-19 스펙 §2 — 상단 총계에 최근 거래월 포함).
  const last = sorted.length ? lastSeenLabel(sorted[0].issued_date) : "";
  const summary = sumLine([["매출(공급가)", won(supply)], ["청구", `${invoice_cnt}건`], ...(last ? [["", esc(last)]] : [])]);
  const items = sorted.map((inv) => ({ ym: String(inv.issued_date || "").slice(0, 7), amount: inv.supply || 0, payout: 0, inv }));
  // 스탭 상세와 **같은 칸·같은 내용**(2026-07-20 사용자 요청 '일관성이 떨어진다'):
  // 가운데 = 일의 종류(믹싱·녹음·공연), 세부 = 곡 제목 또는 세션 날짜.
  // 행 단위는 청구서 그대로 — 할인이 청구서 단위라 라인 합 ≠ 매출이기 때문(revenueForPayer 주석 참조).
  // 그래서 **금액은 청구서 매출(할인 반영)** 이고 종류·세부만 그 청구서의 첫 라인에서 온다.
  // 라인이 여러 개면 세부를 'N개 항목'으로 접는다(실측 18건 중 1건뿐이라 드문 경우).
  const groups = groupByMonth(items).map((g) => `${monthHeader(g)}
    ${g.items.map(({ inv }) => revItemRow({
      href: openInvoice ? `/invoices/${inv.id}` : "",
      date: inv.issued_date,
      mid: `<span title="${esc(inv.work_kind || "")}">${esc(inv.work_kind || "")}</span>`,
      name: rowName(inv.artist, inv.project_title) || `청구 #${inv.id}`,
      detail: payerItemDetail(inv),
      amount: inv.supply,
    })).join("")}`).join("");
  return `${summary}${groups}`;
}

module.exports = { revPeriodControl, revTabs, revBarChart, revDelta, revTypeBreakdown, revTaxRows, revOverview, revStaffList, revPayerList, revStaffDetail, revPayerDetail, groupByMonth };
