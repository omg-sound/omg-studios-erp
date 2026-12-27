"use strict";
// 연락처 전용 뷰(2026-07-17 마스터-디테일 전환) — 왼쪽 이름 목록 + 오른쪽 읽기/편집 패널.
// 옛 표(contactTable)는 소비처가 0이 되어 제거됨 — 연락처는 '비교'가 아니라 '찾기' 화면이라 열 폭 튜닝이 계속 실패했다(설계 문서 참조).
const { esc, personName, listGroup, copyable, dataTable, tabBar } = require("./views");
const { kstYmd } = require("./lib/date"); // DB는 UTC — 표시는 KST(2026-07-20)

/**
 * 2단 골격. lg 이상 = [이름 목록 18rem | 상세]. 미만 = 한 단(선택 여부로 한쪽만).
 * 서버가 선택 여부를 알고 클래스를 정하므로 JS가 없다.
 * backHref/backLabel: 좁은 화면(<lg)은 왼쪽 목록이 숨겨져 목록으로 돌아갈 길이 없다 → 상세 위에 lg:hidden 뒤로가기.
 * (pageHeader의 back은 전 폭에서 보이므로 이건 lg:hidden이라야 데스크톱에서 중복되지 않는다.)
 * @param {{left:string, right:string, hasSelection:boolean, backHref?:string, backLabel?:string}} o
 */
function contactPanes({ left, right, hasSelection, backHref = "", backLabel = "", widthKey = "clListW", heightClass = "lg:h-[calc(100vh-14rem)]", wideList = false, narrowList = false, rightWide = false }) {
  const leftCls = hasSelection ? "hidden lg:flex" : "block lg:flex"; // lg에선 flex-col(검색 고정 + 목록 스크롤)
  const rightCls = hasSelection ? "block" : "hidden lg:block";
  const back = hasSelection && backHref
    ? `<a href="${esc(backHref)}" class="mb-3 inline-block text-sm text-primary hover:underline lg:hidden">← ${esc(backLabel)}</a>`
    : "";
  // lg: 패널 영역을 뷰포트 고정 높이 **flex**로 — **페이지 자체는 스크롤되지 않고** 좌(목록)·우(상세)가 각자 내부 스크롤(마스터-디테일 표준, 2026-07-18 재설계).
  // 이전엔 왼쪽만 lg:sticky라 헤더가 스크롤되며 목록이 함께 밀리고(전환 중 흔들림) 아래 빈 공간이 생겼다 → 고정 높이 flex 영역으로 교체.
  // 높이=100vh-14rem(상단 줄 + py-6 + pageHeader + 탭). flex 자식은 stretch로 전체 높이를 채우고 min-h-0로 내부 스크롤 허용. 좌측은 flex-col(검색 고정 + 목록만 스크롤).
  // 이름 목록 폭 = 드래그 조절(2026-07-18 사용자 요청). 폭은 CSS 변수 --cl-list-w(lg에서만·기본 18rem), app.js가
  // 리사이저 드래그로 갱신·localStorage 저장. 리사이저는 lg 이상만(모바일은 한 단이라 조절 불필요).
  // 높이·폭 저장 키는 화면별로 다를 수 있어 파라미터화(기본값 = 연락처 기준). 매출은 기간 컨트롤 줄이 하나 더 있어 더 낮은 높이를 넘긴다.
  // wideList = 목록 **기본** 폭만 넓게(.cl-list-wide가 var 폴백을 22rem으로 교체). 저장키를 분리해도 CSS 기본값 18rem은
  // .cl-col-left 한 규칙이라 화면 간 공유되므로, 매출처럼 이름+금액+건수를 담는 목록만 넓히려면 이 훅이 필요하다.
  // 드래그 저장값(--cl-list-w)이 있으면 항상 그쪽이 이긴다(폴백은 미저장일 때만 쓰인다).
  // rightWide = 오른쪽 패널의 읽기 폭 제한(max-w-content, 768px) 해제. 기본은 읽기 폭이 맞다(사람·업체 상세는 읽는
  // 화면이다). 다만 **환경설정처럼 오른쪽이 여러 열의 인라인 편집 표**면 768px 안에서 열이 잘려 순서·삭제 버튼에
  // 손이 닿지 않는다(2026-07-29 실측: 요금표 행 963px가 726px 패널에 잘림) — 그 화면만 이 훅으로 폭을 연다.
  return `<div class="cl-panes${wideList ? " cl-list-wide" : ""}${narrowList ? " cl-list-narrow" : ""} lg:flex lg:gap-2 ${heightClass}" data-cl-panes data-cl-width-key="${esc(widthKey)}">
      <div class="${leftCls} cl-col-left lg:shrink-0 lg:min-h-0 lg:flex-col">${left}</div>
      <div class="cl-resizer hidden lg:block" data-cl-resizer role="separator" aria-orientation="vertical" tabindex="0" aria-label="목록 폭 조절" title="드래그로 목록 폭 조절"></div>
      <div class="${rightCls} min-w-0 lg:flex-1 lg:min-h-0 lg:overflow-y-auto lg:pl-2 lg:pr-1">${back}<div class="${rightWide ? "" : "max-w-content"}">${right}</div></div>
    </div>`;
}

/** '연락처' 메뉴의 탭 — 사람(역할 필터)과 업체·그룹이 한 줄에 있다. counts={키:건수}. */
const PEOPLE_TABS = [["all", "전체"], ["artist", "아티스트"], ["associate", "관계자"], ["worker", "외주"], ["staff", "스태프"], ["company", "업체"], ["group", "그룹"]];
function peopleTabs({ active, counts, q = "" }) {
  const qs = q ? `&q=${encodeURIComponent(q)}` : "";
  return tabBar({
    tabs: PEOPLE_TABS.map(([key, label]) => ({ key, label: `${label} ${counts[key]}` })),
    activeKey: active,
    hrefFn: (k) => (k === "company" || k === "group" ? `/clients?group=${k}${qs}` : `/contacts?tab=${k}${qs}`),
  });
}

/**
 * 이름만 있는 마스터 목록(애플 연락처식). 소속·역할·전화를 넣지 않는 게 요점 — 폭 경쟁이 사라진다.
 * `listGroup({filterList:true})`가 app.js 실시간 필터 계약(data-filter-list/data-filter-empty)을 제공한다.
 * @param {{rows:object[], selectedId?:number|null, hrefFn:(row:object)=>string, keyFn?:(row:object)=>string}} o
 *   keyFn = **초성 그룹 키**(기본 = 표시명). 업체 목록은 법인 표기를 뗀 상호를 넘겨 정렬과 같은 키를 쓴다
 *   (2026-07-20 — 정렬과 초성이 다른 규칙이면 목록 순서와 헤더가 어긋난다).
 *   labelFn = 행 라벨을 **이미 esc된 HTML**로 그린다(기본 = esc(표시명)). 업체 목록이 법인 표기만 옅게 칠하는 데 쓴다 —
 *   글자는 그대로라 실시간 필터(textContent 매칭)와 검색은 영향받지 않는다.
 */
function contactNameList({ rows, selectedId = null, hrefFn, keyFn = null, labelFn = null, scrollKey = "" }) {
  const { chosungOf, chosungTextOf } = require("./lib/chosung"); // 지연 require
  // 초성별 그룹 헤더(iCloud식) — 목록은 이미 이름순 정렬이라 같은 초성이 연속. 초성이 바뀌는 지점에 sticky 헤더 삽입.
  // 헤더는 <div>(키보드 이동은 <a>만 순회해 자연히 건너뜀). 검색 중엔 실시간 필터가 헤더 텍스트도 안 맞아 함께 숨김(iCloud와 동일).
  const items = [];
  const keys = []; // 레일용: 등장 순서의 distinct 초성
  let curKey = null;
  rows.forEach((c) => {
    const key = chosungOf(keyFn ? keyFn(c) : personName(c));
    if (key !== curKey) {
      curKey = key;
      keys.push(key);
      items.push(`<div class="cl-cho-head" data-cho-head="${esc(key)}">${esc(key)}</div>`);
    }
    const active = Number(selectedId) === Number(c.id);
    const cls = active ? "bg-primary/10 font-semibold text-fg" : "text-fg";
    // 초성 검색 키(2026-08-02) — **서버가 찍어 두고 app.js는 비교만 한다**(클라이언트가 초성을 다시 계산하면
    // 한글 자모 규칙이 두 벌이 된다). 본명·활동명 각각의 초성열을 공백으로 이어 붙인다: 질의는 초성만이라
    // 공백을 포함하지 않으므로 부분 일치가 토큰을 넘나들 일이 없다. 서버 검색(listContacts)도 같은 두 필드를 본다.
    const cho = [c.name, c.activity_name].filter(Boolean).map(chosungTextOf).filter(Boolean).join(" ");
    // ⚠️data-cho는 aria-current **앞**에 — 뒤에 붙이면 `aria-current="true">이름<` 인접을 검사하는
    // 기존 계약 테스트(clients-panes)가 깨진다(선택 행이 이름을 보여주는지가 그 테스트의 요지).
    items.push(`<a href="${esc(hrefFn(c))}" class="row-link block truncate px-3 py-2 text-sm ${cls}"${cho ? ` data-cho="${esc(cho)}"` : ""}${active ? ' aria-current="true"' : ""}>${labelFn ? labelFn(c) : esc(personName(c))}</a>`);
  });
  // 오른쪽 초성 인덱스 레일(스크롤쪽) — 클릭/드래그로 그 초성 섹션으로 이동(app.js [data-cho-rail], lg 이상만).
  const rail = keys.length > 1
    ? `<div class="cl-rail" data-cho-rail aria-hidden="true">${keys.map((k) => `<button type="button" class="cl-rail-item" data-cho-jump="${esc(k)}" tabindex="-1">${esc(k)}</button>`).join("")}</div>`
    : "";
  // data-nav-list = app.js 키보드 이동 마커(선택 행 포커스 + ↑↓로 앞뒤 이동, 2026-07-17 사용자 요청).
  // 이름이 일반적인 이유: 연락처·업체그룹·매출 순위 목록이 같은 동작을 공유한다(2026-07-19 매출 추가 시 개명).
  // **값 = 스크롤 보존 키**(2026-07-20 사용자 리포트 '첫 선택 때만 스크롤이 튄다'): app.js가 URL에서 키를 만들면
  // 목록(`/contacts`, 탭 쿼리 없음)과 상세(`/contacts/24?tab=all`)가 **다른 키**가 돼 첫 이동에서만 복원이 실패했다.
  // 활성 탭을 아는 건 서버뿐이라 서버가 키를 직접 찍는다(빈 값이면 app.js가 옛 URL 방식으로 폴백).
  // lg: 왼쪽 열(flex-col) 안에서 **검색은 위에 고정, 목록만 flex-1로 남은 높이를 채워 내부 스크롤**(contactPanes 고정 높이 영역과 함께 동작).
  // 모바일(<lg)은 flex-1/overflow가 없어 페이지와 함께 흐른다(한 단이라 그대로). 레일은 이 relative 래퍼 기준 절대배치.
  return `<div class="cl-listwrap relative lg:flex lg:min-h-0 lg:flex-1 lg:flex-col">
      <div data-nav-list="${esc(scrollKey)}" class="lg:min-h-0 lg:flex-1 lg:overflow-y-auto">${listGroup({ rows: items, filterList: true })}</div>
      ${rail}
    </div>`;
}

/**
 * 읽기 뷰에서 **연락처 밖으로 나가는 링크**(회사·프로젝트·외주·환경설정)는 새 탭으로 연다(2026-07-17 사용자 요청).
 * 이유: 왼쪽 목록이 곧 작업 맥락인데, 같은 탭에서 프로젝트를 열면 그 화면의 백링크가 연락처가 아니라 프로젝트 목록이라
 * 보던 사람으로 돌아오기 번거롭다. 연락처 안에 머무는 링크([편집]·이름 목록)는 같은 탭 유지.
 */
const OUT = ' target="_blank" rel="noopener"';

/** 읽기 뷰 한 줄(라벨 + 값). 값은 이미 esc/copyable 처리된 HTML. */
function readRow(label, valueHtml) {
  return `<div class="border-t border-border/60 px-4 py-3 first:border-t-0">
      <div class="text-xs text-muted">${esc(label)}</div>
      <div class="mt-0.5 text-sm">${valueHtml}</div>
    </div>`;
}

/**
 * 읽기 뷰 — 탭 없이 한 화면 스크롤(2026-07-17 사용자 결정).
 * 순서: 헤더 → 연락 정보 → 소속(+이력) → 메모 → 참여 내역 → 연동 정보.
 * 편집은 별도 경로(editHref) — '상세=바로 편집'은 연락처에서만 '읽기 후 편집'으로 뒤집었다(클라이언트 상세는 그대로).
 * @param {string} [o.extras] 신뢰 HTML — esc 없이 그대로 삽입된다(호출부가 esc 책임). 사용자 입력을 그대로 흘려보내지 말 것.
 */
function contactReadView(p, { affs = [], group = null, projects = [], sessions = [], invoices = [], editHref, extras = "" } = {}) {
  const { classifyParty } = require("./data"); // 지연 require(순환 회피)
  const dash = '<span class="text-muted">—</span>';
  const currentAffs = affs.filter((a) => !a.ended_on);
  const badges = classifyParty(p, currentAffs[0]).map((t) => `<span class="badge ${t.cls}">${esc(t.label)}</span>`).join(" ");
  const header = `<div class="mb-4 flex items-start justify-between gap-3">
      <div class="min-w-0">
        <h1 class="truncate font-display text-2xl font-semibold text-fg">${esc(personName(p))}</h1>
        ${badges ? `<div class="mt-1 flex flex-wrap gap-1">${badges}</div>` : ""}
      </div>
      <a href="${esc(editHref)}" class="btn-ghost btn-sm shrink-0">편집</a>
    </div>`;

    const contact = `<div class="card p-0">
      ${readRow("전화", p.phone ? copyable(p.phone) : dash)}
      ${readRow("이메일", p.email ? copyable(p.email) : dash)}
      ${p.biz_no ? readRow("사업자등록번호", copyable(p.biz_no)) : ""}
      ${p.cash_receipt_no ? readRow("현금영수증 정보", copyable(p.cash_receipt_no)) : ""}
    </div>`;

  const orgLine = currentAffs.length
    ? currentAffs.map(a => a.client_id ? `<a href="/clients/${a.client_id}"${OUT} class="text-primary hover:underline">${esc(a.client_name || "")} ↗</a>` : dash).join(" / ")
    : dash;
  const timeline = affs.length
    ? `<div class="divide-y divide-border/60">${affs.map((a) => `
        <div class="flex items-center justify-between gap-3 px-4 py-2 text-sm">
          <div class="min-w-0">
            <span class="badge ${a.ended_on ? "badge-neutral" : "badge-success"}">${a.ended_on ? "종료" : "현재"}</span>
            <span class="font-medium">${esc(a.client_name || "무소속")}</span>
            ${a.title ? `<span class="text-muted">${esc(a.title)}</span>` : ""}
          </div>
          <span class="shrink-0 text-xs text-muted">${esc(a.started_on || "?")} ~ ${esc(a.ended_on || "현재")}</span>
        </div>`).join("")}</div>`
    : "";
  // 소속 그룹(개인 아티스트 → 그룹) — 편집 폼엔 groupCombo가 있는데 읽기 뷰에만 빠져 있었다(2026-07-20 사용자 리포트).
  // 그룹 상세(업체·그룹)에는 '멤버'가 보이는데 그 멤버의 연락처엔 그룹이 안 보이던 비대칭. 값이 있을 때만 렌더(부서와 같은 규칙).
  const groupLine = group
    ? `<a href="/clients/${group.id}"${OUT} class="text-primary hover:underline">${esc(group.activity_name || group.name || "")} ↗</a>`
    : "";
  const org = `<div class="card p-0">
      ${readRow("회사", orgLine)}
      ${groupLine ? readRow("소속 그룹", groupLine) : ""}
      ${readRow("직책", p.job_title ? esc(p.job_title) : dash)}
      ${p.department ? readRow("부서", esc(p.department)) : ""}
      ${timeline ? `<div class="border-t border-border/60 pt-2"><div class="px-4 text-xs text-muted">소속 이력</div>${timeline}</div>` : ""}
    </div>`;

  const memo = p.memo ? `<div class="card"><div class="text-xs text-muted">메모</div><div class="mt-0.5 whitespace-pre-wrap text-sm">${esc(p.memo)}</div></div>` : "";

  // 참여 내역 — 2026-07-17 만든 표를 그대로 재사용(열 순서·작성일 표기는 프로젝트 목록과 통일).
  // **참여가 0이면 그 섹션(헤딩·빈 안내)을 통째로 숨긴다**(2026-07-17 사용자 요청, 세션→프로젝트 순으로 확장):
  // 관계자·연락처 대다수가 프로젝트·세션 참여가 없어 '0 + 빈 안내'가 매번 자리만 차지했다. 둘 다 0이면 참여 내역 영역 자체가 없다.
  const projectTable = !projects.length
    ? ""
    : dataTable(
        [
          { label: "아티스트", w: "w-[10rem]", hide: "sm", mCard: "tl" },
          { label: "제작사", w: "w-[10rem]", hide: "lg", mobileHide: true },
          { label: "프로젝트", primary: true, mCard: "bl" },
          { label: "작성일", w: "w-[6.5rem]", nowrap: true, mCard: "tr" },
        ],
        projects.map((pr) => {
          const link = (inner, cls = "") => `<a href="/projects/${pr.id}"${OUT} class="dt-link ${cls}">${inner}</a>`;
          const company = pr.production_company || pr.artist_company || "";
          return { cells: [
            pr.artist ? link(esc(pr.artist), "font-medium") : dash,
            company ? link(esc(company), "text-muted") : dash,
            link(esc(pr.title), "font-medium"),
            link(esc(kstYmd(pr.created_at)), "text-muted"),
          ] };
        })
      );
  const sessionTable = !sessions.length
    ? ""
    : dataTable(
        [
          { label: "날짜", w: "w-[7rem]", nowrap: true, mCard: "tl" },
          { label: "시간", w: "w-[7.5rem]", hide: "md", nowrap: true, mobileHide: true },
          { label: "종류", w: "w-[6rem]", hide: "sm", mCard: "tr" },
          { label: "프로젝트", primary: true, mCard: "bl" },
          { label: "상태", w: "w-[5rem]", mCard: "br" },
        ],
        sessions.map((s) => {
          const link = (inner, cls = "") => `<a href="/projects/${s.project_id}?tab=sessions"${OUT} class="dt-link ${cls}">${inner}</a>`;
          const time = s.all_day ? "종일" : s.start_time ? `${s.start_time}${s.end_time ? `–${s.end_time}` : ""}` : "";
          return { cells: [
            link(esc(s.session_date), "font-medium"),
            time ? link(esc(time), "text-muted") : dash,
            link(esc(s.session_type), "text-muted"),
            link(esc(s.project_title || ""), "font-medium"),
            link(esc(s.status), "text-muted"),
          ] };
        })
      );

  const section = (label, count, table) =>
    table ? `<h2 class="mb-2 mt-6 font-display text-lg font-semibold text-fg">${label} ${count}</h2>${table}` : "";
  const activity = `${section("프로젝트", projects.length, projectTable)}${section("세션", sessions.length, sessionTable)}`;

  // 청구·결제 — 이 사람이 청구처(payer)인 청구서. 개인 현금영수증 결제를 여기서 확인(업체 상세와 동일 부품, 있을 때만).
  const { clientBillingSection } = require("./views.clients"); // 지연 require(순환 회피)
  const billing = invoices.length ? section("청구·결제", invoices.length, clientBillingSection(invoices)) : "";

  return `${header}
    <div class="space-y-3">${contact}${org}${memo}</div>
    ${activity}
    ${billing}
    ${extras ? `<div class="mt-6 space-y-1 text-sm">${extras}</div>` : ""}`;
}

/**
 * 읽기 뷰 '연동 정보'(extras) 조립 — 아티스트명 · 대표 업체 · 담당자 연동 배지.
 * 연락처 메뉴와 관계자 탭이 같은 읽기 뷰를 쓰므로(설계 §4) 이 파생 정보도 한곳에서 만든다.
 * extras는 contactReadView에 **esc 없이** 삽입되므로 사용자 데이터(이름 등)의 esc는 이 함수 책임이다.
 * @param {object} p 사람 party
 */
function contactExtras(p) {
  const { orgsWithOwnerParty, getManagerByPartyId } = require("./data"); // 지연 require(순환 회피 — classifyParty와 동일 패턴)
  const linkedManager = getManagerByPartyId(p.id);
  const ownerClients = orgsWithOwnerParty(p.id);
  return [
    p.activity_name ? `<div><span class="text-muted">아티스트명</span> ${esc(p.activity_name)}</div>` : "",
    ownerClients.length ? `<div><span class="text-muted">대표 업체</span> ${ownerClients.map((oc) => `<a href="/clients/${oc.id}"${OUT} class="text-primary hover:underline">${esc(oc.name)} ↗</a>`).join(", ")}</div>` : "",
    linkedManager
      ? `<div><span class="text-muted">담당자 연동</span> ${linkedManager.user_id != null
          ? `<span class="badge badge-info">하우스 엔지니어</span> <a href="/settings?s=users"${OUT} class="text-primary hover:underline">${esc(linkedManager.name)} ↗</a>`
          : `<span class="badge badge-neutral">외주 작업자</span> <a href="/workers/${linkedManager.id}"${OUT} class="text-primary hover:underline">${esc(linkedManager.name)} ↗</a>`}</div>`
      : "",
  ].filter(Boolean).join("");
}

module.exports = { contactPanes, contactNameList, contactReadView, contactExtras, peopleTabs };
