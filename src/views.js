"use strict";

/**
 * 서버 렌더 HTML 템플릿 헬퍼. Claude 스타일(크림 + 클레이 + 세리프 제목 + 라인아이콘).
 * 공통 레이아웃 + 사이드바(데스크톱 고정) + 모바일 상단바/드로어.
 */

const fs = require("fs");
const path = require("path");
const { currentThemeAttrs, currentShortcuts } = require("./lib/request-theme");

/**
 * 캐시 버스팅 버전: 배포 때마다 새로 빌드되는 정적 자산(app.css·app.js)의 mtime+size로 산출.
 * `/css/app.css?v=...`처럼 붙여, CSS가 바뀌면 브라우저가 옛 캐시 대신 새 파일을 받게 한다.
 * (함정: 캐시 버스팅이 없으면 배포해도 브라우저가 옛 CSS를 써서 레이아웃이 깨져 보인다.)
 */
// ⚠️ 버전 계산에 **URL로 내보내는 정적 파일을 전부** 넣는다(2026-07-20). 예전엔 app.css·app.js만 봐서
// theme-init.js나 viewer.js만 고치면 버전이 그대로였다 — 캐시가 1시간일 땐 곧 만료돼 티가 안 났지만,
// 같은 날 캐시를 1년 immutable로 올리면서 **그 파일이 영영 갱신 안 되는** 위험으로 바뀌었다.
// 새 정적 파일을 layout에서 참조하기 시작하면 이 목록에도 반드시 추가할 것(guardrails-ui 계약으로 잠금).
const ASSET_FILES = ["css/app.css", "js/app.js", "js/theme-init.js", "js/viewer.js"];
const ASSET_VERSION = (() => {
  try {
    const stats = ASSET_FILES.map((f) => fs.statSync(path.join(__dirname, "../public", f)));
    const mtime = Math.max(...stats.map((s) => s.mtimeMs));
    const size = stats.reduce((a, s) => a + s.size, 0);
    return Math.floor(mtime).toString(36) + "-" + size.toString(36);
  } catch (_e) {
    return Date.now().toString(36);
  }
})();

/** XSS 방지: HTML 이스케이프. 사용자 입력은 반드시 통과시킬 것. */
function esc(s) {
  if (s == null) return "";
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** 원 단위 정수 → "₩1,234,000" */
function formatKRW(amount) {
  const n = Number(amount || 0);
  return new Intl.NumberFormat("ko-KR", { style: "currency", currency: "KRW", maximumFractionDigits: 0 }).format(n);
}

/** 사람 표시명: 주명(보조명) — 보조명이 있고 주명과 다르면 괄호 병기. 연락처=본명(활동명), 아티스트=활동명(본명). 반환은 raw(호출부 esc 필요). */
function personLabel(main, alt) {
  const m = String(main == null ? "" : main).trim();
  const a = String(alt == null ? "" : alt).trim();
  return a && a !== m ? `${m} (${a})` : m;
}

/**
 * 연락처(사람) 표준 표시명 = **본명 + 호칭 + (활동명)** — 호칭을 `honorific` 컬럼에서 일관되게 붙인다(2026-07-05 통일).
 * 연락처 목록·상세·suggest·관계자 탭·personCombo가 공통 사용. app.js labelOf와 동일 형식.
 * name이 이미 호칭으로 끝나면(레거시: resolveDisplayName이 name에 호칭을 박아둔 데이터) 중복 안 붙임 — 마이그레이션 후엔 name=순수 본명이라 항상 컬럼으로 붙는다.
 * person 행({name, honorific, activity_name|nickname|alt}) 하나를 받는다. 반환은 raw(호출부 esc 필요).
 */
function personName(p) {
  if (!p) return "";
  const n = String(p.name == null ? "" : p.name).trim();
  const h = String(p.honorific == null ? "" : p.honorific).trim();
  const a = String((p.activity_name != null ? p.activity_name : p.alt) || "").trim();
  const base = h && !n.endsWith(h) ? `${n} ${h}` : n;
  return a && a !== n ? `${base} (${a})` : base;
}

/** bytes → "12.3 MB" 사람이 읽는 크기. */
function formatBytes(bytes) {
  const n = Number(bytes || 0);
  if (n <= 0) return "—";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}


// ── 라인 아이콘(lucide 스타일, currentColor stroke) ──
const ICONS = {
  plus: '<path d="M12 5v14M5 12h14"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.3-4.3"/>',
  chevrons: '<path d="m8 10 4-4 4 4M8 14l4 4 4-4"/>',
  eye: '<path d="M3 12s3.2-6 9-6 9 6 9 6-3.2 6-9 6-9-6-9-6z"/><circle cx="12" cy="12" r="2.5"/>',
  theme: '<circle cx="12" cy="12" r="8.5"/><path d="M12 3.5v17a8.5 8.5 0 0 0 0-17z" fill="currentColor"/>',
  logout: '<path d="M10 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h4M15 8l4 4-4 4M19 12H9"/>',
  dashboard: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  projects: '<path d="M6 4h12M5 7.5h14"/><rect x="4" y="11" width="16" height="9" rx="2"/>',
  deliverables: '<path d="m7.5 4.27 9 5.15"/><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/>',
  sessions: '<rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>',
  invoices: '<path d="M6 3.5h12v17l-3-2-3 2-3-2-3 2z"/><path d="M9 8.5h6M9 12.5h6"/>',
  contacts: '<circle cx="12" cy="8.5" r="3.5"/><path d="M5 20c.6-4 3.3-6 7-6s6.4 2 7 6"/>',
  clients: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  workers: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>',
  settings: '<path d="M12 20h9"/><path d="M3 20h3"/><path d="M18 4h3"/><path d="M3 4h9"/><path d="M15 7a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z"/><path d="M9 23a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z"/>',
  revenue: '<path d="M3 3v18h18"/><path d="M18 17V9"/><path d="M13 17V5"/><path d="M8 17v-3"/>',
  equipment: '<path d="M4 5h16"/><path d="M4 12h16"/><path d="M4 19h16"/><circle cx="8" cy="5" r="2"/><circle cx="16" cy="12" r="2"/><circle cx="10" cy="19" r="2"/>',
};

/** 인라인 SVG 아이콘. size=tailwind w/h 클래스(기본 20px). */
function icon(name, cls = "h-5 w-5") {
  const path = ICONS[name];
  if (!path) return "";
  return `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
}

// 메뉴 단일 정의. access: all=전원 / editor=편집자 / staff=치프·스태프(대표 숨김) / billing=전원 / invoice=치프·대표.
// place: main=왼쪽 메뉴 / more=맨 아래 이름 메뉴 / tab=`under` 화면의 탭(왼쪽에는 안 보이고 단축키만 남는다).
// navKey = g 다음에 누르는 글자. app.js가 렌더된 [data-nav-key] 링크에서만 목적지를 찾아 권한 없는 곳으로는 안 간다.
const NAV = [
  { href: "/", label: "오늘", key: "dashboard", navKey: "h", access: "all", place: "main" },
  { href: "/sessions", label: "일정", key: "sessions", navKey: "s", access: "all", place: "main" },
  { href: "/projects", label: "프로젝트", key: "projects", navKey: "p", access: "all", place: "main" },
  { href: "/invoices/inbox", label: "청구", key: "invoices", navKey: "i", access: "billing", place: "main" },
  { href: "/contacts", label: "연락처", key: "contacts", navKey: "c", access: "editor", place: "main" },
  { href: "/clients", label: "업체·그룹", key: "clients", navKey: "o", access: "editor", place: "tab", under: "/contacts" },
  { href: "/workers", label: "외주 정산", key: "workers", navKey: "w", access: "invoice", place: "tab", under: "/invoices/inbox" },
  { href: "/revenue", label: "매출", key: "revenue", navKey: "r", access: "invoice", place: "tab", under: "/invoices/inbox" },
  { href: "/settings", label: "환경설정", key: "settings", navKey: "e", access: "staff", place: "more" },
  { href: "/equipment", label: "장비", key: "equipment", navKey: "q", access: "editor", place: "more" },
  { href: "/deliverables", label: "자료 전달", key: "deliverables", navKey: "d", access: "staff", place: "more" },
];

/**
 * '+ 새로 만들기' 메뉴 — 누르면 **세션 / 작업**을 먼저 고른다(2026-10-13 사용자 요청).
 * 이유: 운영 청구 라인이 세션 122·작업 112로 반반인데 세션이 기본이라 작업은 매번 한 번 더 눌러야 했고,
 * 무심코 믹싱 일감을 세션으로 잡아 작업 없이 청구가 누락되는 일이 있었다(믹싱 세션 52건) — 처음에 한 줄
 * 설명과 함께 고르게 한다. 별도 페이지가 아니라 `<details data-menu>` 팝오버라 클릭 수는 같고 이동이 없다.
 * `shortcut`=사이드바 버튼만 — 단축키 `n`이 이 메뉴를 열고 `s`/`t`로 고른다(app.js, 렌더된 계정에서만 동작).
 * `ret`=저장 후 돌아갈 경로(없으면 /new가 Referer로 채운다).
 */
const NEW_KINDS = [
  { type: "session", key: "s", label: "세션", desc: "스튜디오·장소를 시간 단위로 잡는 일 — 녹음·대관·공연, 참관 믹싱" },
  { type: "task", key: "t", label: "작업", desc: "결과물로 납품하는 일 — 믹싱·마스터링·보컬튠 등(일정 없음)" },
];
function newKindHref(type, ret = "", extra = "") {
  return `/new?type=${type}${extra}${ret ? `&return=${encodeURIComponent(ret)}` : ""}`;
}
function newMenu({ ret = "", full = false, shortcut = false } = {}) {
  const items = NEW_KINDS.map((k) => `
        <a href="${esc(newKindHref(k.type, ret))}" data-new-kind="${k.key}" class="row-link block px-4 py-2.5">
          <span class="flex items-center justify-between gap-2"><span class="text-sm font-medium text-fg">${esc(k.label)}</span>${shortcut ? `<kbd class="text-xs text-muted">${k.key}</kbd>` : ""}</span>
          <span class="mt-0.5 block text-xs leading-snug text-muted">${esc(k.desc)}</span>
        </a>`).join("");
  return `
    <details class="relative ${full ? "block" : "ml-auto inline-block"}" data-menu data-new-menu>
      <summary ${shortcut ? 'data-new-shortcut title="새로 만들기 · n" ' : ""}class="${full ? "side-link cursor-pointer" : "btn-primary cursor-pointer items-center justify-center gap-1.5"} select-none list-none [&::-webkit-details-marker]:hidden">${full ? `${icon("plus", "h-[18px] w-[18px] shrink-0")}<span>새로 만들기</span>` : "+ 새로 만들기"}</summary>
      <div class="absolute ${full ? "left-0 right-0" : "right-0 w-72"} z-30 mt-1 overflow-hidden rounded-lg border border-border bg-bg py-1 text-left shadow-lg">${items}
      </div>
    </details>`;
}

/** 사이드바 '+ 새로 만들기'(개편 1단계) — 편집 권한자만. 단축키 `n`의 목적지(data-new-shortcut). */
function newButton(user) {
  const role = user && user.role;
  if (!(role === "chief" || role === "staff" || role === "owner")) return "";
  return newMenu({ full: true, shortcut: true });
}

function navItemsFor(user) {
  const role = user && user.role;
  const canInvoice = role === "chief" || role === "owner";
  const canBill = role === "chief" || role === "owner" || role === "staff"; // 청구서=전원(매출·정산은 invoice 유지)
  const isChief = role === "chief";
  const canEditNav = role === "chief" || role === "staff" || role === "owner"; // 편집자(대표 포함, 2026-07-07)
  const isStaffNav = role === "chief" || role === "staff"; // 자료 전달·관리는 대표 숨김
  return NAV.filter((i) => {
    if (i.access === "billing") return canBill;
    if (i.access === "invoice") return canInvoice;
    if (i.access === "chief") return isChief;
    if (i.access === "editor") return canEditNav;
    if (i.access === "staff") return isStaffNav;
    return true; // all
  });
}

const sideIcon = (name) => icon(name, "h-[18px] w-[18px] shrink-0");
const navAttrs = (i) => ` data-nav-key="${i.navKey}" title="${esc(i.label)} · g ${i.navKey}"`;

function sidebarLinks(user, current) {
  const items = navItemsFor(user);
  const here = NAV.find((i) => i.href === current);
  const active = (here && here.under) || current;
  const main = items.filter((i) => i.place === "main").map((i) =>
    `<a href="${i.href}"${navAttrs(i)} class="side-link"${i.href === active ? ' aria-current="page"' : ""}>${sideIcon(i.key)}<span>${esc(i.label)}</span></a>`);
  // 탭으로 옮긴 화면은 단축키(g o·g w·g r)의 목적지로만 남긴다.
  const tabs = items.filter((i) => i.place === "tab").map((i) => `<a href="${i.href}" data-nav-key="${i.navKey}" hidden></a>`);
  return main.concat(tabs).join("\n");
}

/** 왼쪽 메뉴의 바로가기 두 묶음 — 다가오는 일정(날짜)·청구할 것(건수). 자료는 요청 컨텍스트에서 온다(server.js). */
function sidebarShortcuts() {
  const { upcoming, billable } = currentShortcuts();
  const group = (label, rows) => (rows.length
    ? `<div class="mt-6"><div class="px-3 pb-1 text-xs text-muted">${label}</div>${rows.map((r) =>
        `<a href="${esc(r.href)}" class="side-link justify-between"><span class="min-w-0 truncate">${esc(r.title)}</span><span class="shrink-0 tabular text-muted">${esc(r.note)}</span></a>`).join("")}</div>`
    : "");
  return group("다가오는 일정", upcoming) + group("청구할 것", billable);
}

/** 맨 아래 이름 메뉴 — 설정·장비·자료 전달·보기 모드·테마·로그아웃. */
function accountMenu(user, current) {
  const name = user.name || user.email || "";
  const role = { chief: "치프", owner: "대표", staff: "스태프" }[user.role] || user.role;
  const more = navItemsFor(user).filter((i) => i.place === "more").map((i) =>
    `<a href="${i.href}"${navAttrs(i)} class="side-link"${i.href === current ? ' aria-current="page"' : ""}>${sideIcon(i.key)}<span>${esc(i.label)}</span></a>`).join("");
  const viewAs = user.role === "chief" || user.real_role === "chief"
    ? `<form method="post" action="/viewas" class="side-link">${sideIcon("eye")}<label for="viewas-select" class="shrink-0">보기 모드</label>
          <select id="viewas-select" name="role" class="ml-auto min-w-0 cursor-pointer bg-transparent text-right text-muted focus:outline-none" data-autosubmit>
            <option value="chief" ${!user.view_as ? "selected" : ""}>치프</option>
            <option value="owner" ${user.view_as === "owner" ? "selected" : ""}>대표</option>
            <option value="staff" ${user.view_as === "staff" ? "selected" : ""}>스태프</option>
          </select></form>`
    : "";
  return `<details class="relative border-t border-border p-2" data-menu data-account-menu>
        <summary class="side-link cursor-pointer select-none list-none [&::-webkit-details-marker]:hidden">
          <span class="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-primary text-[11px] text-primary-fg" aria-hidden="true">${esc([...name][0] || "")}</span>
          <span class="min-w-0 truncate">${esc(name)} <span class="text-muted">· ${esc(role)}${user.view_as ? "로 보는 중" : ""}</span></span>
          <span class="ml-auto text-muted">${icon("chevrons", "h-4 w-4")}</span>
        </summary>
        <div class="absolute bottom-full left-2 right-2 z-30 mb-1 rounded-xl border border-border bg-bg p-1 shadow-lg">
          ${more}
          ${viewAs}
          <button type="button" data-theme-toggle class="side-link w-full">${sideIcon("theme")}<span data-theme-label>테마</span></button>
          <div class="my-1 border-t border-border"></div>
          <a href="/logout" class="side-link">${sideIcon("logout")}<span>로그아웃</span></a>
        </div>
      </details>`;
}

/**
 * 상단 줄의 위치 표시(메뉴 이름 / 화면 제목). pageHeader가 그린 돌아가기 링크(data-page-back, ?return= 반영)가
 * 있으면 본문에서 빼내 그 링크를 앞자리에 쓴다 — 같은 길이 두 곳에 보이지 않게.
 */
const BACK_LINK_RE = /<a href="([^"]*)" data-page-back[^>]*>[\s\S]*?<span>([^<]*)<\/span><\/a>/;
function topCrumb({ title, current, body }) {
  const m = body.match(BACK_LINK_RE);
  const nav = NAV.find((i) => i.href === current);
  const root = nav && nav.under ? NAV.find((i) => i.href === nav.under) : nav;
  // 돌아가기 주소·라벨은 pageHeader가 이미 esc한 HTML이다.
  const parent = m ? { href: m[1], label: m[2] } : root && root.label !== title ? { href: root.href, label: esc(root.label) } : null;
  const html = `${parent ? `<a href="${parent.href}" class="shrink-0 text-muted hover:text-fg" data-crumb-back>${parent.label}</a><span class="text-muted" aria-hidden="true">/</span>` : ""}<span class="min-w-0 truncate">${esc(title)}</span>`;
  return { html, body: m ? body.replace(m[0], "") : body };
}

const WORDMARK = `<span class="font-display text-[17px] font-semibold text-fg">OMG Studios</span>`;

// 파비콘: 인라인 SVG data-URI — 정적 파일·추가 요청이 없고 404가 날 수 없다(CSP img-src 'self' data: 로 허용).
// 검정(--color-primary) 배경 + 흰 "ERP" 모노그램. 라이트·다크 브라우저 크롬 모두에서 읽힌다.
const FAVICON = `<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' fill='%231A1A19'/%3E%3Ctext x='16' y='21' fill='%23fff' font-family='Helvetica,Arial,sans-serif' font-size='12' font-weight='700' letter-spacing='-.5' text-anchor='middle'%3EERP%3C/text%3E%3C/svg%3E" />`;

const FONT_LINKS = `<link rel="preconnect" href="https://cdn.jsdelivr.net" crossorigin />
  <!-- ⚠️ 구글 폰트(Inter + Source Serif 4) 링크 제거(2026-07-30 단일 테마 전환). 렌더를 막는 서드파티 요청인데
       **한 글자도 안 쓰이고 있었다**: 본문 스택은 Pretendard가 맨 앞이라 Inter까지 내려가지 않고, 세리프는
       옛 Claude 팔레트의 제목 전용이었는데 팔레트가 폐지되며 --font-display가 sans가 됐다.
       (같은 이유로 Noto Serif KR은 2026-07-20에 먼저 빠졌다 — 그 CSS의 93%였다.)
       세리프 톤을 되살릴 땐 이 링크와 src.css의 --font-serif를 함께 되돌려야 한다. -->
  <!-- Pretendard: 본문·제목 한글·라틴 담당. CSP style-src(cdn.jsdelivr.net) 허용은 server.js에서 처리. -->
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@1.3.9/dist/web/static/pretendard-dynamic-subset.min.css" />`;

/**
 * 전체 페이지 레이아웃.
 * @param {{title:string, user?:object, current?:string, body:string, full?:boolean}} opts
 */
// 틀 = 회색 왼쪽 메뉴(고정) + 얇은 상단 줄 + 본문. 메뉴·상단 줄의 위치는 모든 화면이 같다.
//   wide=true → 목록·표·캘린더(전체 폭) / 기본 → 폼·상세(읽기 폭, 가운데).
function layout({ title, user, current = "", body, wide = false, recent = null }) {
  const crumb = user ? topCrumb({ title, current, body }) : null;
  // <html>에 data-theme를 **서버가 첫 페인트에** 렌더(FOUC 방지, 2026-07-21 사용자 리포트 '다크 모드 깜빡').
  // 값은 쿠키(app.js·theme-init.js가 기록)에서 요청 컨텍스트로 온다. 쿠키 없으면 테마 미설정(=OS 추종).
  // theme-init.js는 폴백으로 남아(첫 방문·OS 변경) 쿠키를 다시 맞춘다. 팔레트 축은 2026-07-30 폐지.
  const { theme } = currentThemeAttrs();
  const htmlAttrs = `lang="ko"${theme ? ` data-theme="${theme}"` : ""}`;
  return `<!doctype html>
<html ${htmlAttrs}>
<head>
  <meta charset="utf-8" />
  <title>${esc(title)} · OMG Studios</title>
  ${FAVICON}
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="theme-color" content="#ffffff" media="(prefers-color-scheme: light)" />
  <meta name="theme-color" content="#1e1e1c" media="(prefers-color-scheme: dark)" />
  <!-- 테마 조기 적용(FOUC 방지): 저장된 data-theme를 CSS보다 먼저 세팅(동기 로드, CSP-safe 외부 파일). -->
  <script src="/js/theme-init.js?v=${ASSET_VERSION}"></script>
  ${FONT_LINKS}
  <link rel="stylesheet" href="/css/app.css?v=${ASSET_VERSION}" />
</head>
<body class="min-h-screen bg-bg font-sans text-fg antialiased">
  ${
    user
      ? `
  <div class="flex min-h-screen">
    <!-- 왼쪽 메뉴(데스크톱 고정 / 모바일 드로어) -->
    <aside id="sidebar" class="fixed inset-y-0 left-0 z-40 hidden w-[17rem] shrink-0 border-r border-border bg-elevated sm:sticky sm:top-0 sm:block sm:h-screen sm:w-[15.5rem]">
      <div class="flex h-full flex-col">
        <div class="flex items-center justify-between px-5 pb-3 pt-4">
          ${WORDMARK}
          <button id="navDrawerClose" class="-mr-2 rounded-lg p-1.5 text-muted hover:text-fg active:bg-fg/10 sm:hidden" aria-label="닫기">
            <svg class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
          </button>
        </div>
        <div class="relative z-10 px-2">
          ${newButton(user)}
          <div class="side-search">${icon("search", "pointer-events-none absolute left-3 top-2 z-10 h-[18px] w-[18px]")}${searchBox({ action: "/search", suggestUrl: "/search/suggest", placeholder: "검색", label: "전역 검색", noButton: true, inputAttrs: "data-global-search", popWide: true })}</div>
        </div>
        <div class="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
          <nav>${sidebarLinks(user, current)}</nav>
          ${sidebarShortcuts()}
        </div>
        ${accountMenu(user, current)}
      </div>
    </aside>
    <div id="backdrop" class="fixed inset-0 z-[35] hidden bg-black/30 sm:hidden"></div>

    <div class="min-w-0 flex-1">
      <header class="sticky top-0 z-30 flex h-[3.125rem] items-center gap-2 border-b border-border bg-bg px-4 text-sm sm:px-6">
        <button id="navToggle" class="-ml-2 rounded-lg p-2 active:bg-fg/10 sm:hidden" aria-label="메뉴" aria-expanded="false">
          <svg class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"><line x1="4" y1="7" x2="20" y2="7"/><line x1="4" y1="12" x2="20" y2="12"/><line x1="4" y1="17" x2="20" y2="17"/></svg>
        </button>
        ${crumb.html}
        <a href="/search" class="-mr-2 ml-auto rounded-lg p-2 active:bg-fg/10 sm:hidden" aria-label="검색">${icon("search")}</a>
      </header>
      <main class="mx-auto w-full ${wide ? "max-w-wide" : "max-w-form"} px-4 py-6 sm:px-6">
        ${recent ? `<span data-recent-item="${esc(JSON.stringify(recent))}" hidden></span>` : ""}
        ${crumb.body}
      </main>
    </div>
  </div>
  <script src="/js/app.js?v=${ASSET_VERSION}" defer></script>
  `
      : `<main class="mx-auto w-full max-w-md px-4 py-12">${body}</main>`
  }
</body>
</html>`;
}

// 저장/변경 후 플래시 배너(?flash=키). public/js/app.js가 잠시 뒤 숨기고 URL에서 파라미터를 제거.
const FLASH_MESSAGES = {
  saved: "저장되었습니다.",
  created: "생성되었습니다.",
  added: "추가되었습니다.",
  deleted: "삭제되었습니다.",
  paid: "입금이 반영되었습니다.",
  tested: "테스트 알림을 보냈습니다 — 채널을 확인하세요.",
  last_chief: "치프 엔지니어는 최소 1명 있어야 합니다 — 마지막 치프는 스태프·대표로 바꿀 수 없습니다.",
  drive_done: "로컬 파일을 구글 Drive로 이관했습니다.",
  drive_partial: "일부 파일을 Drive로 이관했습니다 — 실패분은 로컬에 남아 있습니다(로그 확인).",
  drive_unlinked: "구글 Drive 연동이 필요합니다 — 구글 계정 연동 후 다시 시도하세요.",
  added_cal_off: "추가됨 · 구글 캘린더 자동 연동 안 됨 (환경설정 › 일반 › 스튜디오 캘린더 확인)",
  saved_cal_off: "저장됨 · 구글 캘린더 자동 연동 안 됨 (환경설정 › 일반 › 스튜디오 캘린더 확인)",
  // API 오류(설정은 정상인데 구글이 거부·응답 실패). 설정 안내를 띄우면 엉뚱한 곳을 보게 되므로 문구를 나눈다.
  added_cal_err: "추가됨 · 구글 캘린더에 반영되지 않았습니다 (다시 저장하거나 환경설정 › 구글 연동에서 재동기화)",
  // 구글에서 따로 바꾼 일정(개편 7단계) — 말없이 덮어쓰지 않는다
  saved_cal_gone: "저장됨 · 구글 캘린더에서 지워진 일정입니다 (일정 › 캘린더 확인에서 처리)",
  saved_cal_kept: "저장됨 · 구글 캘린더에서 바꾼 시간은 그대로 뒀습니다 (일정 › 캘린더 확인에서 처리)",
  saved_cal_err: "저장됨 · 구글 캘린더에 반영되지 않았습니다 (다시 저장하거나 환경설정 › 구글 연동에서 재동기화)",
};
const FLASH_WARN = new Set(["saved_cal_gone", "saved_cal_kept", "last_chief", "drive_partial", "drive_unlinked", "added_cal_off", "saved_cal_off", "added_cal_err", "saved_cal_err"]);
function flashBanner(query) {
  const key = query && query.flash;
  // notice = 자유 문구(동기화 결과 등 동적 메시지). FLASH_MESSAGES 키가 아니므로 별도 처리 — esc로 이스케이프하고 길이 제한(배너 남용·깨짐 방지).
  // notice_warn=1이면 경고 톤. (이전엔 sync 라우트가 flash에 자유 문구를 넣어 FLASH_MESSAGES 조회 실패로 배너가 조용히 안 뜨던 버그를 이 경로로 해결.)
  const notice = query && typeof query.notice === "string" ? query.notice.slice(0, 200) : "";
  const msg = FLASH_MESSAGES[key] || notice;
  if (!msg) return "";
  const warn = FLASH_WARN.has(key) || (notice && query.notice_warn === "1");
  const tone = warn ? "border-warning/40 text-warning" : "border-success/40 text-success";
  // 토스트: fixed로 띄워 레이아웃을 밀지 않음(내용이 밀렸다 돌아오는 현상 방지). app.js가 잠시 후 페이드아웃·클릭 시 닫기. bg-bg로 불투명.
  return `<div data-flash data-flash-warn="${warn ? "1" : ""}" role="status" aria-live="polite"
    class="fixed left-1/2 top-4 z-50 max-w-[90vw] -translate-x-1/2 rounded-lg border ${tone} bg-bg px-4 py-2.5 text-sm font-medium shadow-lg transition-opacity duration-300">${esc(msg)}</div>`;
}

/** 스타일이 적용된 에러 페이지(404/403/500 등). raw 텍스트 대신 일관된 화면. */
function errorPage({ code = 500, title = "오류가 발생했습니다", message = "", user = null } = {}) {
  const body = `
    <div class="mx-auto max-w-md py-16 text-center">
      <div class="font-display text-6xl font-bold text-muted/50">${esc(String(code))}</div>
      <h1 class="mt-4 font-display text-xl font-semibold">${esc(title)}</h1>
      ${message ? `<p class="mt-2 text-sm text-muted">${esc(message)}</p>` : ""}
      <div class="mt-6 flex justify-center gap-2">
        <a href="${user ? "/" : "/login"}" class="btn-primary">${user ? "홈으로" : "로그인"}</a>
      </div>
    </div>`;
  return layout({ title: `${code} · ${title}`, user, body });
}

/** 페이지 헤더(세리프 제목 + 설명 + 우측 액션). 이모지 없이 깔끔하게. */
function pageHeader({ title, desc = "", action = "", back = null }) {
  // back={href,label}: 돌아가는 링크. layout이 상단 줄의 앞자리로 옮긴다(topCrumb).
  const backLink = back
    ? `<a href="${esc(back.href)}" data-page-back class="mb-3 inline-block text-sm text-muted hover:text-fg"><span>${esc(back.label || "목록")}</span></a>`
    : "";
  return `<div class="mb-6 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
    <div>
      ${backLink}
      <h1 class="font-display text-2xl font-semibold text-fg">${esc(title)}</h1>
      ${desc ? `<p class="mt-1 text-sm text-muted">${esc(desc)}</p>` : ""}
    </div>
    ${action ? `<div class="flex flex-wrap items-center gap-2 sm:shrink-0">${action}</div>` : ""}
  </div>`;
}

/**
 * 빈 상태 표시(목록·섹션 공통). 정렬·여백을 한 곳에서 통일.
 * @param {string} inner 이미 빌드된 HTML(동적값은 호출부에서 esc). 보통 "···가 없습니다." + 선택적 링크.
 * @param {{card?:boolean, icon?:string, cta?:{href:string,label?:string}}} opts
 *   card=true면 카드로 감싼 페이지 상단 목록용, 아니면 섹션 내부용(여백 작게).
 *   icon=ICONS 키(연한 라인아이콘을 위에 표시), cta={href,label}=아래 강조 링크(btn-primary). 둘 다 선택.
 */
function emptyState(inner, { card = false, icon: iconName = "", cta = null } = {}) {
  const cls = card ? "card py-12 text-center text-sm text-muted" : "py-8 text-center text-sm text-muted";
  const iconHtml =
    iconName && ICONS[iconName]
      ? `<div class="mb-3 flex justify-center text-muted/40">${icon(iconName, "h-10 w-10")}</div>`
      : "";
  const ctaHtml =
    cta && cta.href
      ? `<div class="mt-4 flex justify-center"><a href="${esc(cta.href)}" class="btn-primary">${esc(cta.label || "")}</a></div>`
      : "";
  return `<div class="${cls}">${iconHtml}${inner}${ctaHtml}</div>`;
}

/** 접기 토글 chevron — `<details class="group">` 안 summary 우측에. 펼치면 180° 회전(group-open). */
function detailsChevron() {
  return `<svg class="h-4 w-4 shrink-0 text-muted transition-transform group-open:rotate-180" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 8l4 4 4-4" /></svg>`;
}

/**
 * 디데이 pill(공용) — 날짜까지 남은 일수를 색 단계로 강조(프로젝트 목록).
 * 오늘=오늘 / 미래=D-N / 과거=N일 지남. 3일 이내=빨강·2주 이내=주황·그 외=흐린 회색(옅은 보더 pill).
 * @param {string} dateYmd "YYYY-MM-DD". 값 없으면 빈 문자열.
 */
function ddayPill(dateYmd) {
  const { daysUntilYmd } = require("./lib/date"); // 지연 require(순환 회피)
  if (!dateYmd) return "";
  const d = daysUntilYmd(dateYmd);
  if (d == null) return "";
  const label = d === 0 ? "오늘" : d > 0 ? `D-${d}` : `${-d}일 지남`;
  const cls = d <= 3 ? "text-danger" : d <= 14 ? "text-warning" : "text-muted";
  return `<span class="inline-flex items-center rounded-md border border-border/70 px-1.5 py-0.5 text-sm font-bold ${cls}">${esc(label)}</span>`;
}

/**
 * 접이식 '설명' 블록 — 긴 안내/항목 설명을 기본 접힘으로(화면을 짧게). 네이티브 `<details>`(무JS·CSP 안전).
 * `content`는 이미 빌드된 HTML 조각(동적 값 포함 가능). 상태·오류·권한 문구가 아니라 '어떻게 동작하는지' 설명에만 쓴다.
 * @param {string} content HTML 조각. @param {{label?:string, cls?:string}} opts label=요약 라벨(기본 '설명').
 */
function explain(content, { label = "설명", cls = "mt-1" } = {}) {
  if (!content) return "";
  return `<details class="group ${cls} text-xs text-muted">
    <summary class="inline-flex w-fit cursor-pointer list-none items-center gap-1 rounded text-primary/70 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40">${esc(label)}<svg class="h-3 w-3 shrink-0 transition-transform group-open:rotate-180" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 8l4 4 4-4" /></svg></summary>
    <div class="mt-1 leading-relaxed">${content}</div>
  </details>`;
}

/**
 * 편집 폼 하단 버튼 줄 — UI 통일: **저장은 오른쪽, 삭제(파괴적 동작)는 왼쪽**, 같은 줄.
 * 삭제는 별도 hidden `<form id=deleteFormId>`에 `form=` 속성으로 연결(폼 중첩 회피). deleteFormId 없으면 저장만(오른쪽).
 * dirty 저장 패턴(data-dirty-save/hint)과 함께 쓴다. cancelHref 있으면 왼쪽에 '취소'(저장하지 않고 목록으로) 링크 —
 * deleteFormId와 함께 주면 삭제 옆에 나란히 표시(2026-07-05 사용자 요청). 취소는 data-no-guard로 dirty 네비게이션
 * 가드(저장/무시 모달)를 우회 — 취소 자체가 이미 '저장 안 함' 선택이라 다시 묻지 않는다.
 */
function dirtyActionRow({ deleteFormId = "", deleteLabel = "삭제", saveLabel = "저장", cancelHref = "", dirty = true } = {}) {
  const deleteBtn = deleteFormId ? `<button type="submit" form="${esc(deleteFormId)}" class="btn-ghost text-danger">${esc(deleteLabel)}</button>` : "";
  const cancelBtn = cancelHref ? `<a href="${esc(cancelHref)}" class="btn-ghost" data-no-guard>취소</a>` : "";
  const left = deleteBtn || cancelBtn ? `<div class="flex items-center gap-2">${deleteBtn}${cancelBtn}</div>` : `<span></span>`;
  const saveBtn = dirty
    ? `<button type="submit" class="btn-primary transition" data-dirty-save>${esc(saveLabel)}</button>`
    : `<button type="submit" class="btn-primary">${esc(saveLabel)}</button>`;
  const hint = dirty ? `<span class="text-xs text-warning" data-dirty-hint hidden>저장되지 않은 변경사항</span>` : "";
  return `<div class="flex items-center justify-between gap-3 pt-1">${left}<div class="flex items-center gap-3">${hint}${saveBtn}</div></div>`;
}



/**
 * 상세 페이지 밑줄 탭 바.
 * @param {{tabs:Array<{key:string,label:string}>, activeKey:string, hrefFn:(key:string)=>string}} opts
 * @returns {string} HTML — `<div class="mb-6 flex gap-1 border-b border-border">...</div>`
 */
function tabBar({ tabs, activeKey, hrefFn }) {
  const items = tabs
    .map(({ key, label }) => {
      const active = key === activeKey;
      const cls = active
        ? "border-b-2 border-primary font-semibold text-fg"
        : "border-b-2 border-transparent text-muted hover:border-border hover:text-fg";
      const ariaCurrent = active ? ' aria-current="page"' : "";
      return `<a href="${esc(hrefFn(key))}" class="shrink-0 whitespace-nowrap px-4 py-2 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${cls}"${ariaCurrent}>${esc(label)}</a>`;
    })
    .join("");
  return `<div class="mb-6 flex gap-1 overflow-x-auto border-b border-border" data-tabbar>${items}</div>`;
}

/**
 * 목록 상한 + '더 보기'(2026-07-09 스케일 점검 — 서버렌더 목록이 수백 건 누적되면 HTML이 MB 단위로 불어나는 것 방지).
 * rows를 ?limit(기본 def)까지 자르고, 남으면 moreHrefFn(늘어난 limit)으로 이동하는 링크 HTML을 함께 반환.
 * 탭 개수 라벨·합계는 원본(total)을 쓰고, 렌더는 shown만. 검색은 전체 대상(자르기 전에 필터할 것).
 */
function capList(rows, query, moreHrefFn, { def = 100, step = 200 } = {}) {
  const limit = Math.max(20, Math.min(parseInt((query || {}).limit, 10) || def, 10000));
  const total = rows.length;
  const shown = rows.slice(0, limit);
  const more = total > shown.length
    ? `<div class="mt-3 text-center"><a class="btn-ghost btn-sm" href="${esc(moreHrefFn(limit + step))}">더 보기 — ${shown.length} / ${total}</a></div>`
    : "";
  return { shown, total, more };
}

/**
 * 검색 박스(+ 타이핑 제안 typeahead). suggestUrl 지정 시 app.js가 타이핑하면 매칭 결과를 드롭다운으로 제안(클릭·엔터로 해당 상세로 이동).
 * hidden = 함께 제출할 hidden input HTML(탭·뷰 등 유지). suggestUrl JSON = [{label, sub?, href}].
 */
function searchBox({ action, q = "", placeholder = "", label = "검색", suggestUrl = "", hidden = "", liveFilter = false, noButton = false, remote = false, inputAttrs = "", popWide = false, popUp = false }) {
  const wrapAttrs = suggestUrl ? ` data-search-suggest data-suggest-url="${esc(suggestUrl)}"` : "";
  const combo = suggestUrl ? ' role="combobox" aria-expanded="false" aria-autocomplete="list"' : "";
  const live = liveFilter ? " data-live-filter" : ""; // 타이핑 시 [data-filter-list] 행을 실시간 필터(검색 누르기 전, app.js)
  // remote=목록이 상한(capList)으로 잘렸을 때(로드된 행만으로는 부족) 타이핑 시 서버 전체 검색 결과로 [data-filter-list]를 채운다(app.js, 2026-07-17).
  const rmt = remote && liveFilter ? " data-live-remote" : "";
  // popWide=좁은 컨테이너(사이드바 ~224px)에서 결과가 잘리지 않게 드롭다운을 입력폭보다 넓게(왼쪽 기준·오른쪽으로 확장). 전역 검색용.
  const popPos = popWide ? "left-0 min-w-[17rem] w-max max-w-sm" : "left-0 right-0";
  // popUp=입력 위로 연다(하단 배치 시 아래로 열면 사이드바 overflow에 잘림). 기본=아래(mt-1).
  const popDir = popUp ? "bottom-full mb-1" : "top-full mt-1";
  const pop = suggestUrl
    ? `<div class="absolute ${popPos} ${popDir} z-30 hidden max-h-80 overflow-auto rounded-lg border border-border bg-surface py-1 shadow-lg" data-suggest-pop role="listbox"></div>`
    : "";
  // noButton=검색 버튼 숨김(실시간 필터가 주 경험 — 2026-07-16). 폼은 단일 텍스트 입력이라 Enter로 서버 전체 검색(캡 초과분)은 유지.
  const btn = noButton ? "" : `<button class="btn-primary shrink-0" type="submit">검색</button>`;
  return `
    <form method="get" action="${esc(action)}" class="mb-4 flex gap-2">
      ${hidden}
      <div class="relative min-w-0 flex-1"${wrapAttrs}>
        <input class="input w-full" type="search" name="q" value="${esc(q)}" placeholder="${esc(placeholder)}" aria-label="${esc(label)}" autocomplete="off"${combo}${live}${rmt}${inputAttrs ? " " + inputAttrs : ""} />
        ${pop}
      </div>
      ${btn}
    </form>`;
}

/**
 * 목록 페이지 필터 알약칩 그룹.
 * @param {{chips:Array<{key:string,label:string}>, activeKey:string, hrefFn:(key:string)=>string}} opts
 * @returns {string} HTML — `<div class="mb-4 flex flex-wrap gap-2">...</div>`
 */
function filterChips({ chips, activeKey, hrefFn }) {
  const items = chips
    .map(({ key, label }) => {
      const active = key === activeKey;
      const cls = active
        ? "bg-fg/10 font-medium text-fg"
        : "text-muted hover:bg-fg/5 hover:text-fg";
      const ariaCurrent = active ? ' aria-current="true"' : "";
      return `<a href="${esc(hrefFn(key))}" class="whitespace-nowrap rounded-lg px-3 py-1.5 text-sm transition-colors ${cls} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"${ariaCurrent}>${esc(label)}</a>`;
    })
    .join("");
  return `<div class="mb-4 flex flex-wrap gap-1">${items}</div>`;
}

/**
 * 목록 그룹 컨테이너: 단일 `.card` 안에 구분선(divide-y)으로 나뉜 행 묶음.
 * `listRow`로 만든 행들을 받아 프로젝트·청구 등 목록을 통일된 카드형 리스트로 렌더한다.
 * @param {{rows:(string[]|string)}} opts rows=이미 빌드된 행 HTML 배열 또는 문자열(보통 listRow 결과).
 * @returns {string} HTML — `.card`(패딩 제거·모서리 클립) + `divide-y divide-border` 컨테이너.
 */
function listGroup({ rows, filterList = false }) {
  const inner = Array.isArray(rows) ? rows.join("") : rows || "";
  const attr = filterList ? " data-filter-list" : ""; // 직접 자식 행을 실시간 필터(app.js [data-live-filter] 검색 입력과 연동)
  const empty = filterList ? `<div data-filter-empty hidden class="px-4 py-6 text-center text-sm text-muted">검색 결과가 없습니다.</div>` : "";
  return `<div class="card overflow-hidden p-0"><div class="divide-y divide-border"${attr}>${inner}</div>${empty}</div>`;
}

/**
 * 목록 행: 좌(주요 내용)·우(메타/금액) 2단 + 호버 강조. href가 있으면 링크 행, 없으면 정적 행.
 * `listGroup`과 함께 쓴다. 동적 텍스트는 호출부에서 esc 처리한 HTML을 left/right로 넘길 것.
 * @param {{href?:string, left:string, right?:string, newTab?:boolean}} opts left/right=이미 빌드된 HTML 조각.
 *   newTab=true면 `target="_blank" rel="noopener"`(연락처 관례 — 마스터-디테일 패널 밖으로 나가는 링크는 새 탭.
 *   기본값 false=기존 호출부 무변경). 라벨에 ↗ 표기는 호출부 책임(left에 미리 포함).
 * @returns {string} HTML — `px-4 py-3` 행(링크면 `<a>`, 아니면 `<div>`).
 */
function listRow({ href, left, right = "", newTab = false }) {
  const inner = `<div class="flex items-center justify-between gap-4 px-4 py-3">
      <div class="min-w-0">${left}</div>
      ${right ? `<div class="shrink-0 text-right">${right}</div>` : ""}
    </div>`;
  if (href) {
    const outAttr = newTab ? ' target="_blank" rel="noopener"' : "";
    return `<a href="${esc(href)}"${outAttr} class="row-link block focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40">${inner}</a>`;
  }
  return `<div class="row-link">${inner}</div>`;
}

/**
 * 목록 행(제목만 링크): 행 전체가 아니라 **제목(이름)만** 상세 링크 → 우측 정보(이메일·전화·사업자 등)를
 * 드래그·복사해도 상세로 들어가지 않는다. title/badges/right는 이미 빌드된 HTML(호출부에서 esc).
 * @param {{href:string, title:string, badges?:string, right?:string}} opts
 */
function listRowLinked({ href, title, badges = "", right = "" }) {
  return `<div class="flex items-start justify-between gap-4 px-4 py-3">
      <div class="min-w-0">
        <a href="${esc(href)}" class="inline-block max-w-full truncate align-bottom font-semibold hover:text-primary hover:underline focus-visible:outline-none focus-visible:rounded focus-visible:ring-2 focus-visible:ring-primary/40">${title}</a>
        ${badges ? `<div class="mt-1 flex flex-wrap gap-1">${badges}</div>` : ""}
      </div>
      ${right ? `<div class="shrink-0 text-right">${right}</div>` : ""}
    </div>`;
}

/**
 * 범용 정보 표(2026-07-16 사용자 요청 '연락처·클라이언트도 넓어진 화면에 정보 많이') — 청구·프로젝트 표와 통일감.
 * @param {Array<{label,w?,hide?,right?,primary?,mobileHide?,mCard?,wrap?}>} cols  열 정의(w=콜 폭 **Tailwind 클래스명**[예 "w-[16rem]"] — 인라인 style은 CSP에 막히니 클래스로·미지정=유동, hide='sm'|'md'|'lg'|'xl' 그 미만 숨김[col도 함께 숨겨 폭 예약 제거], mobileHide=<640 카드에서 셀 숨김, mCard='tl'|'tr'|'bl'|'br'=<640 카드를 2열 그리드로 배치[좌상/우상/좌하/우하·라벨 없이 값만], wrap=…로 안 자르고 줄바꿈 허용[배지 여러 개 열], primary=모바일 카드 헤더 셀).
 * @param {Array<{cells:string[]}>} rows  각 행 = 열 순서대로의 셀 HTML.
 * @param {{filterList?:boolean}} [opt]  filterList=실시간 검색 필터(tbody에 data-filter-list, app.js [data-live-filter]와 연동).
 */
function dataTable(cols, rows, { filterList = false } = {}) {
  const hideCls = { sm: "hidden sm:table-cell", md: "hidden md:table-cell", lg: "hidden lg:table-cell", xl: "hidden xl:table-cell" };
  // col 전용 hide(셀=table-cell, 콜럼=table-column) — 숨긴 col은 display:none이라야 그 폭을 예약하지 않는다.
  // (col이 폭만 남기고 셀만 숨으면 남은 열이 밀리고 유동 열이 남은 폭을 못 받아 오른쪽에 빈 공간이 생김.)
  const colHideCls = { sm: "hidden sm:table-column", md: "hidden md:table-column", lg: "hidden lg:table-column", xl: "hidden xl:table-column" };
  // mobileHide=<640 카드에서 그 셀 숨김(요약만). mCard='tl'|'tr'|'bl'|'br'=<640 카드를 2열 그리드로 배치(좌상/우상/좌하/우하 — 슬롯 지정 시 라벨 없이 값만, dt-mcard).
  const cellCls = (c, extra) => [c.hide ? hideCls[c.hide] : "", c.right ? "dt-right" : "", c.mobileHide ? "dt-m-hide" : "", c.mCard ? `dt-m-${c.mCard}` : "", c.wrap ? "dt-wrap" : "", c.nowrap ? "dt-nowrap" : "", extra].filter(Boolean).join(" ");
  const mCard = cols.some((c) => c.mCard); // 하나라도 슬롯을 지정하면 카드=2열 그리드 모드
  // 열 폭은 **CSS 클래스**로(인라인 style은 CSP style-src에 막혀 무시됨 → 6열 균등 분배 버그). c.w=Tailwind 폭 클래스명(예 "w-[16rem]"), 콜러가 리터럴로 넘겨 Tailwind가 스캔·생성. 미지정=유동(남은 폭 흡수). hide면 col도 함께 숨겨(display:none) 폭 예약 제거.
  const cg = `<colgroup>${cols.map((c) => { const cc = [c.w || "", c.hide ? colHideCls[c.hide] : ""].filter(Boolean).join(" "); return `<col${cc ? ` class="${cc}"` : ""} />`; }).join("")}</colgroup>`;
  const thead = `<thead><tr>${cols.map((c) => { const k = cellCls(c); return `<th${k ? ` class="${k}"` : ""}>${esc(c.label)}</th>`; }).join("")}</tr></thead>`;
  const body = rows.map((r) => `<tr>${r.cells.map((cell, i) => {
    const c = cols[i] || {};
    const k = cellCls(c, c.primary ? "dt-primary" : "");
    return `<td${k ? ` class="${k}"` : ""} data-label="${esc(c.label || "")}">${cell}</td>`;
  }).join("")}</tr>`).join("");
  const empty = filterList ? `<div data-filter-empty hidden class="px-4 py-6 text-center text-sm text-muted">검색 결과가 없습니다.</div>` : "";
  // 흰 바탕(surface 판)은 **전 폭 공통**(2026-07-16 사용자 요청 — 이전 `sm:` 한정자는 <640에서 흰 바탕이 사라져 크림 배경에 구분선만 남아 불일치).
  return `<div class="overflow-hidden rounded-lg border border-border/50 bg-surface"><table class="dt${mCard ? " dt-mcard" : ""}">${cg}${thead}<tbody${filterList ? " data-filter-list" : ""}>${body}</tbody></table>${empty}</div>`;
}

/**
 * 사람(연락처) 검색 콤보 — 통일 UX(검색 + 선택 시 닫힘 + 새로 등록 모달 + 선택 정보 표시).
 * 프로젝트 고객측 담당자·세션 디렉터(동적 다중 행)·클라이언트 담당자 공용. CSP-safe(app.js [data-person-combo]).
 * @param {object} o
 * @param {string} [o.idField=contact_id] hidden id 입력 name(director_contact_id 등)
 * @param {string} [o.nameField=contact_name] 텍스트 입력 name(director_name 등)
 * @param {number|null} [o.selectedId] 현재 선택 party id
 * @param {Array} [o.options] [{id,name,phone,email,current_client|company}]
 * @param {boolean} [o.compact] 인라인(디렉터 다중 행)용 — 작게
 * @param {string} [o.placeholder]
 */
/** 칩(선택된 사람 한 덩어리) 마크업 — 라벨 + ✕ + 제출용 hidden(id·순수 본명 쌍). app.js chipHtml과 형식 동일. */
function personChip(p, idField, nameField) {
  const label = personName(p);
  return `<span class="inline-flex max-w-full items-center gap-1 rounded-full border border-border bg-elevated py-0.5 pl-2.5 pr-1 text-sm" data-pc-chip>
    <span class="truncate">${esc(label)}</span>
    <input type="hidden" name="${esc(idField)}" value="${p.id ? esc(String(p.id)) : ""}" data-pc-chip-id />
    <input type="hidden" name="${esc(nameField)}" value="${esc(p.name || "")}" data-pc-chip-name />
    <button type="button" class="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-muted hover:bg-border hover:text-fg" data-pc-chip-remove aria-label="${esc(label)} 제거">✕</button>
  </span>`;
}

function personCombo({ idField = "contact_id", nameField = "contact_name", selectedId = null, options = [], compact = false, placeholder = "담당자 — 검색 또는 새로 등록", optionsRef = "", companyOptions = null, companyOptionsRef = "", entityLabel = "담당자", initialName = "", simpleModal = false, multi = false, selected = [] } = {}) {
  // companyOptions 미전달 시 업체 목록을 스스로 조회 — '새 담당자 등록' 모달 회사칸이 조용히 평문이 되던 반복 실수 차단
  // (세션 디렉터·업체 대표자에서 각각 재발한 이력, 2026-07-04 기본값화. 명시 전달 시 그대로 사용.)
  if (companyOptions == null) companyOptions = require("./data").partyOptions({ role: "company" });
  // multi(여러 명 — 담당자 연락처·세션 디렉터): **Gmail식 칩**(2026-07-10 사용자 요청, 이전 콤마 텍스트 방식에서 전환).
  // 선택된 사람은 한 덩어리 배지(칩)로 보이고 ✕(또는 빈 입력에서 백스페이스)로 통째 삭제 — 텍스트 단위 편집 아님.
  // 제출 = 칩마다 hidden `idField`(당사자 id·신규는 빈값) + `nameField`(순수 본명) 쌍 → 서버가 인덱스 페어링으로 해석
  // (resolveDirectorIds·linkClientContact). 라벨 텍스트를 제출하던 옛 방식과 달리 **id로 정확히 연결**되어
  // '엄유미 실장님' 같은 표시 라벨이 새 사람으로 등록될 여지가 없다.
  const sel = !multi && selectedId ? options.find((o) => Number(o.id) === Number(selectedId)) : null;
  // initialName: 선택 id 없이 이름 텍스트만 있는 레거시 값(예: 업체 대표자 owner_name) 표시·보존용 — sel 없을 때 초기값.
  // 표시 라벨 = 본명 + 호칭 + (활동명) — 담당자가 아티스트면 식별 + 선택 후 필드에 호칭도 표기(2026-07-05 사용자 요청, 청구서 제외).
  // 제출용 숨김 이름(pureName)은 순수 본명 유지 — 라벨이 그대로 저장돼 새 연락처 '박수한 대표님 (워터멜론)'이 생기는 것 방지(app.js labelOf와 형식 일치·쌍).
  const pureName = multi ? (initialName || "") : (sel ? sel.name : initialName || "");
  // 표시 = personName(본명 호칭 (활동명))로 통일(연락처 목록·상세와 동일 헬퍼·형식). app.js labelOf와도 형식 일치.
  const shown = sel ? personName(sel) : (initialName || "");
  // 선택된 담당자 정보줄(전화·이메일·소속 회사)을 서버에서도 렌더 — 편집 진입 시 JS 전 깜빡임 제거 + '필드 밑 회사 주석'(app.js setInfo와 동일 구조·내용).
  const selOrg = sel ? String(sel.group_name || sel.group || sel.current_client || sel.company || "").trim() : "";
  const selTitle = sel ? String(sel.current_title || sel.job_title || "").trim() : "";
  const selAff = `${selOrg}${selTitle ? " " + selTitle : ""}`.trim();
  const selInfo = sel
    ? [
        sel.phone ? `<button type="button" data-copy="${esc(sel.phone)}" title="클릭하면 복사됩니다" class="copyable font-medium text-info">☎ ${esc(sel.phone)}</button>` : "",
        sel.email ? `<button type="button" data-copy="${esc(sel.email)}" title="클릭하면 복사됩니다" class="copyable text-info">✉ ${esc(sel.email)}</button>` : "",
        selAff ? `<span>소속: ${esc(selAff)}</span>` : "",
      ].filter(Boolean).join(" · ")
    : "";
  // 모달 '회사' 입력 = 커스텀 검색 콤보(기존 업체 검색 + '＋ …(으)로 새 업체 등록'). 프로젝트 폼 companyCombo와 동일 UX.
  // 옵션 JSON을 임베드하고 app.js initOne이 드롭다운을 구성한다(선택=회사명, '새 업체 등록'=입력한 이름 유지 → 저장 시 서버가 소속 회사 생성/연결).
  // companyOptionsRef 지정 시 인라인 임베드 대신 페이지 공유 스크립트(id=ref)를 참조 — 한 페이지에 콤보가 많을 때(세션 목록) 회사 옵션 중복 제거(2026-07-10 스케일 점검).
  const companyJson = companyOptionsRef ? "" : JSON.stringify((companyOptions || []).map((c) => ({ name: c.name || c }))).replace(/</g, "\\u003c");
  // optionsRef 지정 시 옵션 JSON을 인라인 임베드하지 않고 페이지의 공유 스크립트(id=optionsRef)를 참조 →
  // 같은 옵션(연락처 목록)을 쓰는 콤보가 여러 개인 폼(세션 디렉터 다중 행 등)에서 중복 임베드 제거(페이지 축소).
  const inlineJson = optionsRef ? "" : `<script type="application/json" data-pc-options>${JSON.stringify(options.map((o) => ({ id: o.id, name: o.name, alt: o.activity_name || o.alt || "", honorific: o.honorific || "", phone: o.phone || "", email: o.email || "", company: o.current_client || o.company || "", job_title: o.current_title || o.job_title || "", group: o.group_name || o.group || "" }))).replace(/</g, "\\u003c")}</script>`;
  const inputCls = compact ? "input py-1.5 pr-9 text-sm" : "input pr-9";
  const rootCls = compact ? " class=\"min-w-0 flex-1\"" : "";
  // multi = 칩 컨테이너가 입력칸 모양(.input)을 하고, 그 안에 칩들 + 테두리 없는 인라인 검색 입력이 흐른다.
  const chips = multi ? (selected || []).map((p) => personChip(p, idField, nameField)).join("") : "";
  const field = multi
    ? `<div class="input flex flex-wrap items-center gap-1.5 ${compact ? "min-h-[2.125rem] py-1 text-sm" : "min-h-[2.375rem] py-1"}" data-pc-chips>
        ${chips}
        <input class="min-w-[3rem] flex-1 border-0 bg-transparent p-0 text-inherit outline-none focus:ring-0" type="text" size="1" data-pc-input autocomplete="off"
          role="combobox" aria-expanded="false" aria-autocomplete="list" placeholder="${esc(placeholder)}" />
      </div>`
    : `<input class="${inputCls}" type="text" value="${esc(shown)}" data-pc-input autocomplete="off"
          role="combobox" aria-expanded="false" aria-autocomplete="list" placeholder="${esc(placeholder)}" />
        <svg class="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 8l4 4 4-4" /></svg>`;
  return `
    <div data-person-combo${rootCls}${optionsRef ? ` data-pc-options-ref="${esc(optionsRef)}"` : ""}${multi ? ` data-pc-multi="1" data-pc-id-field="${esc(idField)}" data-pc-name-field="${esc(nameField)}"` : ""} data-pc-entity="${esc(entityLabel)}">
      ${multi ? "" : `<input type="hidden" name="${idField}" value="${sel ? sel.id : (selectedId || "")}" data-pc-id />
      <input type="hidden" name="${nameField}" value="${esc(pureName)}" data-pc-name-hidden />`}
      <div class="relative">
        <!-- 보이는 검색칸은 name 없음(Chrome 자동완성 팝업이 앱 드롭다운을 덮는 것 방지) — 값은 숨김 필드(단일) / 칩 hidden(multi)로 제출 -->
        ${field}
        <!-- Gmail식 제안 드롭다운: 내용 폭에 맞춘 좁은 팝업 + 2줄(이름·호칭 / 이메일·소속) 컴팩트 행 -->
        <div class="absolute left-0 z-30 mt-1 hidden max-h-64 w-max min-w-[14rem] max-w-full overflow-auto rounded-lg border border-border bg-surface py-1 shadow-lg" data-pc-pop role="listbox"></div>
      </div>
      <div class="mt-1.5 ${selInfo ? "" : "hidden"} ${compact ? "text-xs" : "text-sm"} text-muted" data-pc-info>${selInfo}</div>
      ${inlineJson}
      <div data-pc-modal${companyOptionsRef ? ` data-pc-company-ref="${esc(companyOptionsRef)}"` : ""} class="fixed inset-0 z-50 hidden items-center justify-center bg-black/40 p-4">
        <div class="w-full max-w-sm space-y-3 rounded-xl border border-border bg-bg p-4 shadow-xl" role="dialog" aria-modal="true">
          <div class="font-display text-lg font-semibold">새 ${esc(entityLabel)} 등록</div>
          ${simpleModal ? `<p class="text-xs text-muted">이 업체의 ${esc(entityLabel)}로 등록됩니다 — 회사·직책은 자동 지정.</p>` : ""}
          <div><label class="label mb-0">이름<input class="input mt-1 block" data-pc-name placeholder="${esc(entityLabel)} 이름" /></label></div>
          ${simpleModal ? "" : `<div><label class="label mb-0">직책<input class="input mt-1 block" data-pc-job autocomplete="off" /></label></div>
          <div><label class="label mb-0">활동명 <span class="text-xs font-normal text-muted">(입력 시 아티스트로도 등록)</span><input class="input mt-1 block" data-pc-activity autocomplete="off" placeholder="아티스트 활동명(선택)" /></label></div>
          <div><label class="label">회사</label>
            <div class="relative">
              <input class="input pr-9" data-pc-company autocomplete="off" role="combobox" aria-expanded="false" aria-autocomplete="list" placeholder="회사 검색 또는 새로 등록" />
              <svg class="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 8l4 4 4-4" /></svg>
              <div class="absolute left-0 right-0 z-20 mt-1 hidden max-h-48 overflow-auto rounded-lg border border-border bg-surface py-1 shadow-lg" data-pc-company-pop role="listbox"></div>
            </div>
            ${companyOptionsRef ? "" : `<script type="application/json" data-pc-company-options>${companyJson}</script>`}
          </div>`}
          <div><label class="label mb-0">전화<input class="input mt-1 block" data-pc-phone autocomplete="off" /></label></div>
          <div><label class="label mb-0">이메일<input class="input mt-1 block" type="email" data-pc-email autocomplete="off" /></label></div>
          <div class="flex items-center gap-2 pt-1">
            <button type="button" class="btn-primary" data-pc-save>등록</button>
            <button type="button" class="btn-ghost" data-pc-cancel>취소</button>
            <span class="ml-1 hidden text-xs text-danger" data-pc-err></span>
          </div>
        </div>
      </div>
    </div>`;
}

/** personCombo 공유 옵션 스크립트 — 같은 옵션을 여러 콤보가 optionsRef로 참조(중복 임베드 제거). 페이지당 1회 렌더. */
function personComboOptionsScript(id, options) {
  const jopts = (options || []).map((o) => ({ id: o.id, name: o.name, alt: o.activity_name || o.alt || "", honorific: o.honorific || "", phone: o.phone || "", email: o.email || "", company: o.current_client || o.company || "", job_title: o.current_title || o.job_title || "", group: o.group_name || o.group || "" }));
  return `<script type="application/json" id="${esc(id)}">${JSON.stringify(jopts).replace(/</g, "\\u003c")}</script>`;
}

/** personCombo 모달 '회사' 콤보 공유 옵션 스크립트 — companyOptionsRef로 참조(페이지당 1회, 세션 목록처럼 콤보가 많을 때). */
function personComboCompanyScript(id, companyOptions) {
  const jopts = (companyOptions || []).map((c) => ({ name: c.name || c }));
  return `<script type="application/json" id="${esc(id)}" data-pc-company-options>${JSON.stringify(jopts).replace(/</g, "\\u003c")}</script>`;
}

/**
 * 청구처(payer) 검색 콤보 — 클라이언트(업체/아티스트) + 담당자(연락처)를 함께 검색, 선택 시 닫힘.
 * 다른 콤보와 동일 UX(커스텀 팝업). 단 '새로 등록'은 없음(청구처는 기존에서 고름). 선택 시 client_id 또는
 * payer_contact_id 하나만 세팅(다른 쪽 클리어). 비워 두면 서버 자동 매칭. CSP-safe(app.js [data-picker-combo]).
 * @param {object} o
 * @param {number|null} [o.selectedId] 현재 청구처 party id(클라이언트)
 * @param {Array} [o.clientOptions] [{id,name,kind}]
 * @param {Array} [o.contactOptions] [{id,name,current_client,phone}]
 * @param {string} [o.hint] explain 안내문(생략 시 기본)
 */
function payerCombo({ selectedId = null, clientOptions = [], contactOptions = [], hint = "", taxInfoIds = [], cashReceiptIds = [] } = {}) {
  const sel = selectedId ? clientOptions.find((c) => Number(c.id) === Number(selectedId)) : null;
  // 청구처 유형(co=회사 여부)·발행 정보 누락 경고(warn) — 회사=세금계산서 정보(사업자등록번호), 개인=현금영수증 **또는** 사업자등록번호. app.js가 라벨·경고·차단 처리.
  // 🔒 판정은 서버 `payerDocMissing`과 같아야 한다 — app.js가 warn이 있으면 제출을 막으므로, 여기서만 좁게 보면
  //    서버는 허용하는 개인 사업자 청구처가 폼에서 영영 막힌다(2026-07-31 실제 발생).
  const taxSet = new Set((taxInfoIds || []).map(Number));
  const cashSet = new Set((cashReceiptIds || []).map(Number));
  const CO_WARN = "세금계산서 정보(사업자등록번호)가 없습니다.";
  const PS_WARN = "세무 증빙 정보(현금영수증 번호 또는 사업자등록번호)가 없습니다.";
  // 개인 발행 문서 = 사업자등록번호가 있으면 계산서, 아니면 현금영수증(views.invoices.taxDocOf와 같은 규칙).
  const personDoc = (id) => (taxSet.has(Number(id)) ? 1 : 0);
  const personWarn = (id) => (cashSet.has(Number(id)) || taxSet.has(Number(id)) ? "" : PS_WARN);
  // 아티스트(개인)는 clientOptions(is_artist)에도, contactOptions(kind=person)에도 들어가 같은 party가 콤보에 두 번 뜬다 →
  // 이미 클라이언트로 노출된 사람은 담당자 중복 제외(중복 제거). 둘 다 같은 party.id라 청구처 결과는 동일.
  const clientIds = new Set(clientOptions.map((c) => Number(c.id)));
  const kindLabel = (k) => (k === "company" ? "업체" : k === "group" ? "그룹" : "아티스트"); // 내부 kind(person 등) 대신 우리 용어. person client=아티스트
  const items = [
    ...clientOptions.map((c) => {
      const co = c.kind === "company" ? 1 : 0;
      const warn = co ? (taxSet.has(Number(c.id)) ? "" : CO_WARN) : personWarn(c.id);
      const aff = [c.group_name, c.current_client].filter(Boolean).join(" · "); // 소속 그룹·회사로 식별
      const sub = kindLabel(c.kind) + (aff ? " · " + aff : "");
      // 아티스트(개인)는 **본명 (활동명)** 표기 — 현금영수증 명의(본명)와 직결돼 활동명만 보면 오해(2026-07-05 사용자 요청).
      const label = c.kind === "person" ? personLabel(c.real_name || c.name, c.activity_name) : c.name;
      return { label, sub, cid: c.id, pid: 0, co, biz: co ? 0 : personDoc(c.id), warn, email: c.email || null };
    }),
    ...contactOptions.filter((o) => !clientIds.has(Number(o.id))).map((o) => {
      const aff = [o.group_name, o.current_client].filter(Boolean).join(" · "); // 소속 그룹·회사로 식별
      return { label: personLabel(o.name, o.activity_name), sub: "담당자" + (aff ? " · " + aff : o.phone ? " · " + o.phone : ""), cid: 0, pid: o.id, co: 0, biz: personDoc(o.id), warn: personWarn(o.id), email: o.email || null }; // 담당자도 아티스트면 본명 (활동명)
    }),
  ];
  const json = JSON.stringify(items).replace(/</g, "\\u003c");
  // 미리 선택된 입력칸 값도 드롭다운 항목과 동일 형식(우리 용어 + 소속)으로 — raw kind('person') 노출 방지.
  // 업체·아티스트가 아닌 사람(담당자)이 청구처인 경우도 미리 선택한다(개편 6단계 — 초안의 청구처·오류로 되돌아온 화면).
  const selItem = selectedId ? items.find((it) => Number(it.cid || it.pid) === Number(selectedId)) : null;
  const selLabel = selItem ? (selItem.sub ? `${selItem.label} · ${selItem.sub}` : selItem.label) : "";
  return `
    <div data-picker-combo>
      <input type="hidden" name="client_id" value="${sel ? sel.id : ""}" data-pk-cid />
      <input type="hidden" name="payer_contact_id" value="${selItem && !sel ? selItem.pid : ""}" data-pk-pid />
      <div class="relative">
        <input class="input pr-9" type="text" data-pk-input autocomplete="off" role="combobox" aria-expanded="false" aria-autocomplete="list"
          placeholder="청구처 검색…" value="${esc(selLabel)}" aria-label="청구처 검색" />
        <svg class="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 8l4 4 4-4" /></svg>
        <div class="absolute left-0 right-0 z-30 mt-1 hidden max-h-64 overflow-auto rounded-lg border border-border bg-surface py-1 shadow-lg" data-pk-pop role="listbox"></div>
      </div>
      <script type="application/json" data-pk-options>${json}</script>
      ${explain(hint || `청구처 이름 일부만 입력해도 좁혀집니다. 담당자를 고르면 개인 청구처로 등록됩니다. 비워 두면 자동 연결.`)}
    </div>`;
}

/**
 * 클릭 복사 값 — 전화·이메일·주소·사업자번호 등 식별 정보. 클릭 시 클립보드 복사 + '복사되었습니다' 토스트(app.js [data-copy]).
 * 내부 도구라 tel:/mailto: 링크 대신 복사가 더 유용. 작은 복사 아이콘으로 복사 가능 표시. CSP-safe.
 * @param {string} value 복사될 값(표시값과 동일, display 지정 시 표시만 다름)
 * @param {{cls?:string, display?:string}} [opts]
 */
/**
 * 첨부 파일 전용 뷰어 문서(팝업용, 2026-07-08) — raw 파일을 직접 열면 브라우저가 원본 크기로 좌상단에 붙여
 * 팝업(화면 50%)에 여백이 크게 남는다 → 창에 꽉 채우는 단독 HTML로 감싼다.
 * CSP가 인라인 스타일을 막으므로 app.css 유틸 클래스 사용.
 *
 * **PDF는 `<iframe>`으로 감싼다**(2026-07-20 사용자 요청 '작게 나와서 별로'): `#view=FitH`로 **폭에 맞춰** 시작해
 * 45%로 쪼그라들지 않게 한다(크롬 열기 파라미터 — 미지원 환경에선 무시될 뿐 해롭지 않다).
 * ⚠️`<embed>`/`<object>`는 CSP `object-src 'none'`에 막힌다 — iframe은 `default-src 'self'`로 허용된다.
 * ⚠️**썸네일 사이드탭은 이걸로 안 없어진다**(2026-07-20 사용자 확인): iframe 안이면 간이 뷰어로 그려질 거라 봤는데
 * 실제로는 사이드탭이 그대로였다 — 크롬 뷰어가 사이드탭 열림 상태를 **브라우저별로 기억**하기 때문(우리가 못 끄는 영역).
 * `#navpanes=0`도 크롬은 무시한다. 사용자 결정으로 이 상태를 그대로 둔다.
 * @param {boolean} [pdf] PDF 여부(호출부가 mime로 판정)
 */
function fileViewerPage({ title, rawUrl, pdf = false }) {
  const body = pdf
    ? `<iframe src="${esc(rawUrl)}#view=FitH" title="${esc(title)}" class="h-screen w-screen border-0"></iframe>`
    : `<img src="${esc(rawUrl)}" alt="${esc(title)}" data-viewer-img class="h-screen w-screen object-contain" /><script src="/js/viewer.js?v=${ASSET_VERSION}" defer></script>`;
  return `<!doctype html>
<html lang="ko"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${esc(title)}</title>${FAVICON}<link rel="stylesheet" href="/css/app.css?v=${ASSET_VERSION}" /></head>
<body class="bg-black">${body}</body></html>`;
}

/**
 * 날짜 콤보(2026-07-14 — 브라우저 기본 `<input type="date">` 대체. 앱 전 날짜 칸 공용).
 * 보이는 칸 = 자유 타이핑("317"·"3/17"·"2026-03-17"·"3월 17일"·"오늘"/"내일"), 표시 = "2026. 3. 17. (화)".
 * 값 = hidden(YYYY-MM-DD, name·마커 보유) → 서버 계약·기존 change 리스너(자동제출 등)가 그대로 동작.
 * 팝오버(월 그리드·‹ ›·화살표키)는 app.js `[data-date-combo]`가 생성. 보이는 입력엔 name 없음(함정 #19).
 * @param {string} name 제출 필드명
 * @param {string} value YYYY-MM-DD(빈 값 허용)
 * @param {{label?:string, required?:boolean, marker?:string, cls?:string, inputCls?:string, placeholder?:string}} opts marker=hidden에 붙일 data-* 속성. placeholder=빈 칸 안내(필터처럼 비어 있는 게 정상인 칸은 예시 날짜가 값처럼 보이니 바꾼다)
 */
function dateCombo(name, value, { label = "날짜", required = false, marker = "", cls = "", inputCls = "input w-[9.5rem] py-1.5 text-sm", placeholder = "2026. 3. 17." } = {}) {
  const { formatYmdCombo } = require("./lib/date"); // 지연 require(순환 회피)
  return `<div class="relative ${cls}" data-date-combo>
      <input type="hidden" name="${esc(name)}" value="${esc(value || "")}" data-date-hidden ${marker} ${required ? "required" : ""} />
      <input class="${inputCls}" type="text" value="${esc(formatYmdCombo(value))}" placeholder="${esc(placeholder)}" autocomplete="off" data-date-input aria-label="${esc(label)}" role="combobox" aria-expanded="false" />
      <div class="absolute left-0 z-30 mt-1 hidden w-64 rounded-lg border border-border bg-surface p-2 shadow-lg" data-date-pop role="dialog"></div>
    </div>`;
}

function copyable(value, { cls = "", display = "" } = {}) {
  if (value == null || value === "") return "";
  const v = esc(String(value));
  const shown = display ? esc(String(display)) : v;
  // 평소엔 값만, hover 시 copy 커서+배경 하이라이트+⧉ 아이콘(.copyable, src.css) — 링크의 밑줄 관습과 분리(2026-07-08). app.js [data-copy].
  return `<button type="button" data-copy="${v}" class="copyable focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${cls}" title="클릭하면 복사됩니다">${shown}</button>`;
}

/**
 * 업체(회사) 콤보 — 검색 + '＋새 업체 등록' 모달. 프로젝트 폼(소속사/제작사)·연락처 폼(회사) 공용.
 * 값은 업체명 TEXT(fieldName 숨김 필드로 제출 — 보이는 입력은 name 없음: Chrome 조직 자동완성이 드롭다운 덮는 것 방지).
 * 저장 측은 이름으로 찾/생성(프로젝트=ensureCompanyParty, 연락처=syncCompanyAffiliation). CSP-safe(app.js [data-company-combo]).
 * (projects.routes.js 로컬 함수였던 것을 공용화 — 2026-07-04 연락처 회사칸 통일)
 * @param {string} fieldName 제출 name (artist_company | production_company | company)
 * @param {string} value 현재 업체명
 * @param {string} roleKey 모달 역할 체크 기본값("소속사/레이블" | "제작사")
 * @param {string} label 표시 라벨(placeholder·모달 제목)
 * @param {object} [extra] 확장: { partyIdField, partyIdValue } — 지정 시 **사람(관계자·개인)도 검색·선택** 가능
 *   (제작/운영에 개인이 들어가는 경우 — 2026-07-05 사용자 요청). 사람 선택 시 hidden partyIdField에 party id 제출,
 *   저장부가 그 id를 production_id 등에 직접 사용(회사는 이름→ensureCompanyParty, 사람은 id 직접).
 */
function companyChip(c, idField, nameField) {
  const label = c.name;
  // shrink-0 + max-w — 한 줄 유지(2026-07-31 사용자 요청): 컨테이너가 nowrap이라 칩이 눌리거나
  // 입력칸을 밀어내지 않게 폭을 묶고, 긴 상호는 잘라 보여준다(전체 이름은 title로).
  return `<span class="inline-flex max-w-[12rem] shrink-0 items-center gap-1 rounded-full border border-border bg-elevated py-0.5 pl-2.5 pr-1 text-sm" data-cc-chip title="${esc(label)}">
    <span class="truncate">${esc(label)}</span>
    <input type="hidden" name="${esc(idField)}" value="${c.id ? esc(String(c.id)) : ""}" data-cc-chip-id />
    <input type="hidden" name="${esc(nameField)}" value="${esc(c.name || "")}" data-cc-chip-name />
    <button type="button" class="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-muted hover:bg-border hover:text-fg" data-cc-chip-remove aria-label="${esc(label)} 제거">✕</button>
  </span>`;
}

function companyCombo(fieldName, value, roleKey, label, extra = {}) {
  const { partyOptions } = require("./data"); // 지연 require(모듈 로드 순서·순환 회피 — data는 views를 require하지 않음)
  const withPeople = !!extra.partyIdField; // 사람(관계자/개인) 포함 여부
  const multi = !!extra.multi;
  const selected = extra.selected || [];
  const idField = extra.idField || "company_id";
  const nameField = fieldName;
  let opts = partyOptions({ role: "company" }).map((o) => ({ id: o.id, name: o.name, sub: o.sub || "조직", kind: "company" }));
  if (withPeople) {
    // 사람 옵션: alt=활동명·honorific → app.js가 아티스트면 '본명 호칭 (활동명)' 병기(2026-07-05). kind='person'으로 선택 시 담당자 자동채움 판별.
    const people = partyOptions({ role: "person" }).map((o) => ({ id: o.id, name: o.name, sub: o.company || (o.is_artist ? "아티스트" : "관계자"), kind: "person", alt: o.activity_name || "", honorific: o.honorific || "" }));
    opts = opts.concat(people);
  }
  const json = JSON.stringify(opts).replace(/</g, "\\u003c");
  const ownerOpts = partyOptions({ role: "person" }).map((o) => ({ id: o.id, name: o.name })); // 대표자 미니콤보(사람 검색)
  const ownerJson = JSON.stringify(ownerOpts).replace(/</g, "\\u003c");
  const isProd = roleKey === "제작사";
  const chips = multi ? selected.map((c) => companyChip(c, idField, nameField)).join("") : "";
  // 칩이 있으면 남는 폭이 좁아 긴 안내가 잘린다(실측 126px) → 짧은 문구로 바꾼다. app.js가 칩 추가·삭제 때 같은 규칙으로 갱신.
  const phEmpty = `${label} — 검색 또는 새로 등록`, phMore = "＋ 추가";
  const field = multi
    ? `<div class="input flex min-h-[2.375rem] items-center gap-1.5 overflow-x-auto py-1" data-cc-chips>
        ${chips}
        <input class="min-w-[3rem] flex-1 border-0 bg-transparent p-0 text-inherit outline-none focus:ring-0" type="text" size="1" data-cc-input autocomplete="off"
          role="combobox" aria-expanded="false" aria-autocomplete="list" placeholder="${esc(selected.length ? phMore : phEmpty)}" />
      </div>`
    : `<input class="input pr-9" type="text" value="${esc(value || "")}" data-cc-input autocomplete="off"
          role="combobox" aria-expanded="false" aria-autocomplete="list" placeholder="${esc(label)} — 검색 또는 새로 등록" />
        <svg class="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 8l4 4 4-4" /></svg>`;
  return `
    <div data-company-combo${multi ? ` data-cc-multi="1" data-cc-id-field="${esc(idField)}" data-cc-name-field="${esc(nameField)}" data-cc-ph-empty="${esc(phEmpty)}" data-cc-ph-more="${esc(phMore)}"` : ""}>
      ${multi ? "" : `<input type="hidden" name="${fieldName}" value="${esc(value || "")}" data-cc-hidden />`}
      ${withPeople && !multi ? `<input type="hidden" name="${esc(extra.partyIdField)}" value="${esc(extra.partyIdValue || "")}" data-cc-party-id />` : ""}
      <div class="relative">
        <!-- 보이는 입력은 name 없음(Chrome 조직 자동완성이 콤보 드롭다운 덮는 것 방지) — 값은 위 숨김 필드로 제출, app.js 동기화 -->
        ${field}
        <div class="absolute left-0 right-0 z-30 mt-1 hidden max-h-64 overflow-auto rounded-lg border border-border bg-surface py-1 shadow-lg" data-cc-pop role="listbox"></div>
      </div>
      <script type="application/json" data-cc-options>${json}</script>
      <!-- 간이 등록 모달(name 없음 → 바깥 폼과 분리, app.js가 fetch로 생성). -->
      <div data-cc-modal class="fixed inset-0 z-50 hidden items-center justify-center bg-black/40 p-4">
        <div class="w-full max-w-sm space-y-3 rounded-xl border border-border bg-bg p-4 shadow-xl" role="dialog" aria-modal="true">
          <div class="font-display text-lg font-semibold">새 ${esc(label)} 등록</div>
          <div><label class="label mb-0">업체명<input class="input mt-1 block" data-cc-name placeholder="상호(업체명)" /></label></div>
          <div><label class="label">역할 <span class="text-xs font-normal text-muted">(겸업 가능)</span></label>
            <div class="flex flex-wrap gap-4">
              <label class="flex items-center gap-1.5 text-sm"><input type="checkbox" data-cc-agency ${isProd ? "" : "checked"} class="h-4 w-4 rounded border-border text-primary" /> 소속/레이블</label>
              <label class="flex items-center gap-1.5 text-sm"><input type="checkbox" data-cc-prod ${isProd ? "checked" : ""} class="h-4 w-4 rounded border-border text-primary" /> 제작/운영</label>
            </div>
          </div>
          <div class="grid gap-3 sm:grid-cols-2">
            <div><label class="label mb-0">사업자등록번호<input class="input mt-1 block" data-cc-biz placeholder="000-00-00000" autocomplete="off" /></label></div>
            <div><label class="label">대표자 <span class="text-xs font-normal text-muted">(공동대표 가능)</span></label>
              <div class="relative">
                <!-- 대표자 칩(공동대표) — 저장 시 owner_id/owner_name 쌍을 칩 수만큼 전송(app.js) -->
                <div class="input flex min-h-[2.375rem] flex-wrap items-center gap-1.5 py-1" data-cc-owner-chips>
                  <input class="min-w-[3rem] flex-1 border-0 bg-transparent p-0 text-inherit outline-none focus:ring-0" type="text" size="1" data-cc-owner autocomplete="off" placeholder="이름 검색 또는 새로 등록" role="combobox" aria-expanded="false" aria-autocomplete="list" />
                </div>
                <div class="absolute left-0 right-0 z-10 mt-1 hidden max-h-40 overflow-auto rounded-lg border border-border bg-surface py-1 shadow-lg" data-cc-owner-pop role="listbox"></div>
              </div>
              <script type="application/json" data-cc-owner-options>${ownerJson}</script>
            </div>
          </div>
          <div class="flex items-center gap-2 pt-1">
            <button type="button" class="btn-primary" data-cc-save>등록</button>
            <button type="button" class="btn-ghost" data-cc-cancel>취소</button>
            <span class="ml-1 hidden text-xs text-danger" data-cc-err></span>
          </div>
        </div>
      </div>
    </div>`;
}

/**
 * 소속 그룹 검색 콤보(아티스트 클라이언트 폼 전용, 2026-07-05 사용자 요청 — 기존 평범한 select를
 * 타이핑 검색·새로 등록 콤보로 전환). 값은 hidden에 그룹 party id 제출. '새 그룹 등록'=그룹명만
 * 입력하는 간이 모달(fetch POST /clients type=group — companyCombo와 동일 엔드포인트·패턴 재사용).
 * 옵션에 agency(그룹의 현재 소속사명)를 실어, 그룹 선택 시 같은 폼의 소속사 companyCombo를 자동 채우는 데 쓴다(app.js).
 * @param {string} fieldName 제출 name(group_id)
 * @param {number|string} selectedId 현재 선택된 그룹 party id
 * @param {string} currentName 현재 선택된 그룹의 표시 이름(보이는 입력 초기값)
 * @param {Array<{id:number,name:string,agency_name?:string}>} groups listGroupsForPicker() 결과
 */
function groupCombo(fieldName, selectedId, currentName, groups = []) {
  const opts = groups.map((g) => ({ id: g.id, name: g.name, agency: g.agency_name || "" }));
  const json = JSON.stringify(opts).replace(/</g, "\\u003c");
  return `
    <div data-group-combo>
      <input type="hidden" name="${esc(fieldName)}" value="${esc(selectedId || "")}" data-gc-hidden />
      <div class="relative">
        <input class="input pr-9" type="text" value="${esc(currentName || "")}" data-gc-input autocomplete="off"
          role="combobox" aria-expanded="false" aria-autocomplete="list" placeholder="소속 그룹 — 검색 또는 새로 등록" />
        <svg class="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 8l4 4 4-4" /></svg>
        <div class="absolute left-0 right-0 z-30 mt-1 hidden max-h-64 overflow-auto rounded-lg border border-border bg-surface py-1 shadow-lg" data-gc-pop role="listbox"></div>
      </div>
      <script type="application/json" data-gc-options>${json}</script>
      <div data-gc-modal class="fixed inset-0 z-50 hidden items-center justify-center bg-black/40 p-4">
        <div class="w-full max-w-sm space-y-3 rounded-xl border border-border bg-bg p-4 shadow-xl" role="dialog" aria-modal="true">
          <div class="font-display text-lg font-semibold">새 그룹 등록</div>
          <div><label class="label mb-0">그룹명<input class="input mt-1 block" data-gc-name placeholder="그룹명" autocomplete="off" /></label></div>
          <div class="flex items-center gap-2 pt-1">
            <button type="button" class="btn-primary" data-gc-save>등록</button>
            <button type="button" class="btn-ghost" data-gc-cancel>취소</button>
            <span class="ml-1 hidden text-xs text-danger" data-gc-err></span>
          </div>
        </div>
      </div>
    </div>`;
}

module.exports = {
  newMenu,
  newKindHref,
  NEW_KINDS, esc, formatKRW, personLabel, personName, formatBytes, icon, layout, pageHeader, emptyState, errorPage, flashBanner, navItemsFor, NAV, detailsChevron, ddayPill, explain, dirtyActionRow, tabBar, filterChips, searchBox, capList, listGroup, listRow, listRowLinked, dataTable, personCombo, personComboOptionsScript, personComboCompanyScript, payerCombo, companyCombo, groupCombo, copyable, dateCombo, fileViewerPage };
