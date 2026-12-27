---
version: 2
name: OMG Studios ERP — Design System
description: >
  녹음/믹싱 스튜디오 내부 ERP. Claude 앱의 구성 방식을 따른다(2026-12-27): 회색 왼쪽 메뉴, 얇은 상단 줄,
  흰 본문, 검정 버튼. 파란색을 쓰지 않고, 색이 있는 것은 상태(성공·경고·오류)뿐이다.
  색은 `test/color-contrast.test.js`가 계산으로 잠근다.

colors-light:
  bg: "#FFFFFF"
  surface: "#FFFFFF"        # 카드·표 = 페이지와 같은 흰색. 경계는 보더, hover는 전경색 오버레이
  elevated: "#F0EFEB"       # 왼쪽 메뉴·펼침·드로어 — surface와 반드시 달라야 한다
  border: "#E1E0DB"         # 장식 경계
  border-strong: "#929089"  # 폼 컨트롤 경계 전용(.input) — 3:1
  muted: "#65635D"
  fg: "#1A1A19"
  primary: "#1A1A19"        # 주요 버튼·선택·링크 = 글자색
  primary-fg: "#FFFFFF"
  success: "#0F7034"
  warning: "#8F6200"
  danger: "#C62828"         # 오류·삭제·미수에만
  info: "#52504B"           # 중립 강조(파랑 아님)
  chart-revenue: "#8A8881"
  chart-profit: "#1A1A19"

colors-dark:                # 🔒 media(prefers-color-scheme)와 html[data-theme="dark"] 두 곳에 복제 — 함께 고칠 것
  bg: "#1E1E1C"
  surface: "#242422"
  elevated: "#2E2D2A"
  border: "#3E3D39"
  border-strong: "#78766F"
  muted: "#B0AEA6"
  fg: "#F0EFEA"
  primary: "#F0EFEA"
  primary-fg: "#1A1A19"
  success: "#4CB782"
  warning: "#F2C94C"
  danger: "#F27272"
  info: "#C8C6BE"
  chart-revenue: "#84827A"
  chart-profit: "#F0EFEA"

typography:
  sans: '맥·아이폰(html[data-apple]) = 기기 기본 글꼴 / 그 밖 = Pretendard'
  weight: "본문 400, 라벨·강조 500, 제목(.font-display) 600."

radius:
  badge: "0.375rem"
  btn: "0.5625rem"
  input: "0.625rem"
  card: "0.75rem"
  scale: "Tailwind 기본 스케일(메뉴 줄 rounded-lg, 팝업 rounded-xl)"

frame:
  sidebar: "15.5rem 고정, elevated 바탕. 줄 = .side-link(선택 = aria-current)."
  topbar: "3.125rem, 메뉴 이름 / 화면 제목."
  content: "읽기 폭 화면 = 가운데 max-w-form / wide = 전체 폭. 패딩 px-4 py-6 sm:px-6."
---

# OMG Studios ERP — Design System

> UI를 만들 때 읽는 단일 명세. 토큰·클래스를 바꾸면 이 파일도 고친다.

## Overview

**흰 바탕 + 따뜻한 회색 + 검정.** 슈퍼노멀 — 칸을 보면 무엇을 적을지 알 수 있어야 하고, 설명 문구를 붙이지 않는다.

- 깊이는 색 면이 아니라 보더와 hover 오버레이로 만든다. 목록 행 hover = `.row-link`(`hover:bg-surface`는 흰 위에 흰이라 무효).
- 회색 톤(`elevated`)은 한 겹만. 겹쳐 쓰면 얼룩덜룩해진다.
- 테마는 하나다. 남은 축은 라이트/다크뿐이고 팔레트 선택은 되살리지 않는다.
- 마케팅 페이지가 아니다. 히어로·큰 제목·장식 카드를 쓰지 않는다.

## Colors

- **역할 토큰**(`--color-*`, R G B 채널) → Tailwind 이름(`bg`/`surface`/`elevated`/`border`/`muted`/`fg`/`primary`/`primary-fg`/`success`/`warning`/`danger`/`info`).
- **뷰 코드에 hex 인라인 금지** — 항상 토큰 이름(`bg-surface`, `text-muted`, `bg-primary`, `text-success`…). **유일 예외**: `<meta name="theme-color">`(CSS 변수 불가라 hex가 유일한 방법, 라이트 `#ffffff`·다크 `#1e1e1c`).
- **라이트가 기본 정체성.** 다크는 `html[data-theme]`(수동 토글) 또는 `[data-theme]` 없을 때 OS 추종. OS가 다크여도 `data-theme="light"`로 라이트 유지 가능.
- 🔒 **새 색은 '배지에서 4.5를 넘는가'로 고른다.** 배지(`badge-*`)는 12% 틴트 위에 **같은 색 글자**를 얹어 대비가 가장 낮은 자리이고, 틴트가 색상을 품어 **알파를 낮춰도 살아나지 않는다**. 그 지점을 넘기면 페이지·카드·elevated는 자동으로 통과한다.
- `muted`는 **AA 하한** 이다. 더 밝히지 말 것.
- **폼 컨트롤 경계만 `border-strong`**(3:1, WCAG 1.4.11) — 카드·구분선의 장식 경계는 `border`를 쓴다(전부 짙게 하면 화면이 선으로 뒤덮인다).
- **차트 막대는 전용 토큰**(`--chart-*`)이다. `primary`/`success`를 직접 참조하지 말 것 — 액센트를 조정할 때 두 막대가 같은 색으로 수렴해 매출↔순이익 구분이 죽는다.
- ⚠️ **CSS 주석 안에 Tailwind 불투명도 표기(별표+슬래시+숫자)를 쓰지 말 것** — 그 두 글자가 주석을 조기 종료해 `build:css`가 깨진다(2026-07-30 실제로 겪음).
- **placeholder에 불투명도 금지** — `text-muted/70`은 2.92로 AA 미달이었고, 이 앱은 placeholder가 유일한 힌트인 칸이 많다. `.input`은 `placeholder:text-muted`(5.33).
- **고객 대면 문서는 hex 직접 지정**(거래명세서 PDF·청구 메일 — 변수 불가). 팔레트를 바꿀 때 **함께** 고칠 것: PDF는 `invoice-pdf.js`의 `C` 객체, 메일은 `mailer.js`의 값. 테스트가 폐지 색 재등장을 막는다.
- 배지 색 변형은 `bg-*/12` 불투명도를 쓰므로 `tailwind.config.js`의 `opacity.12`가 반드시 있어야 함(없으면 빌드에서 클래스 제거됨).

## Typography

- **맥·아이폰은 기기 기본 글꼴, 윈도우·안드로이드는 Pretendard**(2026-12-27 사용자 결정). 본문·UI·제목이 모두 같은 글꼴이다. `theme-init.js`가 기기를 구분해 `data-apple`을 붙인다. PDF 글꼴은 따로다.
- **세리프는 폐지**(2026-07-30) — `.font-display`도 sans에 굵기 700·자간 -0.01em으로 제목 신호를 준다. 구글 폰트 링크(Inter·Source Serif 4)도 함께 제거했다(렌더 차단 요청 감소).
- 금액·시간 등 자리 맞춤이 필요한 숫자는 `.tabular`(tabular-nums).
- 한글은 CJK 기본 줄바꿈이 글자 사이 아무데서나 끊어 단어를 찌그러뜨린다 → 줄바꿈되는 텍스트 청크에 **`break-keep`(word-break:keep-all)** 을 붙여 공백에서만 접히게 한다.

## Layout

- 콘텐츠 폭: 기본은 읽기 폭(가운데), 목록·표·캘린더는 `layout({wide:true})`. 같은 탭 줄을 쓰는 화면끼리는 폭을 맞춘다(탭이 좌우로 튄다).
- 화면 끝까지(full-bleed) 필요 시 `-mx-4 sm:-mx-6`로 콘텐츠 패딩 상쇄(캘린더 그리드 등).
- 틀은 `layout`이 그린다: 왼쪽 메뉴(위 = 만들기·검색·메뉴, 가운데 = 바로가기, 아래 = 이름 메뉴) + 상단 줄 + 본문. 640px 미만은 메뉴가 드로어로 접힌다.

## Elevation & Shapes

- 그림자는 거의 쓰지 않는다. `.card`는 라이트에서만 아주 옅은 한 겹(`--shadow-card`), 팝업만 `shadow-lg`.
- 모서리는 `:root`의 `--radius-*`가 정한다(버튼 9px·입력 10px·카드 12px·배지 6px). 마크업의 `rounded-*`는 Tailwind 기본 스케일.
- **모바일 edge-to-edge**(<640px): `.card`·`.inv-table-wrap`이 페이지 좌우 패딩(1rem)을 음수 마진으로 상쇄해 **화면 폭을 꽉 채우고** 좌우 보더·모서리를 없앤다(위아래 선만). ⚠️제외 3종 — 중첩 카드, 마스터-디테일 왼쪽 목록, **모바일에서도 다열인 그리드**(`grid-cols-2/3/4`, 안 빼면 셀이 넘쳐 카드끼리 겹친다).

## Components

- **버튼**: `.btn-primary`(검정 채움, 주요 동작·저장), `.btn-ghost`(테두리+surface, 보조). 크기 `.btn-sm`/`.btn-xs`. 검정 채움은 **주요 동작에만** — 완료·상태 토글 등에는 쓰지 않는다(§ Do/Don't).
- **입력/폼**: `.input`, `.label`, `.label-sm`. dirty 저장 패턴(`data-dirty-form`/`data-dirty-save`) + 이탈 가드(미저장 시 저장/저장하지 않음 모달).
- **카드**: `.card`. **두 리스트 스타일이 의도적으로 공존**: (a) **개별 카드** = `rounded-xl border-border/60 bg-surface` + `.row-link`, 카드 간 `space-y-2` — **프로젝트·일정·청구**(항목 하나하나가 독립 개체·상태 처리 접기 등 풍부); (b) **그룹 카드**(`listGroup` = 한 판 + `divide-y`) — **클라이언트·연락처**(이름 위주 얇은 행, 밀도 우선). 새 목록은 항목이 개체성/펼침을 가지면 (a), 단순 명부면 (b).
- **배지**: `.badge` + 변형(neutral/primary/success/warning/danger/info). 공백 라벨이 쪼개지지 않게 `whitespace-nowrap shrink-0`.
- **탭/필터**: `tabBar`(aria-current, 개수 라벨) — 목록 상단 분류(진행중/완료, 발행필요/발행완료 등).
- **검색**: `searchBox`(typeahead — 200ms 디바운스, `/suggest` JSON, ↑↓·엔터, 한글 IME 가드).
- **클릭 어포던스**: 클릭 가능한 행·카드에 `.row-link`. 터치엔 hover가 없으니 반드시 `active:` 눌림 피드백을 함께.
- **예약 슬롯**: 이미 찬 슬롯은 비활성 회색 대신 `.slot-busy`(앰버, 선택 가능·확인 후 등록).

## Do's and Don'ts

### Do
- **완료·긍정 상태 = `success`(그린)** 흐름. 완료 토글은 켜짐=`bg-success/10 text-success border-success/40`, 꺼짐=ghost+`text-success`+`−`, 켜짐=`✓`(세션·청구 상태 공통).
- **검정 채움 버튼은 한 화면에 하나**가 원칙이다(저장·주요 동작).
- 리스트 행은 좁은 화면 찌그러짐 방지로 **제목 전폭 → 배지 줄(`flex flex-wrap gap-1`) → 메타** 순으로 쌓는다.
- 상태·분류는 알맞은 `badge-*` 색으로(성공/경고/위험/정보 구분).
- 새 색이 필요하면 먼저 **기존 역할 토큰**으로 표현할 수 있는지 본다.

### Don't
- **완료/토글 같은 상태 버튼에 `btn-primary` 쓰지 말 것** — 너무 강하고 "저장/주요 기능" 신호와 충돌. 완료엔 그린 성공 흐름.
- **파란색을 쓰지 말 것** — 버튼·링크·체크·선택·차트 모두. `danger` 빨강은 오류·삭제·미수에만.
- 팔레트(`data-palette`)·테마 스와치를 되살리지 말 것. **테마는 하나다.**
- **회색 톤을 겹쳐 쌓지 말 것**(페이지 + 카드 안 채움 + 행 채움) — 얼룩덜룩해진다. 톤은 한 겹만.
- `hover:bg-surface`를 쓰지 말 것 — 흰 바탕에서 무효다. 행 hover는 `.row-link`.
- `muted`를 AA 아래로 밝히지 말 것.
- hover 전용 어포던스를 `active:` 없이 넣지 말 것(터치 미대응).
- 뷰에 hex를 인라인하지 말 것(토큰 이름만).
- 인라인 `<script>`/`<style>` 금지(CSP). JS는 `public/js/app.js`에 위임 방식으로.

## Responsive

- 브레이크포인트: Tailwind `sm=640px`. **모바일=`< 640px`.**
- 모바일 폼 컨트롤 **16px**(iOS 자동확대 방지, `src.css` 미디어쿼리).
- **터치 타깃 ≥44px**(모바일 전용 미디어 — `.btn`·`.row-link`·`[role=listbox]>button`). 데스크톱 밀도는 현행 유지.
- 검증법: 오프스크린 `<iframe width=390>`에 페이지 로드 → `scrollWidth - clientWidth == 0`(가로 오버플로우 0). Chrome 최소창폭(500px)을 우회해 320~430px 실측.
- 모달 열리면 배경 스크롤 잠금(공통 IIFE, MutationObserver).

## Tech Guardrails

- **서버 렌더 HTML**(`src/views*.js`) + 클래식 폼 POST + 최소 JS(`public/js/app.js`).
- **Tailwind CLI 빌드**: `public/css/src.css`(소스) → `app.css`. 컴포넌트 클래스는 `@layer components`. 색·컴포넌트 바꾸면 **`npm run build:css`** 필수.
- **CSP**: 인라인 스크립트 0. 콤보 옵션 등은 `<script type="application/json">` 정적 임베드로 전달.
- 정적 자산 캐시 버스팅 `?v=`(mtime+size).
- 테마: `html[data-theme]` + localStorage·쿠키 토글, 라이트 기본(OS 추종). 서버가 첫 페인트에 `data-theme` 렌더(FOUC 방지). `theme-color` 다크 대응.

## Iteration Guide

1. 색은 **역할 토큰**으로만(`bg`/`surface`/`primary`/`success`…) — hex 인라인 금지.
2. 새 재사용 컴포넌트는 `src.css @layer components`에 `.class` 추가 후 `build:css`.
3. 상태 신호는 **성공=그린 / 주요=검정 / 경고=앰버 / 위험=레드 / 정보=회색** 역할을 지킨다.
4. 한글 줄바꿈 청크엔 `break-keep`, 짧은 단위(금액·상태)엔 `whitespace-nowrap`.
5. 목록·탭·빈상태는 공용 헬퍼(`listRow`/`tabBar`/`emptyState`) 재사용 — 새로 만들지 말 것.
6. 토큰/클래스/가드레일이 바뀌면 **이 파일과 `CLAUDE.md`를 함께 갱신**(드리프트 방지).

## Known Gaps

- **고정 타입 스케일 미문서화** — 현재 Tailwind `text-*`를 상황별로 씀(일관성은 리뷰로 보완). 필요 시 명명 스케일 도입 검토.
- **명명된 elevation 스케일 없음** — `.card` 그림자 1종 외에는 border/surface 대비로만.
- 폰트는 CDN 로드(Pretendard jsdelivr, CSP 허용) — 오프라인/서브셋 최적화는 향후.
- 애니메이션·트랜지션 타이밍 시스템은 범위 밖(개별 `transition-colors` 정도).
