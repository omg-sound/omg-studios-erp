---
paths:
  - "src/views*.js"
  - "public/js/**"
  - "public/css/src.css"
  - "tailwind.config.js"
  - "src/lib/{nav,request-theme,forms,format}.js"
---

# 화면 · CSS · app.js

색·컴포넌트는 `DESIGN.md`, 화면별 배치는 `SCREENS.md`. 번호로 부르는 함정은 `CLAUDE.md`.

## 연결 방식
- 서버 HTML과 app.js는 `data-*` 표시로만 이어진다. 한쪽 이름만 바꾸면 조용히 죽는다 🔒. 인라인 스크립트·이벤트 속성·치수 `style=`은 CSP에 막힌다 🔒.
- DB 칸 이름을 바꾸면 app.js의 `body.append(`도 전부 확인한다 🔒.
- 콤보는 `personCombo`·`companyCombo`를 쓴다. `datalist`를 새로 쓰지 않는다 🔒. 보이는 칸이 아니라 숨김 필드·칩이 제출된다.
- 금액 칸 이름은 app.js의 MONEY 정규식에 걸려야 콤마가 붙는다 🔒.
- 폼 안에 폼을 넣지 않는다. 삭제 버튼은 `form=`으로 바깥 폼을 가리킨다.

## 레이아웃
- 바깥 폭은 모든 화면이 같다(사이드바가 튀지 않게). `layout({wide:true})`는 목록·표·캘린더만, 나머지는 읽기 폭.
- 연락처·업체·매출·외주·환경설정은 공용 `contactPanes`(왼쪽 목록 + 오른쪽 상세).
- **돌아가기**: 목록이 현재 주소를 `?return=`으로 싣고 상세가 `safePath`로 돌아간다. 새 목록을 만들면 `test/nav.test.js`에 추가한다.
- 메뉴 단축키는 `g` + 글자. 입력 중·한글 조합 중·수식키와 함께일 때는 동작하지 않는다.
- 실시간 필터는 불러온 행만 거른다. 개수 제한이 있는 목록은 서버 검색(`remote` 또는 Enter)으로 보완한다. 숨김은 `style.display`.
- 표 정렬 칸에는 `data-sort-value`를 준다(금액·날짜의 표시 문자열로 정렬하지 않는다). 폭이 정해진 표는 `table-layout: fixed`.

## 색과 테마
- 남은 테마는 라이트/다크뿐. **팔레트 선택은 폐지**했고 되살리지 않는다 🔒.
- 🔒 색은 눈이 아니라 `test/color-contrast.test.js`로 판정한다(글자 4.5, 입력칸 경계 3). 가장 빡빡한 곳은 배지다.
- 🔒 다크 색은 두 곳(`prefers-color-scheme`, `data-theme="dark"`)에 있다. 함께 고친다.
- 🔒 깜빡임을 막으려고 서버가 첫 응답에 `data-theme`를 넣는다.
- 바탕과 카드는 같은 흰색이다. 행 hover는 `.row-link`(`hover:bg-surface`는 안 보인다) 🔒. 회색 톤은 한 겹만.
- 차트 색은 전용 토큰(`--chart-revenue`·`--chart-profit`). placeholder에 투명도를 걸지 않는다.
- ⚠️ CSS 주석 안에 별표와 슬래시가 붙는 표기를 쓰지 않는다(주석이 끊겨 빌드가 깨진다).

## 모바일
- 입력 글자 16px, 누르는 곳 44px 이상(640px 미만). hover가 없으니 `active:` 표시를 둔다. 콤보 행은 `mousedown` + preventDefault.
- 가로 넘침·높이·Tab 순서는 jsdom이 못 잡는다. 브라우저에서 390px 폭으로 재고, 테스트는 마크업 계약만 잠근다.
- 페이지 넘침 검사로는 **안쪽에서 잘린 표**를 못 찾는다. 버튼에 손이 닿는지 직접 본다.
