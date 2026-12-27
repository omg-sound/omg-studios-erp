// HTML 이스케이프(공용, 2026-08-22 감사) — 아래 여러 IIFE가 각자 복제해 쓰던 것을 파일 상단 공용
// 스코프로 통합(번들러가 없어 각 IIFE는 클로저로 이 선언을 그대로 본다). 서버 esc(src/views.js)와
// 같은 5문자(& < > " ')를 이스케이프한다 — 이전엔 작은따옴표가 빠져 있었는데, 지금 app.js가 만드는
// 마크업은 전부 큰따옴표 속성이라 무해했지만 작은따옴표 속성을 쓰는 순간 조용히 뚫릴 수 있었다.
function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
  });
}

// 스크롤 위치 보존 — 폼 제출 후 같은 페이지로 돌아올 때 맨 위로 튀지 않고 원래 보던 위치 유지.
// 2026-07-05 사용자 리포트 2건: ①프로젝트 목록에서 작성일 인라인 수정 시 목록이 재정렬되며 페이지 전체가
// 새로고침돼 맨 위로 튐 ②청구 목록의 계산서·입금 처리 토글도 동일 — 발행필요→발행완료로 카드가 탭을 옮기며
// 스크롤이 맨 위로, 같은 탭에 남는 토글도 재로드 자체는 일어나 깜빡이는 느낌. 제출 직전 스크롤 저장(전 폼 공통,
// PDF 미리보기 등 새 탭 제출은 현재 페이지가 안 바뀌므로 제외), 페이지 로드 시 같은 경로(pathname)면 1회
// 복원(쿼리의 flash= 등 차이는 무시) 후 삭제 — 일반 이동에는 영향 없음.
(function () {
  "use strict";
  var KEY = "scrollPos:" + location.pathname;
  try {
    var raw = sessionStorage.getItem(KEY);
    if (raw != null) {
      sessionStorage.removeItem(KEY);
      window.scrollTo(0, parseInt(raw, 10) || 0);
    }
  } catch (e) {}
  document.addEventListener("submit", function (e) {
    var f = e.target;
    if (!f || (e.submitter && e.submitter.getAttribute("formtarget") === "_blank")) return;
    try { sessionStorage.setItem("scrollPos:" + location.pathname, String(window.scrollY)); } catch (_e) {}
  }, true);
})();

// "이 창 닫기" 버튼(2026-08-13, 견적서 미리보기 오류 화면) — formtarget=_blank로 연 팝업 탭을 닫는다.
// 그 탭은 세션 히스토리가 1개뿐이라 스펙상 window.close()가 동작한다(스크립트로 연 탭과 동일 취급).
(function () {
  "use strict";
  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest("[data-close-tab]");
    if (b) window.close();
  });
})();

// 이중 제출 방지(전 폼 공통, 2026-07-14 — 같은 업체('뮤직팜')가 3개로 늘어난 사고).
// 저장 버튼을 두 번 누르거나 응답이 느려 다시 누르면 그대로 두 번 POST돼 **같은 레코드가 하나 더 생긴다**
// (id가 연속으로 붙은 중복 3건이 그 흔적). 첫 제출만 통과시키고 이후 제출은 막는다.
//  · 버튼 비활성화는 setTimeout(0) — 제출 직후에 해야 그 버튼의 name/value가 payload에 그대로 실린다.
//  · 새 탭 제출(PDF 미리보기 formtarget=_blank)은 현재 페이지가 안 바뀌므로 제외.
//  · 검증 실패로 페이지가 그대로일 때를 대비해 8초 후 해제 + bfcache 복귀(pageshow)에도 해제.
(function () {
  "use strict";
  function buttons(f) { return f.querySelectorAll('button[type="submit"], button:not([type]), input[type="submit"]'); }
  function unlock(f) {
    f.__submitting = false;
    Array.prototype.forEach.call(buttons(f), function (b) { if (b.__lockedBySubmit) { b.disabled = false; b.__lockedBySubmit = false; } });
  }
  document.addEventListener("submit", function (e) {
    var f = e.target;
    if (!f || f.tagName !== "FORM") return;
    if (e.defaultPrevented) return; // 폼 자체 검증(예: 청구처 미선택)이 막은 제출은 잠그지 않는다
    if (e.submitter && e.submitter.getAttribute("formtarget") === "_blank") return;
    if (f.__submitting) { e.preventDefault(); return; } // 두 번째 제출 차단
    f.__submitting = true;
    setTimeout(function () {
      // confirm()은 같은 디스패치 안에서 동기 실행되므로, 여기(타이머) 시점엔 취소 여부가 확정돼 있다.
      // 뒤에 등록된 리스너(data-confirm 등)가 제출을 막았으면 잠그지 않는다 — 안 그러면 취소해도 8초 잠김.
      if (e.defaultPrevented) { unlock(f); return; }
      Array.prototype.forEach.call(buttons(f), function (b) {
        if (!b.disabled) { b.disabled = true; b.__lockedBySubmit = true; }
      });
    }, 0);
    setTimeout(function () { unlock(f); }, 8000); // 서버가 같은 페이지를 다시 그린 경우(검증 오류 등) 복구
  }); // 버블 단계 — 폼 검증(preventDefault)이 먼저 돌고, 통과한 제출만 잠근다
  window.addEventListener("pageshow", function () { // 뒤로가기(bfcache)로 돌아오면 버튼이 잠긴 채 남지 않게
    Array.prototype.forEach.call(document.querySelectorAll("form"), unlock);
  });
})();

// 클릭 복사([data-copy]) + 토스트 알림. 사업자등록번호 등 값을 눌러 클립보드에 복사.
// window.__toast(msg)로 다른 곳에서도 짧은 토스트를 띄울 수 있다(CSP-safe, 인라인 0).
(function () {
  "use strict";
  function showToast(msg) {
    var t = document.createElement("div");
    t.textContent = msg;
    t.setAttribute("role", "status");
    t.className = "fixed left-1/2 top-4 z-[60] -translate-x-1/2 rounded-lg border border-border bg-bg px-4 py-2 text-sm font-medium shadow-lg";
    t.style.transition = "opacity .3s";
    document.body.appendChild(t);
    setTimeout(function () { t.style.opacity = "0"; setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 320); }, 1400);
  }
  window.__toast = showToast;
  function fallbackCopy(text) {
    var ta = document.createElement("textarea");
    ta.value = text; ta.setAttribute("readonly", ""); ta.style.position = "fixed"; ta.style.top = "-1000px"; ta.style.opacity = "0";
    document.body.appendChild(ta); ta.select();
    var ok = false; try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
    if (ta.parentNode) ta.parentNode.removeChild(ta);
    return ok;
  }
  document.addEventListener("click", function (e) {
    var el = e.target.closest && e.target.closest("[data-copy]");
    if (!el) return;
    e.preventDefault();
    var text = el.getAttribute("data-copy") || "";
    if (!text) return;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { showToast("클립보드에 복사되었습니다"); }).catch(function () { if (fallbackCopy(text)) showToast("클립보드에 복사되었습니다"); });
    } else if (fallbackCopy(text)) { showToast("클립보드에 복사되었습니다"); }
  });
})();

// 최소 클라이언트 인터랙션: 모바일 드로어 토글 + aria-expanded + 닫기 버튼.
(function () {
  "use strict";
  var toggle = document.getElementById("navToggle");
  var sidebar = document.getElementById("sidebar");
  var backdrop = document.getElementById("backdrop");
  var drawerClose = document.getElementById("navDrawerClose");
  if (!toggle || !sidebar || !backdrop) return;

  function open() {
    sidebar.classList.remove("hidden");
    sidebar.classList.add("block");
    backdrop.classList.remove("hidden");
    toggle.setAttribute("aria-expanded", "true");
  }
  function close() {
    sidebar.classList.add("hidden");
    sidebar.classList.remove("block");
    backdrop.classList.add("hidden");
    toggle.setAttribute("aria-expanded", "false");
  }
  toggle.addEventListener("click", function () {
    if (sidebar.classList.contains("hidden")) open();
    else close();
  });
  backdrop.addEventListener("click", close);
  if (drawerClose) drawerClose.addEventListener("click", close);
})();

// 테마 토글([data-theme-toggle]): 라이트↔다크 + localStorage["theme"] 저장.
// 로드 시 저장값 복원(없으면 OS 추종 = data-theme 속성 미설정).
// CSS 분기는 :root[data-theme="dark"] 선택자로 처리(src.css 레인).
(function () {
  "use strict";
  var saved = "";
  try { saved = localStorage.getItem("theme") || ""; } catch (e) {}
  if (saved === "dark" || saved === "light") {
    document.documentElement.setAttribute("data-theme", saved);
  }
  // 토글 라벨([data-theme-label])을 '누르면 갈 방향'으로 갱신: 현재 dark면 "라이트 모드", 아니면(라이트·미설정) "다크 모드".
  function syncThemeLabel(mode) {
    var text = mode === "dark" ? "라이트 모드" : "다크 모드";
    Array.prototype.forEach.call(document.querySelectorAll("[data-theme-label]"), function (el) {
      el.textContent = text;
    });
  }
  // 쿠키에도 기록 → 서버가 다음 페이지의 <html>에 첫 페인트로 렌더(FOUC 방지, 2026-07-21). 1년·lax.
  function setPref(k, v) {
    try { document.cookie = k + "=" + v + "; path=/; max-age=31536000; samesite=lax"; } catch (e) {}
  }
  function setTheme(mode) {
    document.documentElement.setAttribute("data-theme", mode);
    try { localStorage.setItem("theme", mode); } catch (e) {}
    setPref("theme", mode);
    syncThemeLabel(mode);
  }
  document.addEventListener("click", function (e) {
    var btn = e.target.closest && e.target.closest("[data-theme-toggle]");
    if (!btn) return;
    var current = document.documentElement.getAttribute("data-theme");
    setTheme(current === "dark" ? "light" : "dark");
  });
  syncThemeLabel(document.documentElement.getAttribute("data-theme")); // 초기 로드 시 현재값 기준 1회 동기화
  // ⚠️ 옛 팔레트 선택(사이드바 색 스와치 5개 + 저장값)은 2026-07-30 폐지 — 테마가 하나라 고를 게 없다.
})();

// (프로젝트 목록 밀도 토글 폐지 2026-07-16 — 목록이 청구식 컬럼 표로 통일되며 좁게/넓게 개념 제거.)

// ── 목록 헤더 클릭 정렬(Finder식·client-side) 공용 코어 ─────────────────────────────────
// 청구 목록(표, 2026-07-18)과 프로젝트 목록(grid, 2026-07-20)이 함께 쓴다 — 정렬 규칙(빈 값 뒤로·타입별
// 비교·방향 토글·aria-sort)이 두 벌이 되면 한쪽만 고쳐지므로 코어를 하나로 둔다. 구조 차이(표의 row.cells vs
// grid의 [data-sort-key] 셀)만 호출부가 `io`로 메운다.
// 마크업 계약: 헤더에 [data-sort-key]·[data-sort-type](num|date|text), 셀에 [data-sort-value](없으면 textContent).
// 첫 클릭=오름차순, 같은 열 다시=내림차순. 서버 기본 정렬은 로드 시 그대로 — 정렬은 클릭할 때만(리로드 시 초기화).
// 실시간 필터로 숨은 행은 순서만 바뀌고 display를 건드리지 않는다.
function wireSortHeaders(headers, io) {
  var cur = null, dir = 1; // dir: 1=오름차순, -1=내림차순
  function apply(h) {
    var type = h.getAttribute("data-sort-type") || "text";
    if (cur === h) { dir = -dir; } else { cur = h; dir = 1; }
    var rows = io.rows();
    rows.sort(function (a, b) {
      var va = io.value(a, h), vb = io.value(b, h);
      if (va === "" && vb === "") return 0;
      if (va === "") return 1; // 빈 값은 방향과 무관하게 뒤로
      if (vb === "") return -1;
      var cmp;
      if (type === "num") cmp = parseFloat(va) - parseFloat(vb);
      else if (type === "date") cmp = va < vb ? -1 : va > vb ? 1 : 0; // ISO(YYYY-MM-DD)는 문자열 비교로 시간순
      else cmp = va.localeCompare(vb, "ko");
      return cmp * dir;
    });
    rows.forEach(io.append);
    headers.forEach(function (x) { x.setAttribute("aria-sort", "none"); });
    h.setAttribute("aria-sort", dir === 1 ? "ascending" : "descending");
  }
  headers.forEach(function (h) {
    h.addEventListener("click", function () { apply(h); });
    h.addEventListener("keydown", function (e) {
      if (e.isComposing || e.keyCode === 229) return; // 함정 #18 IME 가드
      if (e.key === "Enter" || e.key === " " || e.key === "Spacebar") { e.preventDefault(); apply(h); }
    });
  });
}

/** 셀 값 읽기 — [data-sort-value](정렬 원값: 상태 순위·정수 금액·ISO 날짜)가 있으면 그것, 없으면 보이는 텍스트. */
function sortCellValue(cell) {
  if (!cell) return "";
  var v = cell.getAttribute("data-sort-value");
  return v == null ? (cell.textContent || "").trim() : v;
}

// 청구 목록(표): 셀은 헤더의 DOM 인덱스로 찾는다.
(function () {
  "use strict";
  Array.prototype.forEach.call(document.querySelectorAll(".inv-table"), function (table) {
    var thead = table.tHead;
    if (!thead) return;
    var headers = Array.prototype.slice.call(thead.querySelectorAll("th[data-sort-key]"));
    var tbody = table.tBodies[0];
    if (!headers.length || !tbody) return;
    wireSortHeaders(headers, {
      rows: function () { return Array.prototype.slice.call(tbody.rows); },
      value: function (row, h) { return sortCellValue(row.cells[Array.prototype.indexOf.call(h.parentNode.children, h)]); },
      append: function (r) { tbody.appendChild(r); },
    });
  });
})();

// 프로젝트 목록(grid, 2026-07-20 사용자 요청 '항목을 누르면 오름차순·내림차순 정렬'):
// 행이 <tr>이 아니라 <details>라 셀을 인덱스가 아닌 **data-sort-key로 찾는다**(열이 CSS로 숨어도 안전).
(function () {
  "use strict";
  Array.prototype.forEach.call(document.querySelectorAll("[data-sort-rows]"), function (list) {
    var head = list.querySelector(".proj-thead");
    if (!head) return;
    var headers = Array.prototype.slice.call(head.querySelectorAll("[data-sort-key]"));
    if (!headers.length) return;
    wireSortHeaders(headers, {
      rows: function () { return Array.prototype.slice.call(list.querySelectorAll("[data-sort-row]")); },
      value: function (row, h) { return sortCellValue(row.querySelector('[data-sort-key="' + h.getAttribute("data-sort-key") + '"]')); },
      append: function (r) { list.appendChild(r); },
    });
  });
})();

// 청구 목록 일괄 선택 + 일괄 처리(2026-07-16): 행 체크박스([data-inv-select])·전체선택([data-inv-select-all])
// → 바([data-inv-bulk-bar])에 선택 개수 표시, 선택 행 id를 hidden ids에 모아 제출(계산서 발행/입금완료).
// **데스크톱** = 체크박스·처리 열 상시 노출·상단 바. **모바일** = 평소 숨김, **카드를 꾹 눌러(long-press)**
//   선택 모드 진입(:root.inv-selecting) → 체크박스 노출 + 하단 고정 바. 모드 중 탭=상세 대신 선택 토글.
// CSP-safe(위임)·함정 #26(바 표시는 style.display, .flex 유틸을 확실히 이김).
(function () {
  "use strict";
  var root = document.documentElement;
  function boxes() { return Array.prototype.slice.call(document.querySelectorAll("[data-inv-select]")); }
  function selected() { return boxes().filter(function (b) { return b.checked; }); }
  function inMode() { return root.classList.contains("inv-selecting"); }
  function enterMode() { root.classList.add("inv-selecting"); }
  function exitMode() { root.classList.remove("inv-selecting"); }
  function fmtWon(n) { return "₩" + String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ","); }
  function sync() {
    var all = boxes(), sel = selected();
    var bar = document.querySelector("[data-inv-bulk-bar]");
    var cnt = document.querySelector("[data-inv-bulk-count]");
    if (cnt) cnt.textContent = String(sel.length);
    // 선택 항목 금액 합계(2026-07-18 사용자 요청) — 체크박스 data-inv-amount 합산.
    var sumEl = document.querySelector("[data-inv-bulk-sum]");
    if (sumEl) {
      var sum = sel.reduce(function (a, b) { return a + (Number(b.getAttribute("data-inv-amount")) || 0); }, 0);
      sumEl.textContent = sel.length ? "· " + fmtWon(sum) : "";
    }
    if (bar) bar.style.display = sel.length ? "" : "none"; // ⚠️ hidden 속성 아님(함정 #26 — flex 유틸에 밀림)
    // 바가 마지막 항목을 가리지 않게 여백을 **실측**(모바일 버튼 줄바꿈으로 높이가 변해 고정값은 부족했다 — 2026-07-18 사용자 리포트).
    // inv-selecting는 여백(margin) rule의 게이트 — 선택이 있으면 데스크톱에서도 켠다(모바일 체크박스 노출은 별개 media 규칙).
    if (sel.length) enterMode(); else exitMode();
    if (bar && sel.length) {
      var rect = bar.getBoundingClientRect(); // display 세팅 직후 측정(getBoundingClientRect가 레이아웃 강제)
      root.style.setProperty("--inv-bar-h", Math.max(0, Math.round(window.innerHeight - rect.top) + 16) + "px");
    } else {
      root.style.removeProperty("--inv-bar-h");
    }
    var master = document.querySelector("[data-inv-select-all]");
    if (master) {
      master.checked = all.length > 0 && sel.length === all.length;
      master.indeterminate = sel.length > 0 && sel.length < all.length;
    }
    all.forEach(function (b) { var tr = b.closest("tr"); if (tr) tr.classList.toggle("inv-selected", b.checked); });
  }
  document.addEventListener("change", function (e) {
    var t = e.target;
    if (!t || !t.matches) return;
    // 전체 선택: 하나라도 선택돼 있으면 **먼저 전부 해제**, 없으면 전체 선택(2026-07-18 사용자 요청 — 부분 선택
    // 상태에서 네이티브 토글은 전체 선택이 되던 것을 개수 기준으로 뒤집음). sync()가 마스터 checked/indeterminate 정정.
    if (t.matches("[data-inv-select-all]")) { var on = selected().length === 0; boxes().forEach(function (b) { b.checked = on; }); sync(); }
    else if (t.matches("[data-inv-select]")) { sync(); }
  });
  // Shift+클릭 범위 선택(2026-07-18 사용자 요청) — 앵커(직전 클릭) ~ 현재 사이 행을 현재 상태로 일괄.
  // click에서 shiftKey를 읽는다(change엔 없음). 클릭 시점엔 이미 토글돼 box.checked가 새 상태라 그대로 범위에 전파.
  var anchorId = null;
  document.addEventListener("click", function (e) {
    var box = e.target.closest && e.target.closest("[data-inv-select]");
    if (!box) return;
    var list = boxes();
    var idx = list.indexOf(box);
    if (e.shiftKey && anchorId != null) {
      var aIdx = -1;
      for (var k = 0; k < list.length; k++) { if (list[k].value === anchorId) { aIdx = k; break; } }
      if (aIdx >= 0) {
        var lo = Math.min(aIdx, idx), hi = Math.max(aIdx, idx);
        for (var i = lo; i <= hi; i++) {
          var tr = list[i].closest("tr");
          if (tr && tr.style.display === "none") continue; // 실시간 필터로 숨은 행은 범위에서 제외
          list[i].checked = box.checked;
        }
        sync();
      }
    }
    anchorId = box.value; // 다음 shift 범위의 새 앵커
  });
  document.addEventListener("click", function (e) {
    var clear = e.target.closest && e.target.closest("[data-inv-bulk-clear]");
    if (clear) { e.preventDefault(); boxes().forEach(function (b) { b.checked = false; }); sync(); return; }
    // 어느 액션인지(계산서 발행/입금완료)를 확인창 문구에 쓰려고 클릭 시 폼에 라벨을 심어둔다(submit 전에 발화).
    var btn = e.target.closest && e.target.closest("[data-inv-bulk-form] button[data-bulk-label]");
    if (btn && btn.form) btn.form.setAttribute("data-inv-bulk-pending", btn.getAttribute("data-bulk-label"));
  });

  // ── 모바일: 카드 long-press = 선택 모드 진입 + 그 카드 선택. 모드 중 탭 = 상세 대신 선택 토글. ──
  var lpTimer = null, lpFired = false;
  function cancelLp() { if (lpTimer) { clearTimeout(lpTimer); lpTimer = null; } }
  document.addEventListener("touchstart", function (e) {
    var tr = e.target.closest && e.target.closest(".inv-table tbody tr");
    if (!tr || !tr.querySelector("[data-inv-select]")) return; // 체크박스 없는(스태프) 행은 선택 불가
    lpFired = false;
    cancelLp();
    lpTimer = setTimeout(function () {
      lpFired = true;
      enterMode();
      var cb = tr.querySelector("[data-inv-select]");
      if (cb) cb.checked = true;
      sync();
      if (navigator.vibrate) { try { navigator.vibrate(15); } catch (_e) {} }
    }, 450);
  }, { passive: true });
  document.addEventListener("touchend", cancelLp, { passive: true });
  document.addEventListener("touchmove", cancelLp, { passive: true }); // 스크롤이면 long-press 취소
  document.addEventListener("touchcancel", cancelLp, { passive: true });
  // 카드 long-press 중/직후의 네이티브 컨텍스트 메뉴(안드로이드) 억제 — 우리 선택 모드만 발동. iOS는 CSS -webkit-touch-callout이 담당.
  // 데스크톱 우클릭(touchstart 없어 lpTimer/lpFired 모두 falsy)은 무영향.
  document.addEventListener("contextmenu", function (e) {
    if ((lpTimer || lpFired) && e.target.closest && e.target.closest(".inv-table tbody tr")) e.preventDefault();
  });
  // 캡처 단계: 선택 모드에선 셀 링크 탭이 상세로 가지 않고 선택을 토글. long-press 직후의 click은 삼킨다.
  document.addEventListener("click", function (e) {
    if (lpFired) { lpFired = false; e.preventDefault(); e.stopPropagation(); return; } // long-press가 만든 click 무시(토글 되돌림 방지)
    if (!inMode()) return;
    var link = e.target.closest && e.target.closest(".inv-cell-link");
    var tr = e.target.closest && e.target.closest(".inv-table tbody tr");
    if (link && tr) {
      var cb = tr.querySelector("[data-inv-select]");
      if (cb) { e.preventDefault(); cb.checked = !cb.checked; sync(); }
    }
  }, true);

  document.addEventListener("submit", function (e) {
    var form = e.target;
    if (!form.matches || !form.matches("[data-inv-bulk-form]") || e.defaultPrevented) return;
    var sel = selected();
    if (!sel.length) { e.preventDefault(); return; }
    var idsField = form.querySelector("[data-inv-bulk-ids]");
    if (idsField) idsField.value = sel.map(function (b) { return b.value; }).join(",");
    var label = form.getAttribute("data-inv-bulk-pending") || "처리";
    if (!window.confirm(sel.length + "건을 " + label + " 처리할까요?")) e.preventDefault();
  });
  sync();
})();

// 복사 버튼([data-copy]) + 삭제 확인([data-confirm]) + 자동 제출([data-autosubmit]).
(function () {
  "use strict";
  document.addEventListener("change", function (e) {
    var field = e.target.closest && e.target.closest("[data-autosubmit]");
    // requestSubmit: 실제 submit 이벤트 발화(콤마정리·드래프트 핸들러·스크롤 위치 저장 IIFE 전부 동작).
    if (field && field.form) { if (field.form.requestSubmit) field.form.requestSubmit(); else field.form.submit(); }
  });

  // ([data-copy] 클릭 복사는 상단 토스트 IIFE가 단일 담당 — 2026-07-09 감사: 여기 있던 두 번째 핸들러가
  //  복사 2회 실행 + 토스트/'복사됨' 이중 피드백을 내던 중복 등록이라 제거.)

  document.addEventListener("submit", function (e) {
    if (e.defaultPrevented) return; // 이미 다른 리스너(예: 날짜 콤보 required 빈 값)가 막은 제출엔 확인창을 띄우지 않는다
    var msg = e.target.getAttribute && e.target.getAttribute("data-confirm");
    if (msg && !window.confirm(msg)) e.preventDefault();
  });

  // 날짜가 안 된(오늘 이후) 세션을 체크하면 미리 청구할지 확인 — 아니면 선택 해제(공급가·VAT 재계산). 개편 5단계.
  document.addEventListener("change", function (e) {
    var cb = e.target;
    if (!cb || cb.type !== "checkbox" || !cb.checked || !cb.hasAttribute || !cb.hasAttribute("data-confirm-pending")) return;
    if (!window.confirm("아직 날짜가 안 된 세션입니다. 청구할까요?")) {
      cb.checked = false;
      cb.dispatchEvent(new Event("change", { bubbles: true })); // 체크 해제 반영해 금액 미리보기 갱신
    }
  });
})();

// ── 날짜 콤보([data-date-combo]) — 앱 전 날짜 칸 공용(2026-07-14 세션 폼 → 전역 승격) ──
// 서버는 views.dateCombo가 hidden(값·name)+보이는 칸+빈 팝오버만 렌더하고, 월 그리드·타이핑 파싱은 여기서.
(function () {
  "use strict";
  // YYYY-MM-DD에 일수 더하기(로컬 파트 조립 — toISOString은 UTC라 KST에서 하루 밀림).
  function addDays(v, days) {
    var t = new Date(String(v) + "T00:00:00");
    if (isNaN(t)) return v || "";
    t.setDate(t.getDate() + days);
    var mm = t.getMonth() + 1, dd = t.getDate();
    return t.getFullYear() + "-" + (mm < 10 ? "0" : "") + mm + "-" + (dd < 10 ? "0" : "") + dd;
  }
  // ── 날짜 콤보([data-date-combo], 2026-07-14) ──────────────────────────────────────────────
  // 구글 캘린더식: 보이는 칸은 자유 타이핑("317"·"3/17"·"2026-03-17"·"3월 17일"·"오늘"/"내일"),
  // 값은 hidden(YYYY-MM-DD, name·data-session-date/data-end-date 마커 보유 — 기존 로직이 그대로 읽고 쓴다).
  // 팝오버 = 월 그리드(‹ › 월 이동·클릭 선택·오늘/선택 강조). 키보드: ←→ ±1일, ↑↓ ±7일, Enter 확정, Esc 닫기.
  // 브라우저 기본 date 입력은 연/월/일 칸을 오가야 하고 클릭 시 달력이 떠 타이핑을 끊었다(사용자 리포트).
  var WD = ["일", "월", "화", "수", "목", "금", "토"];
  function ymdParts(v) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || "")); return m ? [+m[1], +m[2], +m[3]] : null; }
  function ymdOf(y, m, d) { var t = new Date(y, m - 1, d); return t.getFullYear() + "-" + pad2(t.getMonth() + 1) + "-" + pad2(t.getDate()); }
  function pad2(n) { return (n < 10 ? "0" : "") + n; }
  function fmtDateCombo(v) { // 서버 formatYmdCombo와 동일 형식(로드 직후 값이 튀지 않게)
    var p = ymdParts(v);
    if (!p) return "";
    return p[0] + ". " + p[1] + ". " + p[2] + ". (" + WD[new Date(Date.UTC(p[0], p[1] - 1, p[2])).getUTCDay()] + ")";
  }
  function todayLocal() { var t = new Date(); return ymdOf(t.getFullYear(), t.getMonth() + 1, t.getDate()); }
  // 자유 타이핑 → YYYY-MM-DD(파싱 실패 = null → 표시를 원래 값으로 되돌림). 기준 연도 = 현재 값의 연도.
  // anchor(예약 날짜 칸만): 연도 없이 쳤는데 anchor보다 반년 넘게 앞선 날이면 다음 해로 읽는다(12월에 "1/15" = 내년 1월).
  function parseDateText(text, baseYmd, anchor) {
    var s = String(text || "").trim();
    if (!s) return "";
    if (s === "오늘") return todayLocal();
    var base = ymdParts(baseYmd) || ymdParts(todayLocal());
    if (s === "내일" || s === "모레") return addDays(todayLocal(), s === "내일" ? 1 : 2); // 항상 오늘 기준('오늘'과 일관)
    var nums = s.match(/\d+/g);
    if (!nums) return null;
    var y, m, d;
    if (nums.length >= 3) { y = +nums[0]; m = +nums[1]; d = +nums[2]; if (y < 100) y += 2000; }
    else if (nums.length === 2) { y = base[0]; m = +nums[0]; d = +nums[1]; }
    else { // 숫자 한 덩어리: 20260317 / 0317 / 317 / 17(일)
      var n = nums[0];
      if (n.length === 8) { y = +n.slice(0, 4); m = +n.slice(4, 6); d = +n.slice(6); }
      else if (n.length === 4) { y = base[0]; m = +n.slice(0, 2); d = +n.slice(2); }
      else if (n.length === 3) { y = base[0]; m = +n.slice(0, 1); d = +n.slice(1); }
      else if (n.length <= 2) { y = base[0]; m = base[1]; d = +n; }
      else return null;
    }
    if (!(m >= 1 && m <= 12) || !(d >= 1 && d <= 31)) return null;
    var noYear = nums.length === 2 || (nums.length === 1 && nums[0].length >= 3 && nums[0].length <= 4);
    var from = noYear && ymdParts(anchor);
    if (from) y = from[0] + (new Date(from[0], from[1] - 1, from[2]) - new Date(from[0], m - 1, d) > 183 * 86400000 ? 1 : 0);
    var out = ymdOf(y, m, d);
    return ymdParts(out) && +out.slice(5, 7) === m ? out : null; // 2월 31일 등(롤오버) 거부
  }
  function initDateCombos(root) {
    Array.prototype.forEach.call((root || document).querySelectorAll("[data-date-combo]"), function (wrap) {
      if (wrap.__dcInit) return; // 중복 초기화 방지(동적 삽입 대비)
      wrap.__dcInit = true;
    var hid = wrap.querySelector("[data-date-hidden]");
    var inp = wrap.querySelector("[data-date-input]");
    var pop = wrap.querySelector("[data-date-pop]");
    if (!hid || !inp || !pop) return;
    var anchor = hid.hasAttribute("data-session-date") ? hid.value || todayLocal() : ""; // 예약 날짜의 연도 기준 = 화면을 열었을 때 값(새 예약은 오늘)
    var view = ymdParts(hid.value) || ymdParts(todayLocal()); // 팝오버가 보고 있는 달
    var cursor = hid.value || todayLocal(); // 키보드 이동 커서

    function sync() { inp.value = fmtDateCombo(hid.value); } // 값이 코드로 바뀌면(종료 날짜 자동 계산 등) 표시 갱신
    hid.__dcSync = sync;
    hid.__dcInput = inp; // '사용자가 편집 중인 칸은 덮지 않음' 판정용(hidden은 포커스를 못 받는다)

    function commit(v, opts) { // v="" → 비움(종료 날짜는 선택 항목)
      if (v == null) return sync(); // 파싱 실패 → 되돌림
      var changed = v !== hid.value; // 무변경 blur에도 change를 쏘면 hidden의 change 리스너(할인 미리보기·자동 제출 등)가 불필요하게 재발동한다
      hid.value = v;
      sync();
      cursor = v || todayLocal();
      view = ymdParts(cursor);
      if (changed) hid.dispatchEvent(new Event("change", { bubbles: true })); // 기존 리스너(겹침 조회·소요 역산) 재사용
      if (!opts || !opts.keepOpen) close();
    }
    function close() { pop.classList.add("hidden"); inp.setAttribute("aria-expanded", "false"); }
    function open() { render(); pop.classList.remove("hidden"); inp.setAttribute("aria-expanded", "true"); }
    function render() {
      var y = view[0], m = view[1];
      var first = new Date(y, m - 1, 1).getDay();
      var days = new Date(y, m, 0).getDate();
      var today = todayLocal();
      var head =
        '<div class="mb-1 flex items-center justify-between">' +
        '<button type="button" tabindex="-1" class="btn-ghost btn-xs" data-dc-prev aria-label="이전 달">‹</button>' +
        '<span class="text-sm font-medium">' + y + "년 " + m + "월</span>" +
        '<button type="button" tabindex="-1" class="btn-ghost btn-xs" data-dc-next aria-label="다음 달">›</button></div>';
      var wd = '<div class="grid grid-cols-7 text-center text-[11px] text-muted">' + WD.map(function (w) { return "<span>" + w + "</span>"; }).join("") + "</div>";
      var cells = "";
      for (var i = 0; i < first; i++) cells += "<span></span>";
      for (var d = 1; d <= days; d++) {
        var v = ymdOf(y, m, d);
        var cls = "rounded-md py-1 text-sm hover:bg-elevated";
        if (v === hid.value) cls += " bg-primary text-primary-fg hover:bg-primary";
        else if (v === cursor) cls += " ring-1 ring-primary";
        else if (v === today) cls += " font-bold text-primary";
        cells += '<button type="button" tabindex="-1" class="' + cls + '" data-dc-day="' + v + '">' + d + "</button>";
      }
      pop.innerHTML = head + wd + '<div class="mt-0.5 grid grid-cols-7 gap-0.5 text-center">' + cells + "</div>";
    }

    inp.addEventListener("focus", function () { inp.select(); open(); });
    inp.addEventListener("click", open);
    inp.addEventListener("blur", function () {
      setTimeout(function () { commit(parseDateText(inp.value, hid.value, anchor)); }, 120); // 클릭 선택이 먼저 처리되게
    });
    // blur의 120ms 지연 커밋은 폼 제출과 경합한다(타이핑 직후 저장을 누르면 옛 hidden 값으로 POST).
    // 제출 직전(capture) 동기 flush — change는 안 쏜다(제출이므로 미리보기 리스너 불필요, autosubmit 재귀도 방지).
    // required(세션 날짜)는 hidden이라 브라우저가 검증하지 않으므로 여기서 빈 값을 막는다(옛 native date의 필수 검증 복원).
    var ownForm = inp.form || wrap.closest("form");
    if (ownForm) ownForm.addEventListener("submit", function (e) {
      var v = parseDateText(inp.value, hid.value, anchor);
      if (v != null && v !== hid.value) hid.value = v;
      if (hid.hasAttribute("required") && !hid.value) {
        e.preventDefault();
        if (window.__toast) window.__toast((inp.getAttribute("aria-label") || "날짜") + "를 입력하세요.");
        inp.focus();
      }
    }, true);
    inp.addEventListener("input", function () {
      var v = parseDateText(inp.value, hid.value, anchor);
      if (v) { cursor = v; view = ymdParts(v); render(); } // 타이핑에 맞춰 달력이 따라감(확정은 Enter·blur)
    });
    inp.addEventListener("keydown", function (e) {
      if (e.isComposing || e.keyCode === 229) return; // 한글 IME 조합 중(함정 #18)
      var step = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" ? -7 : e.key === "ArrowDown" ? 7 : 0;
      if (step && pop.classList.contains("hidden")) open();
      if (step) {
        e.preventDefault();
        cursor = addDays(cursor || todayLocal(), step);
        view = ymdParts(cursor);
        inp.value = fmtDateCombo(cursor); // 이동한 날짜를 칸에도 미리보기(확정은 Enter — 안 그러면 Enter가 옛 텍스트를 다시 파싱)
        render();
        return;
      }
      if (e.key === "Enter") { e.preventDefault(); commit(parseDateText(inp.value, hid.value, anchor) || cursor); inp.blur(); }
      else if (e.key === "Escape") { close(); sync(); }
    });
    pop.addEventListener("mousedown", function (e) { e.preventDefault(); }); // 클릭 전 blur 방지(시간 콤보와 동일)
    pop.addEventListener("click", function (e) {
      var b = e.target.closest && e.target.closest("button");
      if (!b) return;
      if (b.hasAttribute("data-dc-prev") || b.hasAttribute("data-dc-next")) {
        var dir = b.hasAttribute("data-dc-prev") ? -1 : 1;
        var mm = view[1] + dir, yy = view[0];
        if (mm < 1) { mm = 12; yy--; } else if (mm > 12) { mm = 1; yy++; }
        view = [yy, mm, 1];
        render();
        return;
      }
      if (b.hasAttribute("data-dc-day")) commit(b.getAttribute("data-dc-day"));
    });
    wrap.__dcSet = function (v) { commit(v); }; // 프로그램적 날짜 세팅(초안 복원 등) — hidden+표시 동기
    sync();
  });
  }
  initDateCombos(document);
  window.__initDateCombos = initDateCombos; // 동적으로 삽입된 폼(행 복제 등)에서 호출
})();

// 세션 예약 폼: 세션 종류→녹음 종류 조건부 표시 + 시작 슬롯 가용성 + 소요시간 슬라이더(30분·최대 12시간, 1Pro/2Pro/직접입력 프리셋) + 예상 종료.
(function () {
  "use strict";
  // 추가 폼 + 각 세션 편집 폼이 모두 동일 인터랙션(그리드·슬라이더·가용성)을 갖도록 폼별로 초기화.
  // 접힌 편집 폼(<details>)은 처음 펼칠 때 1회 초기화 — 대량 목록에서 로드 시 전 폼을 즉시 초기화하던 비용(시간목록·콤보·슬라이더 등) 회피(2026-07-10 스케일 점검).
  Array.prototype.forEach.call(document.querySelectorAll("[data-session-form]"), function (form) {
    var det = form.closest("details");
    if (det && !det.open) {
      det.addEventListener("toggle", function onOpen() {
        if (det.open) { det.removeEventListener("toggle", onOpen); initSessionForm(form); }
      });
    } else {
      initSessionForm(form); // 이미 보이는 폼(추가 폼·서버가 펼쳐 렌더한 편집 폼)은 즉시
    }
  });

  function initSessionForm(form) {
  var dateInput = form.querySelector("[data-session-date]");
  var startInput = form.querySelector("[data-start-input]"); // 구글식 시작 시간 타이핑 박스(name=start_time, 2026-07-04 그리드 폐지)
  var endInput = form.querySelector("[data-end-input]"); // 종료 시간 박스(name=end_time) — 슬라이더와 양방향 동기
  var endDate = form.querySelector("[data-end-date]"); // 종료 날짜(자동 표시 — 자정 넘김이면 +1일, 저장 필드 아님)
  var allDay = form.querySelector("[data-all-day]"); // 종일 토글 — 운영시간 전체로 시작·소요 세팅
  var durationWrap = form.querySelector("[data-duration-wrap]"); // 소요 시간 헤딩+슬라이더 블록(종일 시 숨김)
  var slider = form.querySelector("[data-duration-slider]");
  var durLabel = form.querySelector("[data-duration-label]");
  var customInput = form.querySelector("[data-custom-hours]");
  var presets = form.querySelectorAll("[data-duration-preset]");
  var sessionTypeSel = form.querySelector('select[name="session_type"]');
  var roomSel = form.querySelector('select[name="room_id"]');
  var externalLoc = form.querySelector("[data-external-loc]"); // 외부 장소 주소 입력(장소=외부일 때만 노출)
  var showWhenRec = form.querySelectorAll('[data-show-when="rec"]');
  var conflictWarn = form.querySelector("[data-conflict-warn]");
  var overrideField = form.querySelector("[data-override-conflict]");
  var SLIDER_MAX = slider ? parseInt(slider.max, 10) || 960 : 960;
  var busy = []; // 그 날짜·그 룸의 점유 구간 [{start,end,label}] — /sessions/availability

  var durGroup = form.querySelector("[data-duration-group]");
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  // 대관 세션 판정 — 세션 종류 select의 data-rec-types(예: "녹음,촬영 대관") 참조. 1Pro 프리셋 노출 기준.
  function isRecType() {
    if (!sessionTypeSel) return false;
    var raw = sessionTypeSel.getAttribute("data-rec-types") || "녹음";
    return raw.split(",").indexOf(sessionTypeSel.value) !== -1;
  }
  // 1Pro 기준시간(분) = 예약 기본값의 기본 세션 시간(data-pro-default).
  function proDefaultMinutes() { return durGroup ? parseInt(durGroup.getAttribute("data-pro-default"), 10) || 0 : 0; }
  // 슬라이더 기본값 = 1Pro(기본 세션 시간). 사용자가 조정해 쓴다.
  function applyTypeDefault() {
    var def = proDefaultMinutes();
    if (def > 0) setDuration(def);
  }
  function currentStart() { return startInput ? startInput.value : ""; }
  // 시간 값 기록: 보이는 입력 + 제출용 hidden(data-time-hidden) 동시(보이는 입력은 nameless — 자동완성 차단).
  function syncTimeHidden(el) {
    if (!el || !el.closest) return;
    var w = el.closest("[data-time-combo]");
    var h = w && w.querySelector("[data-time-hidden]");
    if (h) h.value = el.value;
  }
  function writeTime(el, v) { if (el) { el.value = v; syncTimeHidden(el); } }
  function addMin(hhmm, mins) {
    var p = String(hhmm).split(":");
    if (p.length !== 2) return "";
    var t = (parseInt(p[0], 10) * 60 + parseInt(p[1], 10) + mins) % 1440;
    if (t < 0) t += 1440;
    return pad(Math.floor(t / 60)) + ":" + pad(t % 60);
  }
  function fmtHours(h) { return h % 1 === 0 ? String(h) : h.toFixed(1); }
  // 소요시간(분) 단일 진실원천 = curDur. custom_hours는 ≤960(16h)일 때만 미러 —
  // 초과(종일 23:59 등)는 hours를 비워 서버가 end_time을 그대로 쓰게(960 클램프 왜곡 방지).
  var curDur = (function () {
    var h = parseFloat(customInput && customInput.value);
    if (h > 0) return Math.round(h * 60);
    var sm = toMin(startInput && startInput.value), em = toMin(endInput && endInput.value);
    if (sm != null && em != null) { var d = em - sm; if (d <= 0) d += 1440; return d; } // 야간 포함(편집 초기값)
    return 0;
  })();
  function durationMinutes() { return curDur; }
  function fmtDuration(mins) {
    if (!(mins > 0)) return "설정 안 함";
    var hh = Math.floor(mins / 60), mm = mins % 60;
    return ((hh ? hh + "시간" : "") + (mm ? (hh ? " " : "") + mm + "분" : "")) || "0분";
  }
  // 한 값을 curDur·custom_hours·슬라이더·라벨에 일괄 반영(프리셋·종료 역산·초기화용).
  function setDuration(mins) {
    curDur = mins > 0 ? Math.min(Math.round(mins), 1439) : 0; // 1439=24h-1분(스키마 표현 한계)
    if (customInput) customInput.value = curDur > 0 && curDur <= SLIDER_MAX ? fmtHours(curDur / 60) : ""; // hidden 제출값(>16h=빈값 → 서버 end_time 경로)
    if (slider) slider.value = Math.min(curDur, SLIDER_MAX);
    refreshDuration();
  }
  function refreshDuration() {
    if (durLabel) durLabel.textContent = allDay && allDay.checked ? "종일" : fmtDuration(curDur);
    updatePreview();
  }
  // 시작(HH:MM) → 자정 기준 분. 무효면 null.
  function toMin(hhmm) {
    var p = String(hhmm || "").split(":");
    if (p.length !== 2) return null;
    var h = parseInt(p[0], 10), m = parseInt(p[1], 10);
    return isNaN(h) || isNaN(m) ? null : h * 60 + m;
  }
  // 선택한 시작+소요가 그 룸의 점유 구간과 겹치면 그 구간을 반환(없으면 null).
  // busy = 서버 busySessionRanges 결과([{start,end,label}] — 기준일 자정 절대 분축, 전날 야간분은 start 음수).
  // 서버의 겹침 차단과 같은 데이터·같은 반열린 비교라 경고와 차단이 어긋나지 않는다(2026-07-23).
  function overlapDetected() {
    var sMin = toMin(currentStart());
    if (sMin == null) return null;
    var dur = durationMinutes();
    var eMin = sMin + (dur > 0 ? dur : 30); // 소요 미설정이면 30분 블록으로 간주
    for (var i = 0; i < busy.length; i++) {
      if (sMin < busy[i].end && busy[i].start < eMin) return busy[i];
    }
    return null;
  }
  function updateConflictWarn() {
    if (!conflictWarn) return;
    var hit = (allDay && allDay.checked) ? null : overlapDetected(); // 종일은 시간 점유 없음 → 경고 없음
    conflictWarn.hidden = !hit;
    if (hit && hit.label) conflictWarn.textContent = "⚠ 같은 룸에 예약이 있습니다 — " + hit.label; // 어느 세션인지 명시
  }

  // 대관 세션일 때만 [data-show-when="rec"] 요소(1Pro 프리셋) 표시.
  function syncRecFields() {
    var isRec = isRecType();
    Array.prototype.forEach.call(showWhenRec, function (el) { el.hidden = !isRec; });
  }
  // 1Pro~4Pro 프리셋: 기본 세션 시간(proDefault)이 기준. 세션 종류·룸 예약과 무관하게 프리셋 클릭 가능(사용자 요청).
  function updateProAvailability() {
    var base = proDefaultMinutes();
    var off = !!(allDay && allDay.checked); // 종일이면 소요 개념이 없다 — 프리셋도 함께 잠근다.
    Array.prototype.forEach.call(presets, function (b) { b.disabled = off || base <= 0; });
    positionTicks();
  }
  // Pro 눈금을 슬라이더 값 위치에 맞춰 재배치: 1Pro=기본 세션 시간, 2Pro=×2….
  // 양 끝(0%/100%)은 잘리지 않게 정렬 기준(translateX)을 바꾼다. 서버 초기 렌더와 동일 규칙.
  function positionTicks() {
    // 모바일(<640px): 절대배치 안 함 — 인라인 위치 제거하고 정적 흐름(flex)으로 앞에서부터 정렬(사용자 요청).
    var desktop = !window.matchMedia || window.matchMedia("(min-width: 640px)").matches;
    var base = proDefaultMinutes();
    Array.prototype.forEach.call(presets, function (b) {
      if (!desktop) { b.style.left = ""; b.style.transform = ""; return; }
      if (!(base > 0)) return;
      var mult = parseInt(String(b.getAttribute("data-duration-preset") || "pro1").replace("pro", ""), 10) || 1;
      var pos = Math.min(100, (base * mult / SLIDER_MAX) * 100);
      var t = pos <= 5 ? "0" : pos >= 95 ? "-100%" : "-50%";
      b.style.left = pos + "%";
      b.style.transform = "translateX(" + t + ")";
    });
  }
  // YYYY-MM-DD에 일수 더하기(종료 날짜 자동 표시용).
  function addDays(ymd, days) {
    var t = new Date(String(ymd) + "T00:00:00"); // 로컬 자정 기준
    if (isNaN(t)) return ymd || "";
    t.setDate(t.getDate() + days);
    // toISOString은 UTC 변환이라 KST에서 하루 밀림 — 로컬 파트로 조립.
    var mm = t.getMonth() + 1, dd = t.getDate();
    return t.getFullYear() + "-" + (mm < 10 ? "0" : "") + mm + "-" + (dd < 10 ? "0" : "") + dd;
  }
  // 날짜 콤보의 값(hidden)은 포커스를 못 받으므로, 보이는 입력이 포커스면 '편집 중'으로 본다(자동 동기가 덮지 않게).
  function isEditing(el) { return document.activeElement === el || (el && el.__dcInput && document.activeElement === el.__dcInput); }
  function updatePreview() {
    // 종일: 시간·종료날짜 자동 동기 안 함 — 종료 날짜는 사용자가 지정한 다일(예: 2/5~2/9) 값을 그대로 보존.
    if (allDay && allDay.checked) { updateConflictWarn(); return; }
    var start = currentStart();
    var mins = durationMinutes();
    var sMin = toMin(start);
    // 종료 박스·종료 날짜 자동 동기(구글식): 시작+소요 → 종료. 자정 넘김이면 종료 날짜 +1일. 사용자가 편집 중인 칸은 덮지 않음.
    if (endInput && sMin != null && mins > 0 && document.activeElement !== endInput) writeTime(endInput, addMin(start, mins));
    if (endDate && dateInput && !isEditing(endDate)) {
      endDate.value = sMin != null && mins > 0 && sMin + mins >= 1440 ? addDays(dateInput.value, 1) : dateInput.value || "";
      if (endDate.__dcSync) endDate.__dcSync(); // 날짜 콤보: hidden을 코드로 바꿨으면 보이는 표시도 갱신
    }
    updateConflictWarn();
  }
  function refreshAvailability() {
    if (!dateInput || !dateInput.value) return;
    // 편집 폼은 자기 세션을 exclude(자기 일정을 충돌로 보지 않음)하고, 선택한 룸으로 범위를 좁혀 조회(같은 룸만 충돌).
    // 둘 다 없으면(추가 폼·룸 미선택) 파라미터를 생략해 기존 동작 유지.
    var url = "/sessions/availability?date=" + encodeURIComponent(dateInput.value);
    var sid = form.getAttribute("data-session-id");
    if (sid) url += "&exclude=" + encodeURIComponent(sid);
    // 룸은 항상 보낸다 — 빈 값('룸 미지정')도 room_id NULL(=IFNULL 0)이라는 실제 선택이고, 서버 판정도 그 축을 쓴다.
    url += "&room=" + encodeURIComponent(roomSel ? roomSel.value : "");
    fetch(url, { headers: { Accept: "application/json" }, credentials: "same-origin" })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) {
        if (!data || !data.busy) return;
        busy = data.busy;
        updatePreview();
      })
      .catch(function () {});
  }

  // 장소 = 외부 장소(선택 옵션 data-external=1)면 주소 입력 노출. 초기 + 변경 시 반영.
  function syncExternalLoc() {
    if (!externalLoc || !roomSel) return;
    var opt = roomSel.options[roomSel.selectedIndex];
    externalLoc.hidden = !(opt && opt.getAttribute("data-external") === "1");
  }
  if (roomSel) roomSel.addEventListener("change", syncExternalLoc);
  syncExternalLoc();
  if (dateInput) dateInput.addEventListener("change", function () { refreshAvailability(); updatePreview(); });

  // 종료 날짜 직접 편집(구글식): 시작 날짜와의 일수 차 + 종료 시각으로 소요 역산(<24h만 표현 가능 — 밖이면 자동 보정).
  if (endDate) endDate.addEventListener("change", function () {
    var sMin = toMin(currentStart()), eMin = toMin(endInput ? endInput.value : "");
    if (sMin == null || eMin == null || !dateInput || !dateInput.value || !endDate.value) return updatePreview();
    var dayDiff = Math.round((new Date(endDate.value + "T00:00:00") - new Date(dateInput.value + "T00:00:00")) / 86400000);
    var dur = dayDiff * 1440 + eMin - sMin;
    if (dur > 0 && dur < 1440) setDuration(dur);
    else updatePreview(); // 표현 불가(0 이하·24h 이상) → canonical로 되돌림
  });
  if (roomSel) roomSel.addEventListener("change", refreshAvailability); // 룸 변경 시 해당 룸 기준으로 가용성 재조회(날짜 변경과 동일)
  // 세션 종류 변경: 프리셋 노출 갱신. 소요는 이미 잡혀 있으면(사용자 시간 흐름) 건드리지 않고, 미설정일 때만 기본값 채움.
  if (sessionTypeSel) sessionTypeSel.addEventListener("change", function () { syncRecFields(); updateProAvailability(); if (durationMinutes() === 0) applyTypeDefault(); });
  // 슬라이더 드래그(30분 단위) → curDur.
  if (slider) slider.addEventListener("input", function () { setDuration(parseInt(slider.value, 10) || 0); });
  // 1~4Pro 프리셋 → 기준시간(1Pro)×N으로 슬라이더·직접입력 채움("pro3"→base×3).
  // 버튼 클릭이 custom_hours(hidden)를 직접 대입할 뿐 input/change를 안 쏘므로, dirty-form 감시(문서 위임
  // input/change, recOf가 e.target.form으로 매칭)가 못 보고 세션 저장 버튼이 안 켜진다 — customInput에
  // change를 쏴 동기화(<form> 자체엔 .form 프로퍼티가 없어 recOf가 못 찾으므로 폼이 아니라 필드에 쏜다).
  Array.prototype.forEach.call(presets, function (b) {
    b.addEventListener("click", function () {
      var base = proDefaultMinutes();
      if (base <= 0) return;
      var mult = parseInt(String(b.getAttribute("data-duration-preset") || "pro1").replace("pro", ""), 10) || 1;
      setDuration(base * mult);
      if (customInput) customInput.dispatchEvent(new Event("change", { bubbles: true }));
    });
  });
  window.addEventListener("resize", positionTicks); // 모바일↔데스크톱 전환 시 Pro 눈금 재배치(모바일=흐름·데스크톱=위치정렬)
  // 시간 박스 공용: 숫자만 받아 HH:MM 자동 포맷("1425"→"14:25").
  function attachTimeFormat(el, onValid) {
    if (!el) return;
    el.addEventListener("input", function () {
      var digits = el.value.replace(/[^0-9]/g, "").slice(0, 4);
      el.value = digits.length >= 3 ? digits.slice(0, 2) + ":" + digits.slice(2) : digits;
      syncTimeHidden(el); // 제출용 hidden 동기화(보이는 입력은 nameless)
      if (onValid && toMin(el.value) != null) onValid();
      updatePreview();
    });
  }
  // 시간 콤보([data-time-combo]): 포커스 시 전체선택 + 30분 단위 목록(현재 값 근처로 스크롤), 선택=클릭.
  Array.prototype.forEach.call(form.querySelectorAll("[data-time-combo]"), function (wrap) {
    var inp = wrap.querySelector('input[type="text"]'); // 첫 input은 제출용 hidden — 보이는 텍스트 입력을 잡는다
    var pop = wrap.querySelector("[data-time-pop]");
    if (!inp || !pop) return;
    // 30분 단위 목록(00:00~23:30)은 여기서 생성 — 서버가 폼마다 96개 버튼을 렌더하면 세션 목록 HTML이 불어(스케일 점검) 빈 pop만 렌더한다.
    if (!pop.firstElementChild) {
      var timeHtml = "";
      for (var ti = 0; ti < 48; ti++) {
        var th = Math.floor(ti / 2);
        var tt = (th < 10 ? "0" + th : "" + th) + ":" + (ti % 2 ? "30" : "00");
        timeHtml += '<button type="button" tabindex="-1" class="block w-full px-3 py-1.5 text-center text-sm tabular hover:bg-elevated active:bg-elevated" data-time-opt="' + tt + '">' + tt + "</button>";
      }
      pop.innerHTML = timeHtml;
    }
    function openPop() {
      if (inp.readOnly) return;
      pop.classList.remove("hidden");
      var cur = toMin(inp.value);
      if (cur != null) {
        var near = pop.querySelector('[data-time-opt="' + (inp.value.length === 5 ? inp.value : "") + '"]');
        if (!near) { // 30분 격자 밖 값 → 가장 가까운 슬롯
          var slot = Math.round(cur / 30) * 30 % 1440;
          near = pop.querySelector('[data-time-opt="' + addMin("00:00", slot) + '"]');
        }
        // 미리 작성된 시간이 목록 최상단에 오게 — **팝업 안에서만** 스크롤한다.
        // ⚠️ scrollIntoView는 스크롤 컨테이너뿐 아니라 window까지 함께 움직여, 늦은 시각(18:00 등)을 고르면
        //    페이지가 통째로 아래로 튀었다(2026-07-14 사용자 리포트). pop이 absolute라 자식의 offsetParent = pop.
        if (near) pop.scrollTop = near.offsetTop;
      }
    }
    function closePop() { pop.classList.add("hidden"); }
    // 칸을 떠날 때 부족한 자리를 채워 확정한다(2026-08-03 사용자 요청 — 네 자리를 다 쳐야 시간이 잡히던 것):
    //   "9"→09:00 · "12"→12:00 · "123"→12:30 · "1230"→12:30.
    // 세 자리는 **분을 왼쪽 정렬**한다 — 타이핑 중 표시가 "12:3"(HH:M의 중간 상태)이라 다음 타이가 분의 1의 자리이기 때문.
    //   12시 3분은 "1203"으로 친다. 시(25 등)·분(75 등)이 범위를 벗어나면 손대지 않는다(서버 검증에 맡김 — 기존 동작).
    // 타이핑 중(input)이 아니라 떠날 때 하는 이유: 즉시 채우면 "12"가 그 자리에서 12:00이 돼 "1230"을 칠 수 없다.
    function completeTime() {
      var digits = inp.value.replace(/[^0-9]/g, "").slice(0, 4);
      if (!digits.length || digits.length === 4) return; // 빈 칸은 지운 의도 그대로, 네 자리는 이미 완전
      var h = digits.length <= 2 ? digits : digits.slice(0, 2);
      var m = digits.length <= 2 ? "00" : digits.slice(2);
      h = h.length < 2 ? "0" + h : h;
      m = m.length < 2 ? m + "0" : m; // 분은 왼쪽 정렬("3"→30분)
      if (parseInt(h, 10) > 23 || parseInt(m, 10) > 59) return;
      inp.value = h + ":" + m;
      inp.dispatchEvent(new Event("input", { bubbles: true })); // hidden 동기·소요 역산 파이프라인 재사용(목록 클릭과 동일 경로)
    }
    inp.addEventListener("focus", function () { inp.select(); openPop(); }); // 전체선택 → 타이핑만으로 교체
    inp.addEventListener("click", openPop);
    inp.addEventListener("blur", function () { completeTime(); closePop(); });
    // 포커스 시 전체선택이라 그대로 끌면 그 텍스트가 드래그돼 다른 칸에 떨어진다(2026-08-03 사용자 리포트).
    // dragstart만 막으면 '끌어 옮기기'는 사라지고 드래그로 범위를 고르는 것은 그대로 된다.
    inp.addEventListener("dragstart", function (e) { e.preventDefault(); });
    pop.addEventListener("mousedown", function (e) { e.preventDefault(); }); // 클릭 전 blur 방지
    pop.addEventListener("click", function (e) {
      var b = e.target.closest && e.target.closest("[data-time-opt]");
      if (!b) return;
      inp.value = b.getAttribute("data-time-opt");
      inp.dispatchEvent(new Event("input", { bubbles: true })); // 콜론 포맷·역산 파이프라인 재사용
      closePop();
      inp.blur();
    });
    inp.addEventListener("keydown", function (e) {
      if (e.isComposing || e.keyCode === 229) return; // IME 조합 중 무시(함정 #18)
      if (e.key === "Escape") closePop();
      else if (e.key === "Enter") {
        completeTime(); // 목록이 닫힌 채 Enter로 제출되는 경로에서도 부족한 자리를 채워 보낸다
        if (!pop.classList.contains("hidden")) { e.preventDefault(); closePop(); } // 목록 열린 채 Enter=닫기(폼 오제출 방지)
      }
    });
  });
  attachTimeFormat(startInput); // 시작 변경 → 소요 유지, 종료 자동 재계산(updatePreview)
  // 종료 입력 → 소요 역산(자정 넘김 = 종료<시작이면 +24h). 슬라이더·직접입력과 양방향 동기.
  attachTimeFormat(endInput, function () {
    var sMin = toMin(currentStart()), eMin = toMin(endInput.value);
    if (sMin == null || eMin == null) return;
    var diff = eMin - sMin;
    if (diff <= 0) diff += 1440; // 야간(자정 넘김)
    setDuration(diff);
  });
  // 종일 = 구글/애플 캘린더와 동일 개념(하루 종일 · 시간 없음, 운영시간 무관 — 2026-07-04 재정정).
  // 서버가 all_day=1이면 start/end를 NULL로 저장(시간 미보유). JS는 UI만: 시간 박스·종료 날짜·소요 블록 숨김.
  // 체크박스(name="all_day")가 제출 소스라 시간값은 건드리지 않는다(해제 시 원래 시간 그대로 보존).
  function applyAllDay(on) {
    // 종일이면 시간(콤보)은 숨기고 소요 블록은 **비활성**으로 둔다(2026-07-29 사용자 요청 — 라벨이 '종일'로
    // 바뀌어 맥락이 남고, 만질 수 없으니 서버가 시간을 무시한다는 사실과 화면이 일치한다).
    // ⚠️durationWrap을 hidden으로 감추지 않는다 — 예전에 세션 종류 판정이 같은 요소의 hidden을 덮어써
    // 종일 세션을 열면 슬라이더가 그대로 보였다(실제 발생). disabled는 속성이 겹치지 않는다.
    // 날짜 2개(시작·종료)는 남긴다 — 다일 종일(예: 2/5~2/9)을 지정할 수 있어야 하므로.
    Array.prototype.forEach.call(form.querySelectorAll("[data-time-combo]"), function (w) { w.hidden = on; });
    syncDurationEnabled();
    if (durLabel) durLabel.textContent = on ? "종일" : fmtDuration(curDur);
    if (on) updateConflictWarn(); // 시간 없음 → 겹침 경고 해제
  }
  /** 소요 슬라이더·프리셋 활성 여부 — 종일이면 끈다. 다른 규칙(세션 종류)은 hidden을 쓰므로 서로 간섭 없음. */
  function syncDurationEnabled() {
    var off = !!(allDay && allDay.checked);
    if (slider) slider.disabled = off;
    if (durationWrap) durationWrap.classList.toggle("opacity-50", off);
    updateProAvailability();
  }
  if (allDay) allDay.addEventListener("change", function () { applyAllDay(allDay.checked); });
  // 편집 진입 시 서버가 체크(all_day 세션)해 뒀으면 UI 반영.
  if (allDay && allDay.checked) applyAllDay(true);
  // 겹침이 감지되면 제출 직전 확인 → 승인 시 override_conflict=1로 그대로 등록(서버가 겹침 허용). 취소면 제출 중단.
  // ⚠️ override는 서버의 같은 룸 검사를 통째로 끄므로, 이 확인창이 뜨는 조건은 서버가 실제로 막는 조건과
  //    정확히 같아야 한다(거짓 경고에 길들여지면 진짜 이중 예약을 눌러서 통과시킨다 — 2026-07-23 평가).
  form.addEventListener("submit", function (e) {
    if (!overrideField || overrideField.matches(":disabled")) return; // 입력 상자에서 작업을 고른 상태
    var hit = (allDay && allDay.checked) ? null : overlapDetected();
    if (hit) {
      if (!window.confirm("이미 예약이 있습니다 — " + (hit.label || "같은 룸 일정") + "\n\n그래도 등록할까요?")) {
        e.preventDefault();
        return;
      }
      overrideField.value = "1";
    } else {
      overrideField.value = "";
    }
  });

  updateProAvailability();
  syncRecFields();
  // 새 작성(생성 폼: data-session-id 없음)이면 시작=지금 기준 다음 30분 슬롯 프리필(브라우저 로컬 시간 — 서버 TZ 무관).
  if (!form.getAttribute("data-session-id") && startInput && !startInput.value && !(allDay && allDay.checked)) {
    var nowT = new Date();
    var slot = (Math.ceil((nowT.getHours() * 60 + nowT.getMinutes()) / 30) * 30) % 1440;
    writeTime(startInput, addMin("00:00", slot));
  }
  if (durationMinutes() === 0) applyTypeDefault(); // 새 세션(소요 미설정)이면 1Pro(단가 기준시간, 없으면 스튜디오 기본) → 종료 자동 채움(편집=저장값 유지)
  refreshDuration();
  refreshAvailability();
  }
})();

// 저장 플래시 배너([data-flash]): URL에서 flash 파라미터 제거 + 2.5초 후 페이드아웃.
(function () {
  "use strict";
  var flash = document.querySelector("[data-flash]");
  if (!flash) return;
  try {
    if (window.history && window.history.replaceState) {
      var url = new URL(window.location.href);
      // flash(키형) + notice/notice_warn(자유 문구형: 동기화 결과 등) 모두 URL에서 제거(새로고침 시 배너 잔존 방지).
      var changed = false;
      ["flash", "notice", "notice_warn", "made"].forEach(function (k) {
        if (url.searchParams.has(k)) { url.searchParams.delete(k); changed = true; }
      });
      if (changed) window.history.replaceState(null, "", url.pathname + url.search + url.hash);
    }
  } catch (err) {}
  setTimeout(function () {
    flash.style.transition = "opacity .4s";
    flash.style.opacity = "0";
    setTimeout(function () {
      if (flash.parentNode) flash.parentNode.removeChild(flash);
    }, 400);
  }, 2500);
})();

// 금액 입력 천단위 콤마: 표시용 콤마 + 제출 시 순수 숫자 복원(서버는 정수 '원'). 표시 텍스트는 formatKRW가 담당.
(function () {
  "use strict";
  // 천단위 콤마 대상 금액칸: 청구 총액·입금·할인, 작업 금액(unit_price), 외주 지급단가, 장비 매입가, 청구서 작성 줄.
  var MONEY = /^(unit_price|amount|paid_amount|discount_amount|worker_rate|engineer_rates|purchase_price|line_amount)$/; // line_amount = 청구서 작성 줄(개편 3단계)
  function fmt(v) {
    var d = String(v == null ? "" : v).replace(/[^\d]/g, "");
    return d ? Number(d).toLocaleString("en-US") : "";
  }
  function isMoney(el) {
    return el && el.tagName === "INPUT" && el.type !== "hidden" && MONEY.test(el.name || "");
  }
  Array.prototype.forEach.call(document.querySelectorAll("input"), function (el) {
    if (isMoney(el) && el.value) el.value = fmt(el.value);
  });
  document.addEventListener("input", function (e) {
    var el = e.target;
    if (!isMoney(el)) return;
    // 캐럿 위치 보존: 콤마 재포맷 후 커서가 끝으로 튀지 않게, 커서 앞 '숫자 개수'를 세어 재포맷 후 같은 숫자 위치로 복원.
    // (예: 1,800,000에서 8을 지우면 커서가 그 자리에 남아 5를 그 자리에 넣을 수 있음 — 끝으로 점프 방지.)
    var caret = el.selectionStart === el.selectionEnd ? el.selectionStart : null;
    var digitsBefore = caret == null ? -1 : el.value.slice(0, caret).replace(/[^\d]/g, "").length;
    el.value = fmt(el.value);
    if (digitsBefore >= 0) {
      var pos = 0, seen = 0;
      if (digitsBefore > 0) {
        pos = el.value.length;
        for (var i = 0; i < el.value.length; i++) {
          if (/\d/.test(el.value.charAt(i))) { seen++; if (seen >= digitsBefore) { pos = i + 1; break; } }
        }
      }
      try { el.setSelectionRange(pos, pos); } catch (err) {}
    }
  });
  // 금액칸 포커스 시 전체선택(타이핑=금액 새로 입력). 단 ①이미 포커스된 칸을 다시 클릭(특정 숫자 편집)하거나
  // ②드래그로 범위를 고르면 존중한다 — 포커스를 '얻는' 클릭(드래그 없이)·키보드(Tab) 포커스에서만 전체선택.
  var mdEl = null, mdFocusing = false;
  document.addEventListener("mousedown", function (e) {
    if (isMoney(e.target)) { mdEl = e.target; mdFocusing = document.activeElement !== e.target; }
    else mdEl = null;
  });
  document.addEventListener("focusin", function (e) {
    if (isMoney(e.target) && e.target !== mdEl) { try { e.target.select(); } catch (err) {} } // 키보드/Tab 포커스(직전 mousedown 없음)
  });
  document.addEventListener("mouseup", function (e) {
    var el = mdEl, focusing = mdFocusing; mdEl = null; mdFocusing = false;
    if (el && focusing && e.target === el && el.selectionStart === el.selectionEnd) { try { el.select(); } catch (err) {} } // 포커스용 클릭·드래그 없음 → 전체선택
  });
  // 제출 직전 콤마 제거(capture 단계에서 먼저 정리; 서버 parseWon도 방어하지만 amount 등 안전).
  document.addEventListener("submit", function (e) {
    if (!e.target || !e.target.querySelectorAll) return;
    if (e.submitter && e.submitter.getAttribute("formtarget") === "_blank") return; // 미리보기 PDF(새 탭) 제출은 현재 폼값을 건드리지 않음(콤마 유지)
    Array.prototype.forEach.call(e.target.querySelectorAll("input"), function (el) {
      if (isMoney(el)) el.value = String(el.value).replace(/[^\d]/g, "");
    });
  }, true);
})();

// 경고 모달([data-modal]): '확인'(data-modal-close)으로 닫고 URL의 error 파라미터를 제거.
(function () {
  "use strict";
  document.addEventListener("click", function (e) {
    var btn = e.target.closest && e.target.closest("[data-modal-close]");
    if (!btn) return;
    var modal = btn.closest("[data-modal]");
    if (modal && modal.parentNode) modal.parentNode.removeChild(modal);
    try {
      var url = new URL(window.location.href);
      if (url.searchParams.has("error")) {
        url.searchParams.delete("error");
        window.history.replaceState(null, "", url.pathname + url.search + url.hash);
      }
    } catch (err) {}
  });
})();

// 캘린더 세션 팝오버([data-session-card], 2026-07-11): 칩 클릭 → GET .../card 조각을 띄운다.
// **위치 = 클릭한 칩 옆**(구글 캘린더식, 2026-07-20 사용자 요청 — 이전엔 어두운 배경 + 화면 가운데).
// 일정 취소는 조각 안 폼 POST(리로드) — 서베이(캘린더)에서 안 떠나고 처리. 무JS면 링크 폴백(프로젝트 세션 탭).
(function () {
  "use strict";
  var GAP = 8;   // 칩과 팝오버 사이 간격
  var EDGE = 8;  // 화면 가장자리 최소 여백

  function clamp(v, lo, hi) { return Math.max(lo, Math.min(v, hi)); }

  /**
   * 칩 옆에 붙인다 — 오른쪽 우선, 안 들어가면 왼쪽, 그것도 안 되면 화면 안으로 밀어넣는다.
   * 세로는 칩 중앙에 맞추되 위아래로 잘리지 않게 가둔다. 서버가 좌표를 못 넣으므로(CSP) 여기서 계산한다.
   */
  function place(pop, anchor) {
    var vw = window.innerWidth, vh = window.innerHeight;
    var w = pop.offsetWidth, h = pop.offsetHeight;
    // 좁은 화면은 칩 옆에 붙일 가로 여백 자체가 없다 → 가운데(이전 동작)로 되돌린다.
    if (vw < 640) {
      pop.style.left = clamp((vw - w) / 2, EDGE, Math.max(EDGE, vw - w - EDGE)) + "px";
      pop.style.top = clamp((vh - h) / 2, EDGE, Math.max(EDGE, vh - h - EDGE)) + "px";
      return;
    }
    var r = anchor.getBoundingClientRect();
    var left = r.right + GAP;
    if (left + w > vw - EDGE) left = r.left - GAP - w;     // 오른쪽에 안 들어가면 왼쪽으로
    left = clamp(left, EDGE, Math.max(EDGE, vw - w - EDGE)); // 양쪽 다 빠듯하면 화면 안으로
    var top = r.top + r.height / 2 - h / 2;                  // 칩 중앙 기준
    pop.style.left = Math.round(left) + "px";
    pop.style.top = Math.round(clamp(top, EDGE, Math.max(EDGE, vh - h - EDGE))) + "px";
  }

  // 열려 있는 팝오버는 **하나뿐**이다 — 다른 칩을 누르면 닫고 새로 연다(구글 캘린더처럼 연달아 훑어볼 수 있게).
  var open = null; // { modal, anchor }

  function close() {
    if (!open) return;
    var anchor = open.anchor; // 닫으면 열었던 칩으로 포커스 복귀(키보드 사용자가 캘린더 처음으로 튕기지 않게)
    if (open.modal.parentNode) open.modal.parentNode.removeChild(open.modal);
    open = null;
    try { if (anchor && anchor.focus) anchor.focus(); } catch (_e) {}
  }

  function reposition() {
    if (!open) return;
    var pop = open.modal.querySelector("[data-session-pop]");
    if (pop) place(pop, open.anchor);
  }

  // 함정 #25: click의 target은 mousedown·mouseup의 공통 조상이라, 팝오버 안에서 텍스트를 드래그해
  // 바깥에서 손을 떼면 target이 팝오버 밖이 돼 '바깥 클릭'으로 오인된다 → 시작 지점도 함께 본다.
  var mdInsidePop = false;
  document.addEventListener("mousedown", function (e) {
    mdInsidePop = Boolean(e.target.closest && e.target.closest("[data-session-pop]"));
  });

  document.addEventListener("click", function (e) {
    var el = e.target.closest && e.target.closest("[data-session-card]");
    if (!el) {
      // 바깥 클릭 닫기 — 레이어가 클릭을 통과시키므로(pointer-events-none) 여기서 판정한다.
      // 팝오버 **안**에서 눌렀거나 시작한 건 제외(폼·링크·드래그가 살아 있어야 한다). ✕는 아래에서 따로 닫는다.
      if (open && !mdInsidePop && !(e.target.closest && e.target.closest("[data-session-pop]"))) close();
      return;
    }
    e.preventDefault();
    var url = el.getAttribute("data-session-card");
    if (!url) return;
    close(); // 이전 팝오버를 먼저 치운다 — 두 개가 겹쳐 뜨지 않게
    fetch(url, { headers: { "X-Requested-With": "fetch" } })
      .then(function (r) { return r.ok ? r.text() : null; })
      .then(function (html) {
        if (!html) return;
        var wrap = document.createElement("div");
        wrap.innerHTML = html;
        var modal = wrap.firstElementChild;
        if (!modal) return;
        close(); // fetch 사이에 다른 칩을 눌렀을 수 있다(응답 순서 역전 방지)
        var pop = modal.querySelector("[data-session-pop]");
        // 재는 동안 안 보이게 — 안 그러면 (0,0)에 한 프레임 그려졌다 제자리로 튄다.
        if (pop) pop.style.visibility = "hidden";
        document.body.appendChild(modal);
        open = { modal: modal, anchor: el };
        if (pop) { place(pop, el); pop.style.visibility = ""; try { pop.focus(); } catch (_e) {} } // 포커스를 옮겨야 키보드로 [일정 취소]에 닿는다
        // ✕ — 공용 [data-modal] 핸들러는 이 팝오버에 안 붙는다(스크롤 잠금을 피하려 data-modal을 뗐다).
        var x = modal.querySelector("[data-modal-close]");
        if (x) x.addEventListener("click", close);
      })
      .catch(function () {});
  });

  document.addEventListener("keydown", function (e) {
    if (e.isComposing || e.keyCode === 229) return; // 한글 조합 취소 Escape가 팝오버까지 닫지 않게(함정 #18)
    if (e.key === "Escape") close();
  });
  // 배경이 얼지 않으므로(스크롤 잠금 없음) 스크롤·리사이즈로 칩이 움직이면 팝오버도 따라가야 한다.
  window.addEventListener("resize", reposition);
  window.addEventListener("scroll", reposition, true);
  // /new 저장 후 복귀(?open=) — 방금 만든 세션 칩을 한 번 눌러 팝오버를 연다(서버가 data-auto-open 표시).
  var auto = document.querySelector("[data-session-card][data-auto-open]");
  if (auto) auto.click();
})();

// (옛 프로젝트 청구 생성 폼의 할인·0원 확인·금액 즉시 저장·임시저장 스크립트는 개편 3단계에서 제거 — 청구서 작성은 [data-compose-form].)

// 사업자등록번호 입력칸([name="biz_no"]): 숫자만 입력해도 ###-##-##### 서식 자동 삽입.
(function () {
  "use strict";
  function fmt(v) {
    var d = String(v).replace(/\D/g, "").slice(0, 10);
    if (d.length < 4) return d;
    if (d.length < 6) return d.slice(0, 3) + "-" + d.slice(3);
    return d.slice(0, 3) + "-" + d.slice(3, 5) + "-" + d.slice(5);
  }
  document.addEventListener("input", function (e) {
    if (e.target && e.target.name === "biz_no") e.target.value = fmt(e.target.value);
  });
  Array.prototype.forEach.call(document.querySelectorAll('input[name="biz_no"]'), function (el) { if (el.value) el.value = fmt(el.value); });
})();

// 전화 입력칸 자동 서식(휴대전화 양식): 숫자만 입력해도 010-####-#### 하이픈 자동 삽입(서버 formatPhone과 일치).
// 02(서울) 지역번호는 02-###-####/02-####-####, 그 외 3자리 국번은 ###-###-####(10자리)·###-####-####(11자리).
// 대상 = name="phone"(연락처·클라이언트·외주·하우스) + studio_tel(스튜디오 연락처) + 모달(data-pc-phone·data-am-phone).
(function () {
  "use strict";
  function isPhoneField(el) {
    return el && el.tagName === "INPUT" && el.type !== "hidden" &&
      (el.name === "phone" || el.name === "studio_tel" || el.hasAttribute("data-pc-phone") || el.hasAttribute("data-am-phone"));
  }
  function fmtPhone(v) {
    var d = String(v).replace(/\D/g, "");
    if (d.indexOf("02") === 0) { // 서울 지역번호(2자리 국번)
      d = d.slice(0, 10);
      if (d.length <= 2) return d;
      if (d.length <= 5) return d.slice(0, 2) + "-" + d.slice(2);
      if (d.length <= 9) return d.slice(0, 2) + "-" + d.slice(2, d.length - 4) + "-" + d.slice(d.length - 4);
      return d.slice(0, 2) + "-" + d.slice(2, 6) + "-" + d.slice(6);
    }
    d = d.slice(0, 11); // 휴대폰/그 외(3자리 국번)
    if (d.length < 4) return d;
    if (d.length === 8) return d.slice(0, 4) + "-" + d.slice(4); // 8자리: ####-#### 국번 없는 대표번호(1544-1234 등, 서버 formatPhone과 일치)
    if (d.length < 7) return d.slice(0, 3) + "-" + d.slice(3);
    if (d.length <= 10) return d.slice(0, 3) + "-" + d.slice(3, 6) + "-" + d.slice(6); // 10자리: 3-3-4
    return d.slice(0, 3) + "-" + d.slice(3, 7) + "-" + d.slice(7); // 11자리: 3-4-4
  }
  document.addEventListener("input", function (e) {
    if (isPhoneField(e.target)) e.target.value = fmtPhone(e.target.value);
  });
  Array.prototype.forEach.call(document.querySelectorAll('input[name="phone"],input[name="studio_tel"],input[data-pc-phone],input[data-am-phone]'), function (el) { if (el.value) el.value = fmtPhone(el.value); });
})();

// 소속 그룹 콤보([data-group-combo], 2026-07-05 — 아티스트 폼): 타이핑=기존 그룹 검색, 빈 입력=[＋새 그룹 등록].
// 값은 hidden(group_id, party id) 제출. '새 등록'=그룹명만 입력하는 간이 모달(fetch POST /clients type=group,
// companyCombo와 같은 엔드포인트·같은 JSON 응답 패턴 재사용). 그룹 선택 시 그 그룹의 소속사(agency)로 같은 폼의
// 소속사 companyCombo를 자동 채운다(그룹 소속사가 있을 때만 — 이전 <select> 동작과 동일, 이후 개별 변경 가능).
(function () {
  "use strict";
  Array.prototype.forEach.call(document.querySelectorAll("[data-group-combo]"), function (root) {
    var input = root.querySelector("[data-gc-input]");
    var hid = root.querySelector("[data-gc-hidden]");
    var pop = root.querySelector("[data-gc-pop]");
    var dataEl = root.querySelector("[data-gc-options]");
    var modal = root.querySelector("[data-gc-modal]");
    if (!input || !hid || !pop || !dataEl) return;
    var opts = [];
    try { opts = JSON.parse(dataEl.textContent || "[]"); } catch (e) { opts = []; }
    document.addEventListener("party-created", function (e) { // 함정 #20 — 다른 콤보에서 만든 새 그룹도 즉시 검색
      var p = e.detail; if (!p || p.kind !== "group") return;
      if (opts.some(function (o) { return String(o.id) === String(p.id); })) return;
      opts.push({ id: p.id, name: p.name, agency: p.agency || "" });
    });
    var view = [];
    var rowCls = "flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-elevated";
    function hide() { pop.classList.add("hidden"); input.setAttribute("aria-expanded", "false"); }
    function show() { pop.classList.remove("hidden"); input.setAttribute("aria-expanded", "true"); }
    function fillAgency(agName) {
      if (!agName) return;
      var form = root.closest("form");
      var combo = form && form.querySelector("[data-company-combo]");
      if (!combo) return;
      var cHid = combo.querySelector("[data-cc-hidden]"), cVis = combo.querySelector("[data-cc-input]");
      if (cVis) cVis.value = agName;
      if (cHid) { cHid.value = agName; cHid.dispatchEvent(new Event("change", { bubbles: true })); } // dirty 반영
      if (combo.__ccOpts && !combo.__ccOpts.some(function (o) { return String(o.name) === agName; })) combo.__ccOpts.push({ name: agName, sub: "" });
    }
    function pick(o) {
      input.value = o.name; hid.value = o.id; hid.dispatchEvent(new Event("change", { bubbles: true }));
      fillAgency(o.agency); hide();
    }
    function newRow(nm) {
      var label = nm ? "'" + esc(nm) + "'(으)로 새 그룹 등록" : "새 그룹 등록";
      return '<button type="button" class="' + rowCls + ' text-primary" data-new="1"><span class="truncate">＋ ' + label + '</span><span class="shrink-0 text-xs text-muted">새로 등록</span></button>';
    }
    function render() {
      var q = input.value.trim().toLowerCase();
      view = (q ? comboRankSort(opts, q, function (o) { return [o.name]; }) : opts).slice(0, 12); // 정확 일치 우선(공용 랭킹)
      var html = view.map(function (o, i) { return '<button type="button" class="' + rowCls + '" data-idx="' + i + '"><span class="truncate text-fg">' + esc(o.name) + '</span></button>'; }).join("");
      if (q && !view.some(function (o) { return String(o.name).toLowerCase() === q; })) html += newRow(input.value.trim());
      else if (!q) html += newRow("");
      pop.innerHTML = html; show();
    }
    input.addEventListener("focus", render);
    input.addEventListener("input", function () { hid.value = ""; render(); }); // 타이핑 중엔 연결 해제(정확 일치 시 blur에서 복구)
    input.addEventListener("blur", function () {
      setTimeout(function () {
        var v = input.value.trim();
        var match = opts.filter(function (o) { return String(o.name) === v; })[0];
        hid.value = match ? match.id : "";
        hide();
      }, 150);
    });
    pop.addEventListener("mousedown", function (e) { e.preventDefault(); }); // blur보다 먼저 pick(터치 표준 패턴)
    pop.addEventListener("click", function (e) {
      var b = e.target.closest && e.target.closest("button"); if (!b) return;
      if (b.hasAttribute("data-idx")) pick(view[Number(b.getAttribute("data-idx"))]);
      else if (b.hasAttribute("data-new")) openModal();
    });
    input.addEventListener("keydown", function (e) { if (e.isComposing || e.keyCode === 229) return; if (e.key === "Escape") hide(); });
    function openModal() {
      if (!modal) { hide(); return; }
      var n = modal.querySelector("[data-gc-name]"); n.value = input.value.trim();
      modal.querySelector("[data-gc-err]").classList.add("hidden");
      modal.classList.remove("hidden"); modal.classList.add("flex"); hide(); n.focus();
    }
    if (modal) {
      var gSave = modal.querySelector("[data-gc-save]"), gCancel = modal.querySelector("[data-gc-cancel]");
      var closeModal = function () { modal.classList.add("hidden"); modal.classList.remove("flex"); };
      gCancel.addEventListener("click", closeModal);
      // 배경 클릭 닫기 — 단, 텍스트 드래그 선택이 모달 배경에서 끝난 경우(mousedown은 안쪽, mouseup=click은 배경)는
      // 닫지 않는다(2026-07-06 사용자 리포트: 이름 전체 선택하려 드래그했는데 마우스를 뗀 지점이 모달 밖이라 닫히던 버그).
      // click 이벤트의 target은 mousedown·mouseup의 공통 조상이라, 드래그가 배경까지 번지면 안쪽에서 시작했어도
      // target===modal이 될 수 있음 — mousedown도 배경에서 시작했을 때만 진짜 배경 클릭으로 간주.
      var mdOnBackdrop = false;
      modal.addEventListener("mousedown", function (e) { mdOnBackdrop = e.target === modal; });
      modal.addEventListener("click", function (e) { if (e.target === modal && mdOnBackdrop) closeModal(); });
      modal.addEventListener("keydown", function (e) {
        if (e.isComposing || e.keyCode === 229) return;
        if (e.key === "Enter") { e.preventDefault(); gSave.click(); }
      });
      gSave.addEventListener("click", function () {
        var nm = modal.querySelector("[data-gc-name]").value.trim();
        var err = modal.querySelector("[data-gc-err]");
        if (!nm) { err.textContent = "그룹명을 입력하세요."; err.classList.remove("hidden"); return; }
        var body = new URLSearchParams();
        body.append("type", "group"); body.append("party_name", nm);
        gSave.disabled = true; err.classList.add("hidden");
        fetch("/clients", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", "X-Requested-With": "fetch" }, body: body.toString() })
          .then(function (r) { return r.ok ? r.json() : null; })
          .then(function (d) {
            if (!d || !d.ok) throw new Error("fail");
            announceParty({ kind: "group", id: d.id, name: d.name });
            input.value = d.name; hid.value = d.id; hid.dispatchEvent(new Event("change", { bubbles: true }));
            closeModal(); hide();
            if (window.__toast) window.__toast(d.name + " 등록됨");
          })
          .catch(function () { err.textContent = "등록 실패 — 다시 시도하세요."; err.classList.remove("hidden"); })
          .then(function () { gSave.disabled = false; });
      });
    }
  });
})();

// 탭 줄이 좁은 화면에서 가로로 넘칠 때 현재 탭이 보이게 한다.
(function () {
  "use strict";
  Array.prototype.forEach.call(document.querySelectorAll("[data-tabbar]"), function (bar) {
    var cur = bar.querySelector("[aria-current]");
    if (cur && bar.scrollWidth > bar.clientWidth) bar.scrollLeft = cur.offsetLeft - bar.offsetLeft - (bar.clientWidth - cur.offsetWidth) / 2;
  });
})();

// [data-menu] <details> 드롭다운(예: 새 클라이언트 유형 선택): 바깥 클릭 시 닫기(네이티브 details는 summary 재클릭 전까지 열림).
(function () {
  "use strict";
  document.addEventListener("click", function (ev) {
    var open = document.querySelectorAll("details[data-menu][open]");
    for (var i = 0; i < open.length; i++) {
      if (!open[i].contains(ev.target)) open[i].removeAttribute("open");
    }
  });
})();

// [data-flash] 토스트: fixed로 떠 있어 레이아웃을 밀지 않음. 잠시 후 자동 페이드아웃·클릭 시 즉시 닫기.
(function () {
  "use strict";
  var el = document.querySelector("[data-flash]");
  if (!el) return;
  var warn = el.getAttribute("data-flash-warn") === "1";
  var timer;
  function hide() {
    if (timer) clearTimeout(timer);
    el.style.opacity = "0";
    setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 320);
  }
  el.addEventListener("click", hide);
  timer = setTimeout(hide, warn ? 6000 : 3500); // 경고는 조금 더 오래 유지
})();

// (옛 datalist 기반 syncCombo 콤보는 personCombo/payerCombo 커스텀 팝업으로 전면 대체 — 제거.)

// (옛 세션 디렉터 행 복제(+추가/✕) UI는 콤마 다중 personCombo(multi)로 대체 — 2026-07-05 제거.)

// 세션 담당 엔지니어 반복 선택([data-engineer-list], 2026-07-05 — 여러 명 가능): '+ 담당 엔지니어 추가하기'로
// 행(select) 복제(template), '✕'로 제거. 디렉터와 달리 자유 텍스트 등록이 없어(담당자 마스터에서만 선택)
// personCombo 없이 단순 select 반복으로 충분 — 위임(delegation)으로 처리해 동적 추가 행도 자동 동작.
(function () {
  "use strict";
  // 행 추가/제거는 클릭이라 [data-dirty-form] 감시(input/change 위임)가 못 잡는다 — 폼에 합성 change를 쏴 동기화.
  function markDirty(form) { if (form) form.dispatchEvent(new Event("change", { bubbles: true })); }
  document.addEventListener("click", function (e) {
    var addBtn = e.target.closest && e.target.closest("[data-engineer-add]");
    if (addBtn) {
      var wrap = addBtn.parentNode;
      var list = wrap && wrap.querySelector("[data-engineer-list]");
      var tpl = wrap && wrap.querySelector("[data-engineer-template]");
      if (list && tpl && tpl.content) {
        list.appendChild(tpl.content.cloneNode(true));
        var last = list.lastElementChild;
        var sel = last && last.querySelector("select");
        if (sel) sel.focus();
      }
      return;
    }
    var rmBtn = e.target.closest && e.target.closest("[data-engineer-remove]");
    if (rmBtn) {
      var row = rmBtn.closest("[data-engineer-row]");
      var form = rmBtn.closest("form");
      if (row && row.parentNode) row.parentNode.removeChild(row);
      markDirty(form);
    }
  });
})();

// 세션 담당 엔지니어 행: 외주(data-external=1)일 때만 그 행의 지급단가 칸 표시(2026-07-06 — 작업 폼과 동일 규칙).
// 단, 세션 종류가 '작업 대관'일 경우 이중 차감 방지를 위해 외주 단가를 항상 숨김.
// 위임(delegation)으로 처리해 '+ 담당 엔지니어 추가하기'로 복제된 행도 자동 동작.
(function () {
  "use strict";
  function syncRow(sel) {
    var row = sel.closest("[data-engineer-row]");
    var wrap = row && row.querySelector("[data-engineer-rate]");
    if (!wrap) return;
    var form = sel.closest("form");
    var sessionTypeSel = form && form.querySelector('select[name="session_type"]');
    var isWorkspaceRental = sessionTypeSel && sessionTypeSel.value === "작업 대관";
    var opt = sel.options[sel.selectedIndex];
    var external = opt && opt.getAttribute("data-external") === "1";
    var hide = !external || isWorkspaceRental;
    wrap.classList.toggle("hidden", hide);
    if (hide) {
      var input = wrap.querySelector("input");
      if (input) input.value = "";
    }
  }
  Array.prototype.forEach.call(document.querySelectorAll('[data-engineer-row] select[name="engineer_ids"]'), syncRow);
  document.addEventListener("change", function (e) {
    if (e.target && e.target.tagName === "SELECT" && e.target.name === "engineer_ids") {
      syncRow(e.target);
    }
    if (e.target && e.target.tagName === "SELECT" && e.target.name === "session_type") {
      var form = e.target.closest("form");
      var selects = form ? form.querySelectorAll('[data-engineer-row] select[name="engineer_ids"]') : [];
      Array.prototype.forEach.call(selects, syncRow);
    }
  });
})();

// 곡·콘텐츠 작업 폼: 담당 엔지니어가 외주(data-external=1)일 때만 외주 지급단가 표시(하우스 엔지니어는 숨김).
// (작업 폼은 이제 [data-dirty-form] — engineer_id+worker-rate가 있는 폼만 처리하고 나머지는 가드로 무시.)
(function () {
  "use strict";
  var forms = document.querySelectorAll("[data-dirty-form], [data-new-form]"); // /new 작업 상세·작업 추가 폼도 같은 토글(개편 1·2단계)
  Array.prototype.forEach.call(forms, function (form) {
    var sel = form.querySelector('select[name="engineer_id"]');
    var wrap = form.querySelector("[data-worker-rate]");
    if (!sel || !wrap) return;
    function toggle() {
      var opt = sel.options[sel.selectedIndex];
      var external = opt && opt.getAttribute("data-external") === "1";
      wrap.classList.toggle("hidden", !external);
    }
    sel.addEventListener("change", toggle);
    toggle();
  });
})();

// 세무 증빙 토글(현금영수증/세금계산서): 연락처 폼에서 라디오 버튼 전환 시 관련 랩 표시/숨김
(function () {
  "use strict";
  document.addEventListener("change", function (e) {
    if (e.target && e.target.matches("[data-tax-toggle]")) {
      var form = e.target.closest("form");
      if (!form) return;
      var wraps = form.querySelectorAll("[data-tax-wrap]");
      var val = e.target.value; // "cash" or "biz"
      Array.prototype.forEach.call(wraps, function(wrap) {
        wrap.classList.toggle("hidden", wrap.getAttribute("data-tax-wrap") !== val);
      });
    }
  });
})();

// 저장 폼 공통([data-dirty-form] + [data-dirty-save]): 변경이 없으면 저장 버튼이 흐리게(비활성),
// 변경이 생기면 강조(하이라이트 링)로 저장을 유도. [data-dirty-hint]가 있으면 '저장되지 않은 변경사항' 표시.
// form.elements를 스냅샷 비교 → form= 속성으로 폼 밖에 연결된 컨트롤(작업 헤더 상태 select 등)도 감지.
// 문서 위임(document)으로 처리 → 폼 밖 연결 컨트롤의 이벤트도 잡는다.
(function () {
  "use strict";
  var HILITE = ["ring-2", "ring-primary", "ring-offset-2"];
  var recs = [];
  function snapshot(form) {
    var p = [];
    Array.prototype.forEach.call(form.elements, function (el) {
      if (!el.name) return;
      var t = el.type;
      if (t === "submit" || t === "button" || t === "reset") return;
      if (t === "checkbox" || t === "radio") { if (el.checked) p.push(el.name + "\x1f" + el.value); }
      else p.push(el.name + "\x1f" + el.value);
    });
    return p.join("\x1e");
  }
  function refresh(rec) {
    var dirty = snapshot(rec.form) !== rec.initial;
    rec.btn.disabled = !dirty;
    rec.btn.classList.toggle("opacity-40", !dirty);
    HILITE.forEach(function (c) { rec.btn.classList.toggle(c, dirty); });
    if (rec.hint) rec.hint.hidden = !dirty;
  }
  Array.prototype.forEach.call(document.querySelectorAll("[data-dirty-form]"), function (form) {
    var btn = form.querySelector("[data-dirty-save]");
    if (!btn) return;
    var rec = { form: form, btn: btn, hint: form.querySelector("[data-dirty-hint]"), initial: snapshot(form) };
    recs.push(rec);
    // 슬라이더/프리셋/콤보 등 다른 init이 값을 세팅한 뒤로 기준 스냅샷을 다시 잡는다(로드 직후 오탐 방지).
    setTimeout(function () { rec.initial = snapshot(form); refresh(rec); }, 0);
    refresh(rec);
  });
  function recOf(el) { var f = el && el.form; if (!f) return null; for (var i = 0; i < recs.length; i++) if (recs[i].form === f) return recs[i]; return null; }
  function onEvt(e) {
    var r = recOf(e.target);
    if (!r) return;
    refresh(r);
    setTimeout(function () { refresh(r); }, 0); // 콤보 hidden id 등 비동기 갱신 반영
    // 접힌 <details> 안의 폼이 변경되면(예: 작업 헤더 상태 select를 접은 채 수정) 자동으로 펼쳐
    // 저장 버튼·'저장되지 않은 변경사항' 힌트를 드러낸다 — 접힌 상태에서 저장을 놓치는 문제 방지.
    if (snapshot(r.form) !== r.initial && r.form.closest) {
      var det = r.form.closest("details");
      if (det && !det.open) det.open = true;
    }
  }
  document.addEventListener("input", onEvt);
  document.addEventListener("change", onEvt);
  // 네비게이션 가드용 전역 조회: 변경된(dirty) 폼이 있나 / 첫 dirty 폼.
  window.__hasDirty = function () { return recs.some(function (r) { return snapshot(r.form) !== r.initial; }); };
  window.__firstDirtyForm = function () { for (var i = 0; i < recs.length; i++) if (snapshot(recs[i].form) !== recs[i].initial) return recs[i].form; return null; };
})();

// 저장하지 않은 변경사항 가드: dirty 폼이 있는데 다른 탭·섹션(링크)으로 이동하거나 탭을 닫으려 하면
// 저장/무시(이동)/취소를 묻는다. 링크 클릭=커스텀 모달(3택), 하드 언로드(탭 닫기·새로고침·주소창)=브라우저 기본 경고.
(function () {
  "use strict";
  var bypass = false; // 의도된 이동(폼 제출·모달 '이동') 시 가드·경고 우회
  function hasDirty() { return !!(window.__hasDirty && window.__hasDirty()); }
  // 폼 제출(저장·일정 취소·삭제 등)은 의도된 동작 → beforeunload 경고 억제.
  document.addEventListener("submit", function () { bypass = true; setTimeout(function () { bypass = false; }, 2000); }, true);
  // 하드 언로드(탭 닫기·새로고침·주소 입력·외부 이동) 안전망 — 브라우저 기본 "나가시겠습니까?".
  window.addEventListener("beforeunload", function (e) {
    if (bypass || !hasDirty()) return;
    e.preventDefault();
    e.returnValue = "";
  });
  // 인앱 링크(사이드바·탭·상세 링크) 클릭 → 저장/무시/취소 모달.
  document.addEventListener("click", function (e) {
    if (bypass || !hasDirty()) return;
    var a = e.target.closest && e.target.closest("a[href]");
    if (!a) return;
    var href = a.getAttribute("href");
    if (!href || href.charAt(0) === "#" || /^(javascript:|mailto:|tel:)/i.test(href)) return;
    if (a.target === "_blank" || a.hasAttribute("download")) return;
    // data-no-guard(예: '취소'=저장하지 않고 목록으로): 커스텀 모달은 건너뛰지만, bypass 없이 두면
    // 곧이어 일어날 실제 이동에서 beforeunload의 브라우저 기본 "나가시겠습니까?" 프롬프트가 그대로 뜬다
    // (2026-07-05 발견 — data-no-guard가 모달만 막고 beforeunload는 못 막던 잠복 결함). bypass로 둘 다 통과.
    if (a.hasAttribute("data-no-guard")) { bypass = true; setTimeout(function () { bypass = false; }, 1000); return; }
    e.preventDefault();
    openGuardModal(href);
  }, true);
  function openGuardModal(href) {
    if (document.querySelector("[data-nav-guard]")) return; // 중복 방지
    var wrap = document.createElement("div");
    wrap.setAttribute("data-nav-guard", "");
    wrap.className = "fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4";
    wrap.innerHTML =
      '<div class="w-full max-w-sm space-y-3 rounded-xl border border-border bg-bg p-4 shadow-xl" role="dialog" aria-modal="true">' +
        '<div class="font-display text-lg font-semibold">저장하지 않은 변경사항</div>' +
        '<p class="text-sm text-muted">저장하지 않은 변경사항이 있습니다. 저장할까요?</p>' +
        '<div class="flex flex-wrap items-center justify-end gap-2 pt-1">' +
          '<button type="button" class="btn-ghost btn-sm" data-g-discard>저장하지 않음</button>' +
          '<button type="button" class="btn-primary btn-sm" data-g-save>저장</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(wrap);
    function close() { if (wrap.parentNode) wrap.parentNode.removeChild(wrap); }
    wrap.addEventListener("click", function (e) { if (e.target === wrap) close(); }); // 배경 클릭 = 편집으로 복귀(이동 안 함)
    wrap.querySelector("[data-g-discard]").addEventListener("click", function () { bypass = true; close(); window.location.href = href; }); // 저장하지 않고 이동
    wrap.querySelector("[data-g-save]").addEventListener("click", function () { // 저장 성공 후 원래 목적지로 이동
      var f = window.__firstDirtyForm && window.__firstDirtyForm();
      close();
      if (!f) { bypass = true; window.location.href = href; return; }
      var action = f.getAttribute("action") || (window.location.pathname + window.location.search);
      // 함정#14: urlencoded로 전송(multipart 금지). form= 로 연결된 폼 밖 컨트롤도 FormData에 포함됨.
      var body = new URLSearchParams();
      new FormData(f).forEach(function (v, k) { body.append(k, v); });
      bypass = true; // 저장/이동 동안 beforeunload 억제
      // X-Requested-With 없이 보내 서버가 JSON이 아닌 정상 302 리다이렉트로 응답 → 성공 판정(opaqueredirect).
      fetch(action, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: body.toString(), redirect: "manual", credentials: "same-origin" })
        .then(function (r) {
          if (r.type === "opaqueredirect") { window.location.href = href; } // 저장 성공(서버 리다이렉트) → 원래 클릭한 목적지로
          else { // 검증 오류·충돌 등 — 정상 제출로 폴백해 오류/확인을 그대로 노출(사용자가 처리 후 재시도)
            var sb = f.querySelector("[data-dirty-save]"); if (sb) { sb.disabled = false; sb.click(); } else if (f.requestSubmit) f.requestSubmit(); else f.submit();
          }
        })
        .catch(function () { var sb = f.querySelector("[data-dirty-save]"); if (sb) { sb.disabled = false; sb.click(); } else f.submit(); });
    });
    var saveBtn = wrap.querySelector("[data-g-save]"); if (saveBtn) saveBtn.focus();
  }
})();

// (옛 작업 헤더 상태 select의 접힘 방지 가드는 완료 토글 버튼으로 대체 — 2026-07-05 제거.)

// 콤보 공용 키보드 내비게이션(방향키 이동·엔터 선택·ESC 닫기). 하이라이트 항목을 click 시뮬레이션 →
// 각 콤보의 기존 click 핸들러가 선택 처리(콤보별 pick 로직 몰라도 동작). pop 재렌더(MutationObserver)마다 첫 항목 하이라이트.
/**
 * 콤보 후보 랭킹(공용) — 검색어 매칭 강도. 작을수록 먼저, 99=미매칭.
 * fields는 우선순위 순서(앞 필드가 더 중요): 각 필드 안에서 정확 일치 > 앞부분 일치 > 중간 포함.
 * 필터만 하고 정렬을 안 하면 옵션 배열 순서(대개 가나다순)가 그대로 노출돼, 이름이 정확히 일치하는
 * 항목이 부분 일치 항목에 밀린다. 첫 항목이 하이라이트되므로 엔터로 엉뚱한 대상이 선택된다
 * (2026-07-10: 담당자·청구처·제작/운영·아티스트 콤보에서 같은 클래스로 재발 → 공용화 + 가드레일).
 */
function comboRank(q, fields) {
  var best = 99;
  for (var i = 0; i < fields.length; i++) {
    var v = fields[i];
    if (!v) continue;
    var t = String(v).toLowerCase();
    var r = t === q ? 0 : t.indexOf(q) === 0 ? 1 : t.indexOf(q) !== -1 ? 2 : 99;
    if (r < 99) best = Math.min(best, i * 10 + r);
  }
  return best;
}

/** 매칭 항목만 남기고 랭킹순 정렬(동점이면 원래 순서 유지 — 안정 정렬). fieldsOf(o)=우선순위 필드 배열. */
function comboRankSort(list, q, fieldsOf) {
  return list
    .map(function (o, i) { return { o: o, r: comboRank(q, fieldsOf(o)), i: i }; })
    .filter(function (x) { return x.r < 99; })
    .sort(function (a, b) { return a.r - b.r || a.i - b.i; })
    .map(function (x) { return x.o; });
}

function comboKbdNav(input, pop) {
  if (!input || !pop) return;
  var hi = -1;
  function rowEls() { return pop.querySelectorAll("button"); }
  function setHi(i) {
    var rs = rowEls();
    if (!rs.length) { hi = -1; return; }
    hi = Math.max(0, Math.min(i, rs.length - 1));
    Array.prototype.forEach.call(rs, function (b, idx) { b.classList.toggle("bg-elevated", idx === hi); });
    if (rs[hi] && rs[hi].scrollIntoView) rs[hi].scrollIntoView({ block: "nearest" });
  }
  new MutationObserver(function () { if (!pop.classList.contains("hidden")) setHi(0); }).observe(pop, { childList: true });
  input.addEventListener("keydown", function (e) {
    if (e.isComposing || e.keyCode === 229) return; // 한글 IME 조합 중 키(엔터=조합 확정 등)는 무시
    var open = !pop.classList.contains("hidden");
    if (e.key === "ArrowDown") { e.preventDefault(); if (open) setHi(hi + 1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); if (open) setHi(hi - 1); }
    else if (e.key === "Enter" && open) {
      var rs = rowEls();
      if (hi >= 0 && rs[hi]) { e.preventDefault(); rs[hi].dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); rs[hi].click(); }
    } else if (e.key === "Escape") { pop.classList.add("hidden"); }
  });
  pop.addEventListener("mousemove", function (e) { var b = e.target.closest("button"); if (!b) return; var rs = rowEls(); for (var i = 0; i < rs.length; i++) if (rs[i] === b) { if (i !== hi) setHi(i); break; } });
}

// 새 party(사람·회사·그룹) 생성 브로드캐스트 — 어느 콤보/모달에서 만들든 모든 콤보가 듣고 자기 옵션에 추가(재검색 즉시 인식·중복 방지).
// detail: { kind:'person'|'company'|'group', id, name, isArtist?, realName?, agency?, phone?, email?, company? }
function announceParty(detail) { if (detail && detail.id && detail.name) document.dispatchEvent(new CustomEvent("party-created", { detail: detail })); }

// 새 프로젝트 폼([data-artist-confirm]): 아티스트를 안 적고 제출하면 한 번 더 확인(2026-08-03 사용자 요청).
// 판정은 **제출값(hidden)** 으로 한다 — 칸에 타이핑만 하고 칩으로 만들지 않으면 그 이름은 저장되지 않으므로
// 사용자 눈엔 적은 것 같아도 '입력 안 함'이 맞다(그 경우까지 잡아주는 게 이 확인창의 값어치).
(function () {
  "use strict";
  document.addEventListener("submit", function (e) {
    var form = e.target;
    if (!form || !form.hasAttribute || !form.hasAttribute("data-artist-confirm")) return;
    var hid = form.querySelector("[data-artist-hidden]");
    if (hid && String(hid.value || "").trim()) return; // 아티스트 있음 → 그대로 진행
    if (!window.confirm("아티스트를 입력하지 않았습니다. 이대로 저장할까요?")) e.preventDefault();
  });
})();

// 아티스트 콤보([data-artist-combo]): 타이핑=기존 아티스트·사람 검색, 빈 입력=[검색]/[새 아티스트] 팝업(전체 목록 덤프 방지).
// 기존 사람 선택 → hidden artist_contact_id 연결(저장 시 중복 사람 방지). '그룹' 체크는 밴드/팀(연락처 미연결).
(function () {
  "use strict";
  Array.prototype.forEach.call(document.querySelectorAll("[data-artist-combo]"), function (root) {
    var input = root.querySelector("[data-artist-input]");
    var cid = root.querySelector("[data-artist-cid]");
    var pop = root.querySelector("[data-artist-pop]");
    var dataEl = root.querySelector("[data-artist-options]");
    if (!input || !pop || !dataEl) return;
    var chipBox = root.querySelector("[data-artist-chips]");   // Gmail식 칩 컨테이너(2026-07-10)
    var hidArtist = root.querySelector("[data-artist-hidden]"); // 제출값: 활동명 콤마 목록(서버 계약 불변)
    var opts = [];
    try { opts = JSON.parse(dataEl.textContent || "[]"); } catch (e) { opts = []; }
    // 어디서든 새 party 생성되면 아티스트·그룹은 이 콤보 옵션에 추가(재검색 인식)
    document.addEventListener("party-created", function (e) {
      var p = e.detail; if (!p || !(p.kind === "group" || (p.kind === "person" && p.isArtist))) return;
      if (opts.some(function (o) { return String(o.contactId) === String(p.id); })) return;
      opts.push({ name: p.name, contactId: p.id, realName: p.realName || "", sub: p.kind === "group" ? "그룹" : "아티스트", agency: p.agency || "" });
    });
    var view = []; // 현재 렌더된 후보(클릭 인덱스 매핑)

    // ── 칩(선택된 아티스트 한 덩어리) — 서버 렌더 마크업과 형식 동일 ──
    function chipList() { return chipBox ? Array.prototype.slice.call(chipBox.querySelectorAll("[data-artist-chip]")) : []; }
    function chipNames() { return chipList().map(function (c) { return c.getAttribute("data-artist-chip-name") || ""; }).filter(Boolean); }
    /** hidden 동기화: artist=활동명 콤마 목록, artist_contact_id=단일 선택일 때만 명시 id(다중은 서버가 이름별 해석). */
    function syncHidden() {
      var list = chipList();
      if (hidArtist) hidArtist.value = chipNames().join(", ");
      if (cid) cid.value = list.length === 1 ? (list[0].getAttribute("data-artist-chip-cid") || "") : "";
      if (input) input.placeholder = list.length ? "" : "아티스트명 — 검색 또는 새로 등록";
      fireInput(); // dirty 감지(칩 조작은 클릭이라 input/change가 안 뜬다 — 함정 #23)
    }
    function chipEl(name, realName, contactId) {
      var label = realName && realName !== name ? name + " (" + realName + ")" : name;
      var span = document.createElement("span");
      span.className = "inline-flex max-w-full items-center gap-1 rounded-full border border-border bg-elevated py-0.5 pl-2.5 pr-1 text-sm";
      span.setAttribute("data-artist-chip", "");
      span.setAttribute("data-artist-chip-name", name);
      span.setAttribute("data-artist-chip-cid", contactId ? String(contactId) : "");
      var t = document.createElement("span"); t.className = "truncate"; t.textContent = label; span.appendChild(t);
      var x = document.createElement("button"); x.type = "button";
      x.className = "flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-muted hover:bg-border hover:text-fg";
      x.setAttribute("data-artist-chip-remove", ""); x.setAttribute("aria-label", name + " 제거"); x.textContent = "✕";
      span.appendChild(x);
      return span;
    }
    function chipHas(name) { return chipNames().some(function (n) { return n.toLowerCase() === String(name).toLowerCase(); }); }
    function addChip(name, realName, contactId) {
      if (!chipBox || !name) return;
      if (!chipHas(name)) chipBox.insertBefore(chipEl(name, realName, contactId), input);
      input.value = "";
      syncHidden();
    }
    function removeChip(chip) { if (chip && chip.parentNode) { chip.parentNode.removeChild(chip); syncHidden(); } }

    function hide() { pop.classList.add("hidden"); input.setAttribute("aria-expanded", "false"); }
    function show() { pop.classList.remove("hidden"); input.setAttribute("aria-expanded", "true"); }
    var hi = -1; // 키보드 하이라이트 인덱스(방향키 이동, -1=없음)
    function rowEls() { return pop.querySelectorAll("button"); }
    function setHi(i) {
      var rs = rowEls();
      if (!rs.length) { hi = -1; return; }
      hi = Math.max(0, Math.min(i, rs.length - 1));
      Array.prototype.forEach.call(rs, function (b, idx) { b.classList.toggle("bg-elevated", idx === hi); });
      if (rs[hi] && rs[hi].scrollIntoView) rs[hi].scrollIntoView({ block: "nearest" });
    }
    function fireInput() { input.dispatchEvent(new Event("input", { bubbles: true })); } // dirty 감지 트리거
    // 아티스트의 소속사를 프로젝트 '소속사/레이블' companyCombo에 자동 채움(같은 폼 안에 있을 때만·비면 유지).
    // companyCombo는 nameless라 name=artist_company는 숨김 제출 필드 → 숨김·보이는 칸 둘 다 세팅.
    function fillAgency(name) {
      if (!name) return;
      var form = root.closest ? root.closest("form") : null;
      var hidden = (form || document).querySelector('input[name="artist_company"]');
      if (!hidden) return;
      hidden.value = name;
      var combo = hidden.closest && hidden.closest("[data-company-combo]");
      var vis = combo && combo.querySelector("[data-cc-input]");
      if (vis) vis.value = name; // 보이는 칸도 채움(companyCombo render는 트리거 안 함)
      // 새로 만든 소속사를 companyCombo 옵션에 추가 → 소속사 필드 재검색 시 '새로 등록' 대신 기존 항목 인식(중복 방지)
      if (combo && combo.__ccOpts && !combo.__ccOpts.some(function (o) { return String(o.name) === name; })) combo.__ccOpts.push({ name: name, sub: "" });
      hidden.dispatchEvent(new Event("change", { bubbles: true })); // dirty 감지
    }

    var rowCls = "flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-elevated";
    function pickRow(o, i) {
      var nm = esc(o.name) + (o.realName ? ' <span class="text-muted">(' + esc(o.realName) + ')</span>' : ""); // 본명 병기
      return '<button type="button" class="' + rowCls + '" data-idx="' + i + '">' +
        '<span class="truncate text-fg">' + nm + '</span>' +
        '<span class="shrink-0 text-xs text-muted">' + esc(o.sub || "") + '</span></button>';
    }
    function newRow(label) {
      return '<button type="button" class="' + rowCls + ' text-primary" data-new="1">' +
        '<span class="truncate">＋ ' + esc(label) + '</span><span class="shrink-0 text-xs text-muted">새로 등록</span></button>';
    }
    function render() {
      var q = input.value.trim().toLowerCase(); // 칩 모드: 입력칸은 검색어 전용
      var html = "";
      if (!q) {
        view = [];
        html = newRow("새 아티스트 등록"); // 검색 안내 줄 폐기(타이핑하면 자동 검색)
      } else {
        view = comboRankSort(opts, q, function (o) { return [o.name, o.realName]; }).slice(0, 12); // 활동명 > 본명(공용 랭킹 — 정확 일치 우선)
        html = view.map(pickRow).join("");
        var exact = view.some(function (o) { return String(o.name).toLowerCase() === q || (o.realName && String(o.realName).toLowerCase() === q); });
        if (!exact) html += newRow("'" + input.value.trim() + "'(으)로 새 아티스트");
      }
      pop.innerHTML = html;
      show();
      setHi(0); // 첫 후보 하이라이트(방향키·엔터 대비)
    }
    function pick(o) {
      var first = chipList().length === 0;
      addChip(o.name, o.realName, o.contactId); // 칩 한 덩어리(제출은 hidden artist/cid — syncHidden)
      if (first || !currentAgencyValue()) fillAgency(o.agency); // 소속사 자동 채움은 첫 아티스트 우선(이미 채워졌으면 유지)
      hide();
    }
    // 현재 소속사/레이블 값(다중 아티스트 시 덮어쓰기 방지 판단용)
    function currentAgencyValue() {
      var form = root.closest ? root.closest("form") : null;
      var hidden = (form || document).querySelector('input[name="artist_company"]');
      return hidden ? hidden.value.trim() : "";
    }
    function asNew() { cid.value = ""; hide(); input.focus(); fireInput(); } // 새 아티스트: 연결 없음, 입력값 유지(모달 없을 때 폴백)

    // ── 간이 등록 모달: 프로젝트 폼 이탈 없이 새 아티스트/그룹 등록(fetch → 콤보 채움) ──
    var modal = root.querySelector("[data-artist-modal]");
    function openModal() {
      if (!modal) { asNew(); return; }
      var mName = modal.querySelector("[data-am-name]"), mType = modal.querySelector("[data-am-type]"),
          mReal = modal.querySelector("[data-am-real]"),
          mPhone = modal.querySelector("[data-am-phone]"),
          mAgencyInput = modal.querySelector("[data-am-agency-input]"), mEmail = modal.querySelector("[data-am-email]"),
          mGroupId = modal.querySelector("[data-am-group-id]"), mGroupInput = modal.querySelector("[data-am-group-input]"),
          mErr = modal.querySelector("[data-am-err]");
      mName.value = input.value.trim(); // 타이핑한 검색어 프리필
      if (mType) mType.value = "artist"; // 기본 = 개인 아티스트
      if (mReal) mReal.value = ""; if (mAgencyInput) mAgencyInput.value = ""; if (mPhone) mPhone.value = ""; if (mEmail) mEmail.value = "";
      if (mGroupId) mGroupId.value = ""; if (mGroupInput) mGroupInput.value = "";
      mErr.classList.add("hidden");
      if (modal.__amApplyType) modal.__amApplyType(); // 유형별 필드 표시 초기화
      modal.classList.remove("hidden"); modal.classList.add("flex");
      hide(); mName.focus();
    }
    if (modal) {
      var mType = modal.querySelector("[data-am-type]"), mRealWrap = modal.querySelector("[data-am-real-wrap]"),
          mGroupWrap = modal.querySelector("[data-am-group-wrap]"), mNameLabel = modal.querySelector("[data-am-name-label]"),
          mSave = modal.querySelector("[data-am-save]"), mCancel = modal.querySelector("[data-am-cancel]");
      function closeModal() { modal.classList.add("hidden"); modal.classList.remove("flex"); }
      function isGroupType() { return mType && mType.value === "group"; }
      // 유형(개인/그룹)에 따라 라벨·필드 전환(2026-07-14) — 그룹은 사람 항목(본명·소속 그룹·전화·이메일)이 없다.
      function applyType() {
        var g = isGroupType();
        if (mNameLabel) mNameLabel.textContent = g ? "그룹명" : "활동명";
        var nameInput = modal.querySelector("[data-am-name]");
        if (nameInput) nameInput.placeholder = g ? "밴드 · 팀 이름" : "아티스트 활동명";
        if (mRealWrap) mRealWrap.classList.toggle("hidden", g);
        if (mGroupWrap) mGroupWrap.classList.toggle("hidden", g);
        Array.prototype.forEach.call(modal.querySelectorAll("[data-am-person-only]"), function (el) { el.classList.toggle("hidden", g); });
      }
      modal.__amApplyType = applyType;
      if (mType) mType.addEventListener("change", applyType);
      applyType();
      mCancel.addEventListener("click", closeModal);
      // 배경 클릭 닫기 — 단, 텍스트 드래그 선택이 모달 배경에서 끝난 경우(mousedown은 안쪽, mouseup=click은 배경)는
      // 닫지 않는다(2026-07-06 사용자 리포트: 이름 전체 선택하려 드래그했는데 마우스를 뗀 지점이 모달 밖이라 닫히던 버그).
      // click 이벤트의 target은 mousedown·mouseup의 공통 조상이라, 드래그가 배경까지 번지면 안쪽에서 시작했어도
      // target===modal이 될 수 있음 — mousedown도 배경에서 시작했을 때만 진짜 배경 클릭으로 간주.
      var mdOnBackdrop = false;
      modal.addEventListener("mousedown", function (e) { mdOnBackdrop = e.target === modal; });
      modal.addEventListener("click", function (e) { if (e.target === modal && mdOnBackdrop) closeModal(); }); // 배경 클릭 닫기
      mSave.addEventListener("click", function () {
        var mName = modal.querySelector("[data-am-name]"), mReal = modal.querySelector("[data-am-real]"),
            mPhone = modal.querySelector("[data-am-phone]"),
            mEmail = modal.querySelector("[data-am-email]"),
            mAgencyInput = modal.querySelector("[data-am-agency-input]"), mErr = modal.querySelector("[data-am-err]");
        var agName = mAgencyInput ? mAgencyInput.value.trim() : ""; // 모달에서 입력·선택한 소속사명 → 등록 후 프로젝트 소속사 필드에 반영
        var nm = mName.value.trim();
        if (!nm) { mErr.textContent = (isGroupType() ? "그룹명" : "활동명") + "을 입력하세요."; mErr.classList.remove("hidden"); return; }
        mSave.disabled = true; mErr.classList.add("hidden");
        var isGroup = isGroupType();
        var mGroupIdEl = modal.querySelector("[data-am-group-id]"), mGroupInputEl = modal.querySelector("[data-am-group-input]");
        var body = new URLSearchParams();
        body.append("type", isGroup ? "group" : "artist"); body.append("name", nm);
        if (!isGroup && mReal && mReal.value.trim()) body.append("real_name", mReal.value.trim());
        // 소속사는 **이름**으로 보낸다(서버가 ensureCompanyParty로 재사용/생성) — agency_id만 보내면 서버가 무시했다(2026-07-14 수정).
        if (agName) body.append("agency_company", agName);
        if (!isGroup && mGroupIdEl && mGroupIdEl.value) body.append("group_id", mGroupIdEl.value); // 소속 그룹(멤버 연결)
        if (!isGroup && mPhone && mPhone.value.trim()) body.append("phone", mPhone.value.trim());
        if (!isGroup && mEmail && mEmail.value.trim()) body.append("email", mEmail.value.trim());
        fetch("/clients", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", "X-Requested-With": "fetch" }, body: body.toString() })
          .then(function (r) { return r.ok ? r.json() : null; })
          .then(function (d) {
            if (!d || !d.ok) throw new Error("fail");
            var rn = !isGroup && mReal && mReal.value.trim() ? mReal.value.trim() : "";
            announceParty({ kind: isGroup ? "group" : "person", id: d.id, name: d.name, isArtist: true, realName: rn, agency: agName || "" }); // 전역 브로드캐스트 → 이 콤보 포함 모든 콤보 옵션에 반영
            var first2 = chipList().length === 0;
            addChip(d.name, rn, d.id); // 등록한 아티스트를 칩으로
            if (first2 || !currentAgencyValue()) fillAgency(agName); // 소속사는 첫 아티스트 기준(이미 있으면 유지)
            closeModal(); hide(); // 등록 후 콤보 드롭다운 닫기
            if (window.__toast) window.__toast(d.name + " 등록됨");
          })
          .catch(function () { mErr.textContent = "등록 실패 — 다시 시도하세요."; mErr.classList.remove("hidden"); })
          .then(function () { mSave.disabled = false; });
      });

      // 소속사 미니 콤보(모달 내부): 타이핑 검색 + '＋ 새 소속사 등록'(fetch POST /clients).
      // 제출은 **이름**(agency_company) — POST /clients가 이름만 읽고 ensureCompanyParty로 재사용/생성한다(hidden id 없음).
      var agInput = modal.querySelector("[data-am-agency-input]"),
          agPop = modal.querySelector("[data-am-agency-pop]"), agOptsEl = modal.querySelector("[data-am-agency-options]");
      var agOpts = []; try { agOpts = JSON.parse((agOptsEl && agOptsEl.textContent) || "[]"); } catch (e) { agOpts = []; }
      document.addEventListener("party-created", function (e) { var p = e.detail; if (!p || p.kind !== "company") return; if (!agOpts.some(function (o) { return String(o.id) === String(p.id); })) agOpts.push({ id: p.id, name: p.name }); }); // 새 회사 → 소속사 미니콤보 옵션에 추가
      if (agInput && agPop) {
        var agRowCls = "flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-elevated";
        var agView = [];
        function agHide() { agPop.classList.add("hidden"); }
        function agRender() {
          var q = agInput.value.trim().toLowerCase();
          agView = (q ? comboRankSort(agOpts, q, function (o) { return [o.name]; }) : agOpts).slice(0, 10); // 정확 일치 우선(공용 랭킹)
          var html = agView.map(function (o, i) { return '<button type="button" class="' + agRowCls + '" data-agidx="' + i + '"><span class="truncate text-fg">' + esc(o.name) + '</span></button>'; }).join("");
          if (q && !agView.some(function (o) { return String(o.name).toLowerCase() === q; })) html += '<button type="button" class="' + agRowCls + ' text-primary" data-agnew="1"><span class="truncate">＋ \'' + esc(agInput.value.trim()) + '\'(으)로 새 소속사 등록</span><span class="shrink-0 text-xs text-muted">새로 등록</span></button>';
          agPop.innerHTML = html || '<div class="px-3 py-2 text-sm text-muted">이름을 입력해 새 소속사로 등록</div>'; agPop.classList.remove("hidden");
        }
        agInput.addEventListener("focus", agRender);
        agInput.addEventListener("click", agRender);
        agInput.addEventListener("input", agRender);
        agInput.addEventListener("blur", function () { setTimeout(agHide, 150); });
        agPop.addEventListener("mousedown", function (e) { e.preventDefault(); });
        agPop.addEventListener("click", function (e) {
          var b = e.target.closest("button"); if (!b) return;
          if (b.hasAttribute("data-agidx")) { var o = agView[Number(b.getAttribute("data-agidx"))]; agInput.value = o.name; agHide(); }
          else if (b.hasAttribute("data-agnew")) {
            var nm = agInput.value.trim(); if (!nm) return;
            b.disabled = true;
            var body = new URLSearchParams(); body.append("type", "company"); body.append("name", nm);
            fetch("/clients", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", "X-Requested-With": "fetch" }, body: body.toString() })
              .then(function (r) { return r.ok ? r.json() : null; })
              .then(function (d) { if (!d || !d.ok) throw new Error("fail"); agInput.value = d.name; announceParty({ kind: "company", id: d.id, name: d.name }); agHide(); })
              .catch(function () { b.disabled = false; });
          }
        });
        comboKbdNav(agInput, agPop); // 소속사 미니콤보도 방향키·엔터 선택
      }

      // 소속 그룹 미니 콤보(2026-07-14 — 개인 아티스트를 등록하면서 그 자리에서 밴드·팀 멤버로 연결).
      // 소속사 콤보와 같은 골격: 검색 + '＋ 새 그룹 등록'(fetch POST /clients type=group) → hidden group_id.
      var grInput = modal.querySelector("[data-am-group-input]"), grHid = modal.querySelector("[data-am-group-id]"),
          grPop = modal.querySelector("[data-am-group-pop]"), grOptsEl = modal.querySelector("[data-am-group-options]");
      var grOpts = []; try { grOpts = JSON.parse((grOptsEl && grOptsEl.textContent) || "[]"); } catch (e) { grOpts = []; }
      document.addEventListener("party-created", function (e) { var p = e.detail; if (!p || p.kind !== "group") return; if (!grOpts.some(function (o) { return String(o.id) === String(p.id); })) grOpts.push({ id: p.id, name: p.name }); }); // 새 그룹 → 옵션에 반영
      if (grInput && grHid && grPop) {
        var grRowCls = "flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-elevated";
        var grView = [];
        function grHide() { grPop.classList.add("hidden"); }
        function grRender() {
          var q = grInput.value.trim().toLowerCase();
          grView = (q ? comboRankSort(grOpts, q, function (o) { return [o.name]; }) : grOpts).slice(0, 10);
          var html = grView.map(function (o, i) { return '<button type="button" class="' + grRowCls + '" data-gridx="' + i + '"><span class="truncate text-fg">' + esc(o.name) + '</span></button>'; }).join("");
          if (q && !grView.some(function (o) { return String(o.name).toLowerCase() === q; })) html += '<button type="button" class="' + grRowCls + ' text-primary" data-grnew="1"><span class="truncate">＋ \'' + esc(grInput.value.trim()) + '\'(으)로 새 그룹 등록</span><span class="shrink-0 text-xs text-muted">새로 등록</span></button>';
          grPop.innerHTML = html || '<div class="px-3 py-2 text-sm text-muted">이름을 입력해 새 그룹으로 등록</div>'; grPop.classList.remove("hidden");
        }
        grInput.addEventListener("focus", grRender);
        grInput.addEventListener("click", grRender);
        grInput.addEventListener("input", function () { grHid.value = ""; grRender(); }); // 타이핑 중 id 해제
        grInput.addEventListener("blur", function () { setTimeout(grHide, 150); });
        grPop.addEventListener("mousedown", function (e) { e.preventDefault(); });
        grPop.addEventListener("click", function (e) {
          var b = e.target.closest("button"); if (!b) return;
          if (b.hasAttribute("data-gridx")) { var o = grView[Number(b.getAttribute("data-gridx"))]; grInput.value = o.name; grHid.value = o.id; grHide(); }
          else if (b.hasAttribute("data-grnew")) {
            var nm = grInput.value.trim(); if (!nm) return;
            b.disabled = true;
            var body = new URLSearchParams(); body.append("type", "group"); body.append("name", nm);
            fetch("/clients", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", "X-Requested-With": "fetch" }, body: body.toString() })
              .then(function (r) { return r.ok ? r.json() : null; })
              .then(function (d) { if (!d || !d.ok) throw new Error("fail"); grHid.value = d.id; grInput.value = d.name; announceParty({ kind: "group", id: d.id, name: d.name, isArtist: true }); grHide(); })
              .catch(function () { b.disabled = false; });
          }
        });
        comboKbdNav(grInput, grPop);
      }
      // 모달 안에서 엔터 → 바깥 프로젝트 폼 제출 방지 + '등록'(mSave) 실행(소속사 콤보가 이미 처리했으면 스킵)
      modal.addEventListener("keydown", function (e) {
        if (e.isComposing || e.keyCode === 229) return; // 한글 IME 조합 중 엔터(조합 확정용)는 무시
        if (e.key !== "Enter" || e.defaultPrevented || (e.target && e.target.tagName === "TEXTAREA")) return;
        e.preventDefault(); mSave.click();
      });
    }

    input.addEventListener("focus", render);
    input.addEventListener("click", render);
    input.addEventListener("input", render); // 칩 모드: 입력칸은 검색 전용(제출값은 칩 hidden)
    // 방향키 이동 + 엔터 선택(ESC 닫기). 드롭다운 열려 있을 때만 가로챔 — 아니면 폼 기본 동작.
    input.addEventListener("keydown", function (e) {
      if (e.isComposing || e.keyCode === 229) return; // 한글 IME 조합 중 키(엔터=조합 확정 등)는 무시
      if (e.key === "ArrowDown") { e.preventDefault(); if (pop.classList.contains("hidden")) render(); else setHi(hi + 1); }
      else if (e.key === "ArrowUp") { e.preventDefault(); if (!pop.classList.contains("hidden")) setHi(hi - 1); }
      else if (e.key === "Enter" && !pop.classList.contains("hidden")) {
        var rs = rowEls();
        if (hi >= 0 && rs[hi]) {
          e.preventDefault(); // 폼 제출 방지하고 하이라이트 항목 선택
          var b = rs[hi];
          if (b.hasAttribute("data-idx")) pick(view[Number(b.getAttribute("data-idx"))]);
          else if (b.hasAttribute("data-new")) openModal();
        }
      } else if (e.key === "Escape") { hide(); }
    });
    input.addEventListener("blur", function () { setTimeout(hide, 150); }); // 항목 클릭 여유
    pop.addEventListener("mousedown", function (e) { e.preventDefault(); }); // 클릭 전 blur 방지
    pop.addEventListener("mousemove", function (e) { var b = e.target.closest("button"); if (!b) return; var rs = rowEls(); for (var i = 0; i < rs.length; i++) if (rs[i] === b && i !== hi) { setHi(i); break; } }); // 마우스 올린 항목으로 하이라이트 동기화
    pop.addEventListener("click", function (e) {
      var b = e.target.closest("button"); if (!b) return;
      if (b.hasAttribute("data-idx")) pick(view[Number(b.getAttribute("data-idx"))]);
      else if (b.hasAttribute("data-new")) openModal(); // 새 아티스트 등록 → 간이 모달
      else if (b.hasAttribute("data-search")) input.focus();
    });
    // 칩 ✕ 클릭(위임) + 빈 입력 백스페이스 = 마지막 칩 삭제(Gmail 동작).
    if (chipBox) {
      chipBox.addEventListener("click", function (e) {
        var x = e.target.closest("[data-artist-chip-remove]");
        if (x) { e.preventDefault(); removeChip(x.closest("[data-artist-chip]")); input.focus(); }
      });
      chipBox.addEventListener("mousedown", function (e) { if (e.target === chipBox) { e.preventDefault(); input.focus(); } });
      input.addEventListener("keydown", function (e) {
        if (e.isComposing || e.keyCode === 229) return; // 한글 IME 조합 중(함정 #18)
        if (e.key !== "Backspace" || input.value !== "") return;
        var list = chipList();
        if (list.length) { e.preventDefault(); removeChip(list[list.length - 1]); }
      });
    }
  });
})();

// 업체 콤보([data-company-combo]): 소속사/레이블·제작사/운영사 — 타이핑=기존 업체 검색, 빈 입력=[＋새 등록].
// 값은 업체명 TEXT(저장 시 ensureCompanyParty가 찾/생성). '새 등록'=간이 모달(fetch 생성 → 이름 채움).
(function () {
  "use strict";
  Array.prototype.forEach.call(document.querySelectorAll("[data-company-combo]"), function (root) {
    var input = root.querySelector("[data-cc-input]");
    var hidCC = root.querySelector("[data-cc-hidden]"); // 제출용 업체명(보이는 칸은 name 없음 — Chrome 자동완성 회피)
    var hidPid = root.querySelector("[data-cc-party-id]"); // (선택) 사람/회사 선택 시 party id — 제작/운영에 관계자·개인 허용
    var pop = root.querySelector("[data-cc-pop]");
    var multi = root.hasAttribute("data-cc-multi");
    var chipBox = root.querySelector("[data-cc-chips]");
    var idField = root.getAttribute("data-cc-id-field") || "company_id";
    var nameField = root.getAttribute("data-cc-name-field") || "company";
    var dataEl = root.querySelector("[data-cc-options]");
    var modal = root.querySelector("[data-cc-modal]");
    if (!input || !pop || !dataEl) return;
    var opts = [];
    try { opts = JSON.parse(dataEl.textContent || "[]"); } catch (e) { opts = []; }
    root.__ccOpts = opts; // fillAgency 등 외부에서 새 소속사를 옵션에 추가할 수 있게 노출
    document.addEventListener("party-created", function (e) { // 어디서든 새 party 생성되면 이 콤보 옵션에 추가(함정 #20)
      var p = e.detail; if (!p) return;
      if (p.kind === "company") {
        if (opts.some(function (o) { return String(o.name) === String(p.name); })) return;
        opts.push({ id: p.id, name: p.name, sub: "조직", kind: "company" });
      } else if (p.kind === "person" && hidPid) {
        // 사람 허용 콤보(제작/운영)만 — 다른 콤보(담당자 등)에서 만든 새 사람도 즉시 검색되게(재검색 시 '새 업체 등록' 유도로 중복 생성되던 클래스).
        if (opts.some(function (o) { return String(o.id) === String(p.id) && o.kind === "person"; })) return;
        var nm = p.realName || p.name; // 간이 등록 브로드캐스트(name=활동명·realName=본명) 정규화 — personCombo 리스너와 동일
        var alt = p.realName ? p.name : (p.activity || "");
        opts.push({ id: p.id, name: nm, sub: p.company || "관계자", kind: "person", alt: alt, honorific: "" });
      }
    });
    var view = [];
    var rowCls = "flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-elevated";
    function hide() { pop.classList.add("hidden"); input.setAttribute("aria-expanded", "false"); }
    function show() { pop.classList.remove("hidden"); input.setAttribute("aria-expanded", "true"); }
    function fireInput() { input.dispatchEvent(new Event("input", { bubbles: true })); }
    
    function chipEl(o) {
      var label = o.name;
      var span = document.createElement("span");
      // 서버 companyChip과 같은 클래스 — 한 줄 유지(shrink-0 + max-w). 갈리면 새로 담은 칩만 줄바꿈한다.
      span.className = "inline-flex max-w-[12rem] shrink-0 items-center gap-1 rounded-full border border-border bg-elevated py-0.5 pl-2.5 pr-1 text-sm";
      span.setAttribute("data-cc-chip", ""); span.setAttribute("title", label);
      var t = document.createElement("span"); t.className = "truncate"; t.textContent = label; span.appendChild(t);
      var hi = document.createElement("input"); hi.type = "hidden"; hi.name = idField; hi.value = o.id ? String(o.id) : ""; hi.setAttribute("data-cc-chip-id", ""); span.appendChild(hi);
      var hn = document.createElement("input"); hn.type = "hidden"; hn.name = nameField; hn.value = o.name || ""; hn.setAttribute("data-cc-chip-name", ""); span.appendChild(hn);
      var x = document.createElement("button"); x.type = "button";
      x.className = "flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-muted hover:bg-border hover:text-fg";
      x.setAttribute("data-cc-chip-remove", ""); x.setAttribute("aria-label", label + " 제거"); x.textContent = "✕";
      span.appendChild(x);
      return span;
    }
    function chipList() { return chipBox ? Array.prototype.slice.call(chipBox.querySelectorAll("[data-cc-chip]")) : []; }
    // 칩이 있으면 남는 폭이 좁아 긴 안내가 잘린다 — 서버 렌더와 같은 규칙으로 짧게(2026-07-31).
    function syncPlaceholder() {
      var e = root.getAttribute("data-cc-ph-empty"), m = root.getAttribute("data-cc-ph-more");
      if (e && m) input.placeholder = chipList().length ? m : e;
    }
    function chipsChanged() { syncPlaceholder(); if (input.form) input.form.dispatchEvent(new Event("change", { bubbles: true })); }
    function addChip(o) {
      if (!chipBox || !o) return;
      if (chipHas(o)) { input.value = ""; return; }
      chipBox.insertBefore(chipEl(o), input);
      input.value = ""; chipsChanged();
    }
    function removeChip(chip) { if (chip && chip.parentNode) { chip.parentNode.removeChild(chip); chipsChanged(); } }
    function chipKeys(chip) {
      var id = chip.querySelector("[data-cc-chip-id]"), nm = chip.querySelector("[data-cc-chip-name]");
      return { id: id ? String(id.value || "") : "", name: nm ? String(nm.value || "").trim().toLowerCase() : "" };
    }
    function chipHas(o) {
      return chipList().some(function (c) {
        var k = chipKeys(c);
        if (k.id && o.id) return String(k.id) === String(o.id);
        return k.name && k.name === String(o.name || "").trim().toLowerCase();
      });
    }
    function isChosen(o) { return multi && chipHas(o); }

    // 사람(관계자·개인) 옵션 표시 라벨 = 본명 호칭 (활동명) — personCombo labelOf와 동일 형식(아티스트면 활동명 병기, 2026-07-05). 회사는 name 그대로.
    function dispOf(o) {
      if (!o || o.kind !== "person") return o ? String(o.name || "") : "";
      var n = String(o.name || ""); var h = o.honorific ? String(o.honorific).trim() : ""; var a = o.alt ? String(o.alt).trim() : "";
      var s = (h && n.slice(-h.length) !== h) ? n + " " + h : n;
      return a && a !== n ? s + " (" + a + ")" : s;
    }
    function newRow(nm) {
      var label = nm ? "'" + esc(nm) + "'(으)로 새 업체 등록" : "새 업체 등록";
      return '<button type="button" class="' + rowCls + ' text-primary" data-new="1"><span class="truncate">＋ ' + label + '</span><span class="shrink-0 text-xs text-muted">새로 등록</span></button>';
    }
    function render() {
      var q = input.value.trim().toLowerCase();
      var html = "";
      if (!q) { view = []; html = newRow(""); }
      else {
        // 이름 또는 표시 라벨(활동명 포함)로 검색 — 아티스트를 활동명으로도 찾게.
        view = comboRankSort(opts.filter(function (o) { return !isChosen(o); }), q, function (o) { return [o.name, dispOf(o), o.alt]; }).slice(0, 12); // 이름 > 표시 라벨 > 활동명(공용 랭킹)
        html = view.map(function (o, i) { return '<button type="button" class="' + rowCls + '" data-idx="' + i + '"><span class="truncate text-fg">' + esc(dispOf(o)) + '</span><span class="shrink-0 text-xs text-muted">' + esc(o.sub || "") + '</span></button>'; }).join("");
        var exact = function (o) { return String(o.name).toLowerCase() === q || dispOf(o).toLowerCase() === q; };
        var dupe = multi && opts.some(function (o) { return isChosen(o) && exact(o); });
        if (!dupe && !view.some(exact)) html += newRow(input.value.trim());
      }
      pop.innerHTML = html; show();
    }
    function openModal() {
      if (!modal) { hide(); return; }
      var n = modal.querySelector("[data-cc-name]"); n.value = input.value.trim();
      ["[data-cc-biz]", "[data-cc-owner]"].forEach(function (s) { var el = modal.querySelector(s); if (el) el.value = ""; });
      var ownBox0 = modal.querySelector("[data-cc-owner-chips]"); // 대표자 칩 초기화(공동대표)
      if (ownBox0) {
        Array.prototype.forEach.call(ownBox0.querySelectorAll("[data-cc-owner-chip]"), function (c) { c.remove(); });
        var ownIn0 = ownBox0.querySelector("[data-cc-owner]");
        if (ownIn0) ownIn0.placeholder = "이름 검색 또는 새로 등록"; // 칩 없으면 안내문 복구
      }
      var ownPop0 = modal.querySelector("[data-cc-owner-pop]"); if (ownPop0) ownPop0.classList.add("hidden");
      modal.querySelector("[data-cc-err]").classList.add("hidden");
      modal.classList.remove("hidden"); modal.classList.add("flex"); hide(); n.focus();
    }
    if (modal) {
      var cSave = modal.querySelector("[data-cc-save]"), cCancel = modal.querySelector("[data-cc-cancel]");
      var closeModal = function () { modal.classList.add("hidden"); modal.classList.remove("flex"); };
      cCancel.addEventListener("click", closeModal);
      // 배경 클릭 닫기 — 단, 텍스트 드래그 선택이 모달 배경에서 끝난 경우(mousedown은 안쪽, mouseup=click은 배경)는
      // 닫지 않는다(2026-07-06 사용자 리포트: 이름 전체 선택하려 드래그했는데 마우스를 뗀 지점이 모달 밖이라 닫히던 버그).
      // click 이벤트의 target은 mousedown·mouseup의 공통 조상이라, 드래그가 배경까지 번지면 안쪽에서 시작했어도
      // target===modal이 될 수 있음 — mousedown도 배경에서 시작했을 때만 진짜 배경 클릭으로 간주.
      var mdOnBackdrop = false;
      modal.addEventListener("mousedown", function (e) { mdOnBackdrop = e.target === modal; });
      modal.addEventListener("click", function (e) { if (e.target === modal && mdOnBackdrop) closeModal(); });
      cSave.addEventListener("click", function () {
        var nm = modal.querySelector("[data-cc-name]").value.trim();
        var err = modal.querySelector("[data-cc-err]");
        if (!nm) { err.textContent = "업체명을 입력하세요."; err.classList.remove("hidden"); return; }
        var body = new URLSearchParams();
        body.append("type", "company"); body.append("name", nm);
        if (modal.querySelector("[data-cc-agency]").checked) body.append("roles", "소속사/레이블");
        if (modal.querySelector("[data-cc-prod]").checked) body.append("roles", "제작사");
        var biz = modal.querySelector("[data-cc-biz]").value.trim(); if (biz) body.append("biz_no", biz);
        // 대표자 칩(공동대표) — 서버 resolveOwnerIds가 owner_id/owner_name 인덱스 페어링으로 해석.
        var ownBox1 = modal.querySelector("[data-cc-owner-chips]");
        if (ownBox1) Array.prototype.forEach.call(ownBox1.querySelectorAll("[data-cc-owner-chip]"), function (c) {
          body.append("owner_name", c.getAttribute("data-cc-owner-chip-name") || "");
          body.append("owner_id", c.getAttribute("data-cc-owner-chip-id") || "");
        }); // 대표자 콤보에서 선택/등록한 사람 id(정확 연결·중복 방지)
        cSave.disabled = true; err.classList.add("hidden");
        fetch("/clients", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", "X-Requested-With": "fetch" }, body: body.toString() })
          .then(function (r) { return r.ok ? r.json() : null; })
          // ⚠️ 2026-07-15 버그수정: 여기서 옛 단일 대표자 hidden(ownerIdEl·owner)을 참조하고 있었는데, 공동대표 칩 전환
          // (2026-07-10)에서 그 변수들이 사라져 **정의되지 않은 식별자 참조 → ReferenceError**가 났다. 예외가 아래 catch로
          // 빠지면서 서버는 업체를 정상 생성했는데도 화면엔 '등록 실패'가 떴고, 사용자가 다시 누를수록 같은 업체가 하나씩
          // 더 생겼다(뮤직팜 3중 등록의 진짜 원인). 대표자 브로드캐스트는 대표자 미니콤보의 '새 연락처 등록'이 이미 담당한다.
          .then(function (d) {
            if (!d || !d.ok) throw new Error("fail");
            announceParty({ kind: "company", id: d.id, name: d.name });
            if (multi) {
              addChip({ id: d.id, name: d.name });
            } else {
              input.value = d.name;
            }
            closeModal();
            fireInput();
            if (hidPid && !multi) hidPid.value = d.id; // 새 회사 id를 party-id 필드에도(fireInput 뒤에 — 타이핑 해제로 지워지지 않게)
            hide();
            if (window.__toast) window.__toast(d.name + (d.existing ? " (기존 업체에 연결)" : " 등록됨"));
          })
          .catch(function () { err.textContent = "등록 실패 — 다시 시도하세요."; err.classList.remove("hidden"); })
          .then(function () { cSave.disabled = false; });
      });
      // 대표자 미니콤보(모달 내부): 타이핑 검색(사람) + '＋ 새 연락처 등록'. 선택은 칩으로 담긴다(공동대표, 2026-07-10).
      var ownInput = modal.querySelector("[data-cc-owner]"), ownBox = modal.querySelector("[data-cc-owner-chips]"),
          ownPop = modal.querySelector("[data-cc-owner-pop]"), ownOptsEl = modal.querySelector("[data-cc-owner-options]");
      var ownOpts = []; try { ownOpts = JSON.parse((ownOptsEl && ownOptsEl.textContent) || "[]"); } catch (e) { ownOpts = []; }
      document.addEventListener("party-created", function (e) { var p = e.detail; if (!p || p.kind !== "person") return; if (!ownOpts.some(function (o) { return String(o.id) === String(p.id); })) ownOpts.push({ id: p.id, name: p.name }); }); // 새 사람 → 대표자 미니콤보 옵션에 추가
      if (ownInput && ownBox && ownPop) {
        var ownRowCls = "flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-elevated";
        var ownView = [];
        function ownChips() { return Array.prototype.slice.call(ownBox.querySelectorAll("[data-cc-owner-chip]")); }
        function ownSyncPh() { ownInput.placeholder = ownChips().length ? "" : "이름 검색 또는 새로 등록"; } // 칩 있으면 안내문 숨김
        function ownAdd(name, id) {
          if (!name) return;
          if (ownChips().some(function (c) { return (c.getAttribute("data-cc-owner-chip-name") || "").toLowerCase() === name.toLowerCase(); })) { ownInput.value = ""; return; }
          var span = document.createElement("span");
          span.className = "inline-flex max-w-full items-center gap-1 rounded-full border border-border bg-elevated py-0.5 pl-2.5 pr-1 text-sm";
          span.setAttribute("data-cc-owner-chip", "");
          span.setAttribute("data-cc-owner-chip-name", name);
          span.setAttribute("data-cc-owner-chip-id", id ? String(id) : "");
          var t = document.createElement("span"); t.className = "truncate"; t.textContent = name; span.appendChild(t);
          var x = document.createElement("button"); x.type = "button";
          x.className = "flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-muted hover:bg-border hover:text-fg";
          x.setAttribute("data-cc-owner-chip-remove", ""); x.setAttribute("aria-label", name + " 제거"); x.textContent = "✕";
          span.appendChild(x);
          ownBox.insertBefore(span, ownInput);
          ownInput.value = "";
          ownSyncPh();
        }
        ownBox.addEventListener("click", function (e) {
          var x = e.target.closest("[data-cc-owner-chip-remove]");
          if (x) { e.preventDefault(); x.closest("[data-cc-owner-chip]").remove(); ownSyncPh(); ownInput.focus(); }
        });
        ownInput.addEventListener("keydown", function (e) {
          if (e.isComposing || e.keyCode === 229) return; // 한글 IME 조합 중(함정 #18)
          if (e.key !== "Backspace" || ownInput.value !== "") return;
          var list = ownChips();
          if (list.length) { e.preventDefault(); list[list.length - 1].remove(); ownSyncPh(); }
        });
        function ownHide() { ownPop.classList.add("hidden"); }
        function ownRender() {
          var q = ownInput.value.trim().toLowerCase();
          ownView = (q ? comboRankSort(ownOpts, q, function (o) { return [o.name]; }) : ownOpts).slice(0, 10); // 정확 일치 우선(공용 랭킹)
          var html = ownView.map(function (o, i) { return '<button type="button" class="' + ownRowCls + '" data-owneridx="' + i + '"><span class="truncate text-fg">' + esc(o.name) + '</span></button>'; }).join("");
          if (q && !ownView.some(function (o) { return String(o.name).toLowerCase() === q; })) html += '<button type="button" class="' + ownRowCls + ' text-primary" data-ownernew="1"><span class="truncate">＋ \'' + esc(ownInput.value.trim()) + '\'(으)로 새 연락처 등록</span><span class="shrink-0 text-xs text-muted">새로 등록</span></button>';
          ownPop.innerHTML = html || '<div class="px-3 py-2 text-sm text-muted">이름을 입력해 새 연락처로 등록</div>'; ownPop.classList.remove("hidden");
        }
        ownInput.addEventListener("focus", ownRender);
        ownInput.addEventListener("click", ownRender);
        ownInput.addEventListener("input", ownRender); // 입력칸은 검색 전용(값은 칩이 보유)
        ownInput.addEventListener("blur", function () { setTimeout(ownHide, 150); });
        ownPop.addEventListener("mousedown", function (e) { e.preventDefault(); });
        ownPop.addEventListener("click", function (e) {
          var b = e.target.closest("button"); if (!b) return;
          if (b.hasAttribute("data-owneridx")) { var o = ownView[Number(b.getAttribute("data-owneridx"))]; ownAdd(o.name, o.id); ownHide(); }
          else if (b.hasAttribute("data-ownernew")) {
            var nm = ownInput.value.trim(); if (!nm) return;
            b.disabled = true;
            var body2 = new URLSearchParams(); body2.append("name", nm);
            fetch("/contacts", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", "X-Requested-With": "fetch" }, body: body2.toString() })
              .then(function (r) { return r.ok ? r.json() : null; })
              .then(function (d) { if (!d || !d.ok) throw new Error("fail"); ownAdd(d.name, d.id); announceParty({ kind: "person", id: d.id, name: d.name }); ownHide(); })
              .catch(function () { b.disabled = false; });
          }
        });
        comboKbdNav(ownInput, ownPop); // 방향키·엔터 선택
      }
      // 모달 안에서 엔터 → 바깥 폼 제출 방지 + '등록'(cSave) 실행
      modal.addEventListener("keydown", function (e) {
        if (e.isComposing || e.keyCode === 229) return; // 한글 IME 조합 중 엔터(조합 확정용)는 무시
        if (e.key !== "Enter" || e.defaultPrevented || (e.target && e.target.tagName === "TEXTAREA")) return;
        e.preventDefault(); cSave.click();
      });
    }
    input.addEventListener("focus", render);
    input.addEventListener("click", render);
    input.addEventListener("input", function () {
      render();
      if (multi) return;
      if (hidCC) hidCC.value = input.value; // 제출용 숨김 업체명 동기화(타이핑·pick·모달 모두 fireInput로 도달)
      if (hidPid) {
        // 순수 이름/표시 라벨과 정확 일치(유일)하면 id 유지 — pick이 라벨을 넣거나 라벨을 직접 타이핑해도 선택이 안 풀리게(personCombo와 대칭).
        var v = input.value.trim().toLowerCase();
        var ms = v ? opts.filter(function (o) { return dispOf(o).toLowerCase() === v || String(o.name).toLowerCase() === v; }) : [];
        hidPid.value = ms.length === 1 && ms[0].id != null ? ms[0].id : "";
      }
    });
    input.addEventListener("blur", function () { setTimeout(hide, 150); });
    pop.addEventListener("mousedown", function (e) { e.preventDefault(); });
    pop.addEventListener("click", function (e) {
      var b = e.target.closest("button"); if (!b) return;
      if (b.hasAttribute("data-idx")) {
        var o = view[Number(b.getAttribute("data-idx"))];
        if (multi) {
          addChip(o); fireInput(); hide();
        } else {
          input.value = dispOf(o); fireInput(); if (hidPid) hidPid.value = o.id || ""; hide(); // fireInput이 hidPid를 지우므로 그 다음에 세팅(사람/회사 id 확정)
          // 제작/운영에 개인(사람) 선택 → 고객측 담당자 자동 채움(비어있을 때만 — 이미 지정한 담당자는 존중). 2026-07-05.
          if (o.kind === "person" && hidPid) {
            var form = root.closest && root.closest("form");
            var pc = form && form.querySelector("[data-person-combo]");
            if (pc && pc.__pcSetById && pc.__pcHasValue && !pc.__pcHasValue()) pc.__pcSetById(o.id);
          }
        }
      } else if (b.hasAttribute("data-new")) openModal();
    });
    comboKbdNav(input, pop); // 방향키 이동·엔터 선택
    if (multi && chipBox) {
      chipBox.addEventListener("click", function (e) {
        var x = e.target.closest("[data-cc-chip-remove]");
        if (x) { e.preventDefault(); removeChip(x.closest("[data-cc-chip]")); input.focus(); }
      });
      input.addEventListener("keydown", function (e) {
        if (e.isComposing || e.keyCode === 229) return;
        if (e.key !== "Backspace" || input.value !== "") return;
        var list = chipList();
        if (list.length) { e.preventDefault(); removeChip(list[list.length - 1]); }
      });
      chipBox.addEventListener("mousedown", function (e) { if (e.target === chipBox) { e.preventDefault(); input.focus(); } });
    }
  });
})();

// 사람(연락처) 검색 콤보([data-person-combo]): 타이핑=기존 담당자 검색(전화·소속 표시), 빈 입력=[＋새 담당자 등록].
// 고객측 담당자·세션 디렉터(동적 다중 행)·클라이언트 담당자 공용. hidden id 동기화, '새 등록'=모달(fetch POST /contacts).
// window.__initPersonCombos(container)로 정적/동적 행 모두 초기화(디렉터 '+추가' clone도).
(function () {
  "use strict";
  function initOne(root) {
    if (root.__pcInit) return; // 중복 초기화 방지(동적 행 재스캔 대비)
    root.__pcInit = true;
    var input = root.querySelector("[data-pc-input]");
    var hid = root.querySelector("[data-pc-id]");
    var hidName = root.querySelector("[data-pc-name-hidden]"); // 제출용 이름(보이는 칸은 name 없음 — Chrome 자동완성 회피)
    var pop = root.querySelector("[data-pc-pop]");
    var info = root.querySelector("[data-pc-info]");
    // multi = Gmail식 칩 모드(2026-07-10, 옛 콤마 텍스트 방식 대체) — 선택된 사람은 한 덩어리 배지, ✕/백스페이스로 통째 삭제.
    // 제출은 칩마다 hidden(idField=당사자 id·신규는 빈값 / nameField=순수 본명) 쌍 → 서버가 인덱스 페어링으로 해석.
    var multi = root.hasAttribute("data-pc-multi");
    var chipBox = root.querySelector("[data-pc-chips]");
    var idField = root.getAttribute("data-pc-id-field") || "contact_id";
    var nameField = root.getAttribute("data-pc-name-field") || "contact_name";
    // 옵션: 인라인(data-pc-options) 또는 페이지 공유 스크립트(data-pc-options-ref로 참조, 중복 임베드 제거)
    var refId = root.getAttribute("data-pc-options-ref");
    var dataEl = refId ? document.getElementById(refId) : root.querySelector("[data-pc-options]");
    var modal = root.querySelector("[data-pc-modal]");
    if (!input || !pop || (!multi && !hid)) return; // dataEl 없어도 진행(옵션 빈 배열 — '새 등록'은 가능). multi는 hidden id 대신 칩이 값을 갖는다
    var opts = [];
    try { opts = JSON.parse((dataEl && dataEl.textContent) || "[]"); } catch (e) { opts = []; }
    document.addEventListener("party-created", function (e) { // 어디서든 새 사람 생성/갱신되면 이 담당자 콤보 옵션에 반영
      var p = e.detail; if (!p || p.kind !== "person") return;
      var ex = opts.filter(function (o) { return String(o.id) === String(p.id); })[0];
      if (ex) { if (p.company) ex.company = p.company; if (p.job_title) ex.job_title = p.job_title; if (p.phone) ex.phone = p.phone; if (p.realName && !ex.alt) ex.alt = p.realName; return; } // 기존 항목 갱신(소속·직책·본명 등)
      // 아티스트 간이 등록 브로드캐스트는 name=활동명·realName=본명 → 담당자는 본명 우선 표시, 활동명은 검색 보조(둘 다 검색되게).
      var pcPrimary = p.realName || p.name;
      var pcAlt = p.realName ? p.name : (p.activity || "");
      opts.push({ id: p.id, name: pcPrimary, alt: pcAlt, phone: p.phone || "", email: p.email || "", company: p.company || "", job_title: p.job_title || "", group: p.group || "" });
    });
    var view = [];
    var rowCls = "flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-elevated";
    function hide() { pop.classList.add("hidden"); input.setAttribute("aria-expanded", "false"); }
    function show() { pop.classList.remove("hidden"); input.setAttribute("aria-expanded", "true"); }
    function fireInput() { input.dispatchEvent(new Event("input", { bubbles: true })); }
    function subOf(o) { return [o.email || o.phone, o.group || o.company].filter(Boolean).join(" · "); } // Gmail식 2줄 부제: 이메일(없으면 전화) · 소속

    // ── 칩(선택된 사람 한 덩어리) — 서버 personChip(views.js)과 마크업 형식 동일 ──
    function chipEl(o) {
      var label = labelOf(o);
      var span = document.createElement("span");
      span.className = "inline-flex max-w-full items-center gap-1 rounded-full border border-border bg-elevated py-0.5 pl-2.5 pr-1 text-sm";
      span.setAttribute("data-pc-chip", "");
      var t = document.createElement("span"); t.className = "truncate"; t.textContent = label; span.appendChild(t);
      var hi = document.createElement("input"); hi.type = "hidden"; hi.name = idField; hi.value = o.id ? String(o.id) : ""; hi.setAttribute("data-pc-chip-id", ""); span.appendChild(hi);
      var hn = document.createElement("input"); hn.type = "hidden"; hn.name = nameField; hn.value = o.name || ""; hn.setAttribute("data-pc-chip-name", ""); span.appendChild(hn);
      var x = document.createElement("button"); x.type = "button";
      x.className = "flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-muted hover:bg-border hover:text-fg";
      x.setAttribute("data-pc-chip-remove", ""); x.setAttribute("aria-label", label + " 제거"); x.textContent = "✕";
      span.appendChild(x);
      return span;
    }
    function chipList() { return chipBox ? Array.prototype.slice.call(chipBox.querySelectorAll("[data-pc-chip]")) : []; }
    // 칩 변경은 클릭으로 폼 데이터를 바꾸므로 dirty 감시(input/change만 봄)에 수동 통지 — 함정 #23.
    function chipsChanged() { if (input.form) input.form.dispatchEvent(new Event("change", { bubbles: true })); }
    function addChip(o) {
      if (!chipBox || !o) return;
      if (chipHas(o)) { input.value = ""; return; } // 이미 담긴 사람은 중복 추가 안 함
      chipBox.insertBefore(chipEl(o), input);
      input.value = ""; chipsChanged();
    }
    function removeChip(chip) { if (chip && chip.parentNode) { chip.parentNode.removeChild(chip); chipsChanged(); } }
    function chipKeys(chip) {
      var id = chip.querySelector("[data-pc-chip-id]"), nm = chip.querySelector("[data-pc-chip-name]");
      return { id: id ? String(id.value || "") : "", name: nm ? String(nm.value || "").trim().toLowerCase() : "" };
    }
    /** 이 사람이 이미 칩으로 담겨 있나 — id 우선(정확), 신규(빈 id) 칩은 본명으로 비교. */
    function chipHas(o) {
      return chipList().some(function (c) {
        var k = chipKeys(c);
        if (k.id && o.id) return String(k.id) === String(o.id);
        return k.name && k.name === String(o.name || "").trim().toLowerCase();
      });
    }
    // 표시 라벨 = 본명 + 호칭 + (활동명) — 아티스트 병기 + 선택 후 필드에 호칭 표기(2026-07-05, 청구서 제외). 제출용 숨김 이름은 순수 본명(input 핸들러가 분리 동기화). 서버 shown과 형식 동일.
    // name 필드가 이미 호칭으로 끝나면(resolveDisplayName이 성+이름+호칭으로 조립한 경우) 중복 안 붙임.
    function labelOf(o) { if (!o) return ""; var n = String(o.name || ""); var h = o.honorific ? String(o.honorific).trim() : ""; var a = o.alt ? String(o.alt).trim() : ""; var s = (h && n.slice(-h.length) !== h) ? n + " " + h : n; return a && a !== n ? s + " (" + a + ")" : s; }
    function setInfo(o, isNew) {
      while (info.firstChild) info.removeChild(info.firstChild);
      var nodes = [];
      if (o && o.phone) { var a = document.createElement("button"); a.type = "button"; a.setAttribute("data-copy", o.phone); a.title = "클릭하면 복사됩니다"; a.textContent = "☎ " + o.phone; a.className = "copyable font-medium text-info"; nodes.push(a); }
      if (o && o.email) { var em = document.createElement("button"); em.type = "button"; em.setAttribute("data-copy", o.email); em.title = "클릭하면 복사됩니다"; em.textContent = "✉ " + o.email; em.className = "copyable text-info"; nodes.push(em); }
      // 소속 = 그룹 또는 회사 + 직책(예: '(주)크레오엔터테인먼트 대표')
      var org = o ? (o.group || o.company || "") : "";
      var aff = (org + (o && o.job_title ? " " + o.job_title : "")).trim();
      if (aff) { var s = document.createElement("span"); s.textContent = "소속: " + aff; nodes.push(s); }
      if (nodes.length) { nodes.forEach(function (n, i) { if (i > 0) info.appendChild(document.createTextNode("   ·   ")); info.appendChild(n); }); info.classList.remove("hidden"); }
      else if (isNew) { info.textContent = "새 연락처로 등록됩니다."; info.classList.remove("hidden"); }
      else { info.classList.add("hidden"); }
    }
    var entity = root.getAttribute("data-pc-entity") || "담당자";
    function newRow(nm) {
      var label = nm ? "'" + esc(nm) + "'(으)로 새 " + esc(entity) + " 등록" : "새 " + esc(entity) + " 등록";
      return '<button type="button" class="' + rowCls + ' text-primary" data-new="1"><span class="truncate">＋ ' + label + '</span><span class="shrink-0 text-xs text-muted">새로 등록</span></button>';
    }
    // 이미 칩으로 담긴 사람은 후보에서 제외(회사명도 검색 대상이라 '윤종신'을 치면 회사가 '(주)월간윤종신'인
    // 엄유미까지 후보로 뜨던 것 — 2026-07-10 사용자 리포트).
    function isChosen(o) { return multi && chipHas(o); }
    // 후보 랭킹 필드(우선순위): 본명 > 활동명 > 표시 라벨 > 소속 회사. 공용 comboRank 사용.
    function pcFields(o) { return [o.name, o.alt, labelOf(o), o.company]; }

    // Gmail식 제안 행: 이름(+호칭·활동명) 굵게 / 이메일·소속 작게 2줄.
    var personRowCls = "flex w-full cursor-pointer flex-col items-start gap-0 px-3 py-1.5 text-left hover:bg-elevated active:bg-elevated";
    function render() {
      var raw = input.value.trim();
      var q = raw.toLowerCase();
      var html = "";
      if (!q) { view = []; html = newRow(""); }
      else {
        view = comboRankSort(opts.filter(function (o) { return !isChosen(o); }), q, pcFields).slice(0, 12); // 이미 담은 사람 제외 + 매칭 강도순
        html = view.map(function (o, i) {
          // 활동명이 본명과 같으면 괄호 병기 생략('윤종신 (윤종신)' 방지) — labelOf·서버 personName과 동일 규칙.
          var nm = esc(o.name) + (o.honorific ? ' <span class="font-normal text-muted">' + esc(o.honorific) + '</span>' : "") + (o.alt && o.alt !== o.name ? ' <span class="font-normal text-muted">(' + esc(o.alt) + ')</span>' : "");
          var sub = subOf(o);
          return '<button type="button" class="' + personRowCls + '" data-idx="' + i + '"><span class="max-w-full truncate text-sm font-medium text-fg">' + nm + '</span>' + (sub ? '<span class="max-w-full truncate text-xs text-muted">' + esc(sub) + '</span>' : "") + '</button>';
        }).join("");
        var exact = function (o) { return String(o.name).toLowerCase() === q || (o.alt && String(o.alt).toLowerCase() === q) || labelOf(o).toLowerCase() === q; };
        // 이미 담은 사람을 그대로 다시 타이핑한 경우 '새 등록'을 권하지 않는다(중복 생성 유도 방지) — 후보도 없으면 드롭다운을 닫는다.
        var dupe = multi && opts.some(function (o) { return isChosen(o) && exact(o); });
        if (!dupe && !view.some(exact)) html += newRow(raw);
      }
      if (!html) { hide(); return; }
      pop.innerHTML = html; show();
    }
    function pick(o) {
      if (multi) { addChip(o); fireInput(); hide(); return; } // 칩 한 덩어리로 담김(제출은 칩 hidden id·본명 쌍)
      input.value = labelOf(o); hid.value = o.id; setInfo(o, false); fireInput(); hide();
    }
    function openModal() {
      if (!modal) { hide(); return; }
      var n = modal.querySelector("[data-pc-name]"); n.value = input.value.trim(); // 타이핑한 이름 프리필(multi도 입력칸엔 검색어만 있음)
      ["[data-pc-activity]", "[data-pc-phone]", "[data-pc-email]", "[data-pc-company]", "[data-pc-job]"].forEach(function (s) { var el = modal.querySelector(s); if (el) el.value = ""; });
      modal.querySelector("[data-pc-err]").classList.add("hidden");
      modal.classList.remove("hidden"); modal.classList.add("flex"); hide(); n.focus();
    }
    if (modal) {
      var pSave = modal.querySelector("[data-pc-save]"), pCancel = modal.querySelector("[data-pc-cancel]");
      var closeModal = function () { modal.classList.add("hidden"); modal.classList.remove("flex"); };
      pCancel.addEventListener("click", closeModal);
      // 배경 클릭 닫기 — 단, 텍스트 드래그 선택이 모달 배경에서 끝난 경우(mousedown은 안쪽, mouseup=click은 배경)는
      // 닫지 않는다(2026-07-06 사용자 리포트: 이름 전체 선택하려 드래그했는데 마우스를 뗀 지점이 모달 밖이라 닫히던 버그).
      // click 이벤트의 target은 mousedown·mouseup의 공통 조상이라, 드래그가 배경까지 번지면 안쪽에서 시작했어도
      // target===modal이 될 수 있음 — mousedown도 배경에서 시작했을 때만 진짜 배경 클릭으로 간주.
      var mdOnBackdrop = false;
      modal.addEventListener("mousedown", function (e) { mdOnBackdrop = e.target === modal; });
      modal.addEventListener("click", function (e) { if (e.target === modal && mdOnBackdrop) closeModal(); });
      pSave.addEventListener("click", function () {
        var nm = modal.querySelector("[data-pc-name]").value.trim();
        var err = modal.querySelector("[data-pc-err]");
        if (!nm) { err.textContent = "이름을 입력하세요."; err.classList.remove("hidden"); return; }
        var actEl = modal.querySelector("[data-pc-activity]");
        var activity = actEl ? actEl.value.trim() : ""; // 활동명 입력 시 서버가 is_artist=1로 아티스트 등록(createPerson)
        // 회사·직책은 simpleModal(예: 대표자)에선 생략됨 — 요소 없으면 빈값(회사 연결은 업체 저장 시 owner 흐름이 처리).
        var coEl = modal.querySelector("[data-pc-company]"), jobEl = modal.querySelector("[data-pc-job]");
        var phone = modal.querySelector("[data-pc-phone]").value.trim(), email = modal.querySelector("[data-pc-email]").value.trim(),
            company = coEl ? coEl.value.trim() : "", job = jobEl ? jobEl.value.trim() : "";
        pSave.disabled = true; err.classList.add("hidden");
        var body = new URLSearchParams();
        body.append("name", nm);
        if (activity) body.append("activity_name", activity); // 활동명 → createPerson이 activity_name 저장 + is_artist
        if (phone) body.append("phone", phone);
        if (email) body.append("email", email);
        if (company) body.append("company", company);
        if (job) body.append("job_title", job);
        fetch("/contacts", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", "X-Requested-With": "fetch" }, body: body.toString() })
          .then(function (r) { return r.ok ? r.json() : null; })
          .then(function (d) { if (!d || !d.ok) throw new Error("fail"); var hon = job ? (/님$/.test(job) ? job : job + "님") : ""; announceParty({ kind: "person", id: d.id, name: d.name, activity: activity, phone: phone, email: email, company: company, job_title: job, honorific: hon, isArtist: !!activity }); if (multi) { addChip({ id: d.id, name: d.name, alt: activity, honorific: hon }); } else { input.value = labelOf({ name: d.name, alt: activity, honorific: hon }); hid.value = d.id; setInfo({ phone: phone, email: email, company: company }, true); } closeModal(); fireInput(); hide(); if (window.__toast) window.__toast(d.name + " 등록됨"); }) // 전역 브로드캐스트 + 드롭다운 닫기. 호칭은 서버가 직책에서 파생(honorificFromTitle)하므로 표시도 같은 규칙으로 즉시 반영
          .catch(function () { err.textContent = "등록 실패 — 다시 시도하세요."; err.classList.remove("hidden"); })
          .then(function () { pSave.disabled = false; });
      });
      // 모달 안에서 엔터 → 바깥 폼 제출 방지 + '등록'(pSave) 실행
      modal.addEventListener("keydown", function (e) {
        if (e.isComposing || e.keyCode === 229) return; // 한글 IME 조합 중 엔터(조합 확정용)는 무시
        if (e.key !== "Enter" || e.defaultPrevented || (e.target && e.target.tagName === "TEXTAREA")) return;
        e.preventDefault(); pSave.click();
      });
      // 모달 '회사' 검색 콤보 — 기존 업체 검색 + '＋ …(으)로 새 업체 등록'(입력 이름 유지, 저장 시 서버가 소속 회사 생성/연결).
      var coInput = modal.querySelector("[data-pc-company]"), coPop = modal.querySelector("[data-pc-company-pop]");
      if (coInput && coPop) {
        // 회사 옵션: 모달 안 인라인 스크립트 우선, 없으면 페이지 공유 스크립트(data-pc-company-ref) 참조(세션 목록 중복 제거 — 스케일 점검).
        var coDataEl = modal.querySelector("[data-pc-company-options]") || document.getElementById(modal.getAttribute("data-pc-company-ref") || "");
        var coOpts = [];
        try { coOpts = JSON.parse((coDataEl && coDataEl.textContent) || "[]"); } catch (e2) { coOpts = []; }
        document.addEventListener("party-created", function (e) { var p = e.detail; if (!p || p.kind !== "company" || !p.name) return; if (!coOpts.some(function (o) { return String(o.name) === String(p.name); })) coOpts.push({ name: p.name }); }); // 새 업체 생성 시 옵션 반영
        var coView = [];
        var coHide = function () { coPop.classList.add("hidden"); coInput.setAttribute("aria-expanded", "false"); };
        var coShow = function () { coPop.classList.remove("hidden"); coInput.setAttribute("aria-expanded", "true"); };
        var coNewRow = function (nm) {
          var label = nm ? "'" + esc(nm) + "'(으)로 새 업체 등록" : "새 업체 등록";
          return '<button type="button" class="' + rowCls + ' text-primary" data-co-new="1"><span class="truncate">＋ ' + label + '</span><span class="shrink-0 text-xs text-muted">새로 등록</span></button>';
        };
        var coRender = function () {
          var q = coInput.value.trim().toLowerCase();
          coView = (q ? comboRankSort(coOpts, q, function (o) { return [o.name]; }) : coOpts).slice(0, 10); // 정확 일치 우선(공용 랭킹)
          var html = coView.map(function (o, i) { return '<button type="button" class="' + rowCls + '" data-co-idx="' + i + '"><span class="truncate text-fg">' + esc(o.name) + '</span><span class="shrink-0 text-xs text-muted">조직</span></button>'; }).join("");
          if (!coView.some(function (o) { return String(o.name).toLowerCase() === q; })) html += coNewRow(coInput.value.trim());
          coPop.innerHTML = html; coShow();
        };
        coInput.addEventListener("focus", coRender);
        coInput.addEventListener("click", coRender);
        coInput.addEventListener("input", coRender);
        coInput.addEventListener("blur", function () { setTimeout(coHide, 150); });
        coPop.addEventListener("mousedown", function (e) { e.preventDefault(); }); // 클릭 전 blur 방지
        coPop.addEventListener("click", function (e) {
          var b = e.target.closest("button"); if (!b) return;
          if (b.hasAttribute("data-co-idx")) coInput.value = coView[Number(b.getAttribute("data-co-idx"))].name; // 기존 업체 선택
          coHide(); // '새 업체 등록'은 입력한 이름 그대로 유지
        });
        comboKbdNav(coInput, coPop); // 방향키·엔터(하이라이트 선택 시 preventDefault → 모달 엔터 제출과 충돌 없음)
      }
    }
    input.addEventListener("focus", render);
    input.addEventListener("click", render);
    input.addEventListener("input", function () {
      render();
      if (multi) return; // 칩 모드: 입력칸은 검색어 전용(제출값은 칩 hidden), 숨김 id·정보줄 미사용
      var v = input.value.trim().toLowerCase();
      // 순수 본명 또는 표시 라벨('본명 (활동명)')과 정확 일치하면 선택 유지 — pick이 라벨을 넣어도 id가 안 풀리게.
      var m = opts.filter(function (o) { return String(o.name).toLowerCase() === v || labelOf(o).toLowerCase() === v; })[0];
      if (hidName) hidName.value = m ? m.name : input.value; // 제출용 숨김 이름 = 순수 본명(라벨 그대로 저장돼 '박수한 (워터멜론)' 연락처가 생기는 것 방지) · 미일치 시 타이핑 텍스트
      if (m) { hid.value = m.id; setInfo(m, false); } else { hid.value = ""; setInfo(null, !!v); }
    });
    input.addEventListener("blur", function () { setTimeout(hide, 150); });
    pop.addEventListener("mousedown", function (e) { e.preventDefault(); });
    pop.addEventListener("click", function (e) {
      var b = e.target.closest("button"); if (!b) return;
      if (b.hasAttribute("data-idx")) pick(view[Number(b.getAttribute("data-idx"))]);
      else if (b.hasAttribute("data-new")) openModal();
    });
    comboKbdNav(input, pop); // 방향키 이동·엔터 선택
    if (multi && chipBox) {
      // 칩 ✕ 클릭(위임) — 칩 안 hidden까지 통째로 제거.
      chipBox.addEventListener("click", function (e) {
        var x = e.target.closest("[data-pc-chip-remove]");
        if (x) { e.preventDefault(); removeChip(x.closest("[data-pc-chip]")); input.focus(); }
      });
      // 빈 입력에서 백스페이스 → 마지막 칩 삭제(Gmail 동작). 텍스트가 있으면 평범한 글자 지우기.
      input.addEventListener("keydown", function (e) {
        if (e.isComposing || e.keyCode === 229) return; // 한글 IME 조합 중(함정 #18)
        if (e.key !== "Backspace" || input.value !== "") return;
        var list = chipList();
        if (list.length) { e.preventDefault(); removeChip(list[list.length - 1]); }
      });
      // 칩 영역 아무 데나 클릭하면 입력칸으로 포커스(입력칸이 칩 뒤에 밀려 있어도).
      chipBox.addEventListener("mousedown", function (e) { if (e.target === chipBox) { e.preventDefault(); input.focus(); } });
    }
    if (!multi && hid.value) { var init = opts.filter(function (o) { return String(o.id) === String(hid.value); })[0]; if (init) setInfo(init, false); } // 편집 초기값 정보
    // 프로그래매틱 세팅(다른 콤보 연동용) — 제작/운영에 개인 선택 시 고객측 담당자 자동 채움(2026-07-05).
    root.__pcSetById = function (id) {
      var m = opts.filter(function (o) { return String(o.id) === String(id); })[0];
      if (multi) { if (m) addChip(m); return; }
      if (m) { input.value = labelOf(m); hid.value = m.id; if (hidName) hidName.value = m.name; setInfo(m, false); }
      else { hid.value = id; } // 옵션에 없으면 id만(정보 표시는 생략)
    };
    root.__pcHasValue = function () { return multi ? chipList().length > 0 : !!(hid.value && String(hid.value).trim()); };
  }
  // 정적 + 동적(디렉터 '+추가' clone 등) 행 모두 초기화. container 지정 시 그 안(또는 자신)의 콤보만.
  window.__initPersonCombos = function (container) {
    var scope = container || document;
    Array.prototype.forEach.call(scope.querySelectorAll("[data-person-combo]"), initOne);
    if (container && container.matches && container.matches("[data-person-combo]")) initOne(container);
  };
  window.__initPersonCombos(document);
})();

// 청구처 콤보([data-picker-combo]): 클라이언트+담당자 검색, 선택 시 client_id 또는 payer_contact_id 세팅(다른 쪽 클리어)·닫힘.
// 다른 콤보와 동일 UX지만 '새로 등록'은 없음(청구처는 기존에서 고름). 정확 일치 없으면 둘 다 비움(서버 자동 매칭).
(function () {
  "use strict";
  Array.prototype.forEach.call(document.querySelectorAll("[data-picker-combo]"), function (root) {
    var input = root.querySelector("[data-pk-input]");
    var cid = root.querySelector("[data-pk-cid]");
    var pid = root.querySelector("[data-pk-pid]");
    var pop = root.querySelector("[data-pk-pop]");
    var dataEl = root.querySelector("[data-pk-options]");
    if (!input || !cid || !pid || !pop || !dataEl) return;
    var items = [];
    try { items = JSON.parse(dataEl.textContent || "[]"); } catch (e) { items = []; }
    var view = [];
    // 청구처 유형에 따른 문서 라벨(회사=계산서 / 개인=현금영수증) + 발행 정보 누락 경고 + 인라인 입력(같은 폼 안 요소가 있을 때만).
    var form = root.closest ? root.closest("form") : null;
    var docLabel = form ? form.querySelector("[data-inv-doc]") : null;
    var fixBox = form ? form.querySelector("[data-payer-fix]") : null; // 경고+입력 컨테이너
    var warnEl = form ? form.querySelector("[data-payer-warn]") : null;
    var fixInput = form ? form.querySelector("[data-payer-fix-input]") : null;
    var fixBtn = form ? form.querySelector("[data-payer-fix-btn]") : null;
    var taxToggle = form ? form.querySelector("[data-payer-tax-toggle]") : null;
    var taxRadios = taxToggle ? taxToggle.querySelectorAll('input[type="radio"]') : [];
    // 발행 이메일(청구서 건별, 2026-07-27): 선택 시 표시+프리필. 마커(payer_email_set)=프리필했거나 직접 입력했으면 1 —
    // 서버는 마커 있을 때만 '보이는 값 = 발행 이메일' 규칙 적용(JS-off 제출이 이메일을 지우는 사고 방지).
    var emailRow = form ? form.querySelector("[data-payer-email-row]") : null;
    var emailInput = form ? form.querySelector("[data-payer-email]") : null;
    var emailSet = form ? form.querySelector("[data-payer-email-set]") : null;
    function applyEmail(it) {
      if (!emailRow || !emailInput || !emailSet) return;
      if (!cid.value && !pid.value) { emailRow.classList.add("hidden"); emailInput.value = ""; emailSet.value = "0"; return; }
      emailRow.classList.remove("hidden");
      if (it) { emailInput.value = it.email || ""; emailSet.value = "1"; } // 옵션에 있는 청구처 = 이메일을 안다(없음 포함)
      else { emailInput.value = ""; emailSet.value = "0"; } // 옵션 밖 당사자(추천 칩 관계자 등) — 미상은 규칙 미적용
    }
    if (emailInput) emailInput.addEventListener("input", function () { if (emailSet) emailSet.value = "1"; }); // 직접 입력 = 사용자 결정
    function applyDoc(it) {
      // 개인이라도 사업자등록번호가 있으면 계산서(it.biz) — views.invoices.taxDocOf와 같은 규칙.
      if (docLabel) docLabel.textContent = (it && !it.co && !it.biz) ? "(현금영수증 발행)" : "(계산서 발행)";
      if (fixBox) {
        if (it && it.warn) {
          if (warnEl) warnEl.textContent = "⚠️ " + it.warn;
          if (taxToggle) taxToggle.classList.toggle("hidden", !!it.co);
          var isBiz = !!it.co;
          if (!it.co && taxRadios.length) {
            for (var i = 0; i < taxRadios.length; i++) if (taxRadios[i].checked && taxRadios[i].value === "biz") isBiz = true;
          }
          if (fixInput) { fixInput.placeholder = isBiz ? "사업자등록번호 (예: 000-00-00000)" : "현금영수증 정보 (휴대폰 번호 등)"; fixInput.value = ""; }
          fixBox.classList.remove("hidden");
        } else fixBox.classList.add("hidden");
      }
      applyEmail(it);
    }
    if (taxToggle) {
      taxToggle.addEventListener("change", function () {
        var it = items.filter(function (x) { return (cid.value && String(x.cid) === String(cid.value)) || (pid.value && String(x.pid) === String(pid.value)); })[0];
        if (it && !it.co) {
          var isBiz = false;
          for (var i = 0; i < taxRadios.length; i++) if (taxRadios[i].checked && taxRadios[i].value === "biz") isBiz = true;
          if (fixInput) fixInput.placeholder = isBiz ? "사업자등록번호 (예: 000-00-00000)" : "현금영수증 정보 (휴대폰 번호 등)";
          if (docLabel) docLabel.textContent = isBiz ? "(계산서 발행)" : "(현금영수증 발행)";
        }
      });
    }
    // 발행 정보 인라인 저장 — 경고 아래 입력칸+버튼. 저장되면 버튼 하이라이트 후 경고 숨김·차단 해제.
    if (fixBtn) {
      fixBtn.addEventListener("click", function () {
        var partyId = cid.value || pid.value;
        var value = (fixInput && fixInput.value ? fixInput.value : "").trim();
        if (!partyId || !value) { if (fixInput) fixInput.focus(); return; }
        fixBtn.disabled = true;
        var body = new URLSearchParams(); body.append("party_id", partyId); body.append("value", value);
        if (taxToggle && !taxToggle.classList.contains("hidden")) {
          for (var i = 0; i < taxRadios.length; i++) if (taxRadios[i].checked) body.append("tax_type", taxRadios[i].value);
        }
        fetch("/projects/payer-info", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", "X-Requested-With": "fetch" }, body: body.toString() })
          .then(function (r) { return r.ok ? r.json() : null; })
          .then(function (d) {
            if (!d || !d.ok) throw new Error("fail");
            var it = items.filter(function (x) { return (cid.value && String(x.cid) === String(cid.value)) || (pid.value && String(x.pid) === String(pid.value)); })[0];
            if (it) it.warn = ""; // 차단 해제
            var orig = fixBtn.textContent;
            fixBtn.textContent = "저장됨 ✓";
            fixBtn.style.transition = "box-shadow .2s";
            fixBtn.style.boxShadow = "0 0 0 4px rgba(74,222,128,0.7)"; // 눈에 띄는 하이라이트 한번
            if (window.__toast) window.__toast("청구처 정보에 저장되었습니다");
            setTimeout(function () { fixBtn.style.boxShadow = ""; fixBtn.textContent = orig; if (fixBox) fixBox.classList.add("hidden"); }, 1300);
          })
          .catch(function () { if (window.__toast) window.__toast("저장 실패 — 다시 시도하세요"); })
          .then(function () { fixBtn.disabled = false; });
      });
    }
    // 청구 생성 버튼 제출 차단 — 발행 정보 누락(경고 표시 중)이면 생성 불가(PDF 프리뷰 버튼은 formaction이라 허용).
    if (form) {
      form.addEventListener("submit", function (e) {
        if (e.submitter && e.submitter.hasAttribute && e.submitter.hasAttribute("data-invoice-submit") && fixBox && !fixBox.classList.contains("hidden")) {
          e.preventDefault();
          window.alert(((warnEl && warnEl.textContent) || "청구처 발행 정보가 없습니다.").replace(/^⚠️\s*/, "") + "\n\n아래 칸에 정보를 입력해 저장한 뒤 청구할 수 있습니다.");
        }
      });
    }
    var rowCls = "flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-elevated";
    function hide() { pop.classList.add("hidden"); input.setAttribute("aria-expanded", "false"); }
    function show() { pop.classList.remove("hidden"); input.setAttribute("aria-expanded", "true"); }
    function fireInput() { input.dispatchEvent(new Event("input", { bubbles: true })); }
    function labelFull(it) { return it.sub ? it.label + " · " + it.sub : it.label; }
    function render() {
      var q = input.value.trim().toLowerCase();
      // 이름(label) 우선, 소속·분류(sub)는 후순위 — 정확 일치가 부분 일치보다 먼저(공용 랭킹).
      view = (q ? comboRankSort(items, q, function (it) { return [it.label, it.sub]; }) : items).slice(0, 15);
      pop.innerHTML = view.length
        ? view.map(function (it, i) { return '<button type="button" class="' + rowCls + '" data-idx="' + i + '"><span class="truncate text-fg">' + esc(it.label) + '</span><span class="shrink-0 text-xs text-muted">' + esc(it.sub || "") + '</span></button>'; }).join("")
        : '<div class="px-3 py-2 text-sm text-muted">검색 결과 없음 · 비워 두면 자동 연결</div>';
      show();
    }
    function pick(it) { if (!it) return; input.value = labelFull(it); cid.value = it.cid || ""; pid.value = it.pid || ""; applyDoc(it); fireInput(); hide(); }
    // 초안 복원: 저장된 {cid,pid,label}로 청구처 세팅(옵션에 있으면 pick, 없으면 id+라벨 직접 — 추천 칩과 동일 패턴).
    root.__pkSet = function (s) {
      if (!s || (!s.cid && !s.pid)) return;
      var it = items.filter(function (x) { return (s.cid && String(x.cid) === String(s.cid)) || (s.pid && String(x.pid) === String(s.pid)); })[0];
      if (it) { pick(it); return; }
      input.value = s.label || ""; cid.value = s.cid || ""; pid.value = s.pid || ""; applyDoc(null);
      cid.dispatchEvent(new Event("change", { bubbles: true })); // fireInput 금지(정확 일치 아니면 비움 방지) — dirty 통지만
    };
    input.addEventListener("focus", render);
    input.addEventListener("click", render);
    input.addEventListener("input", function () {
      render();
      var v = input.value.trim().toLowerCase();
      var m = items.filter(function (it) { return labelFull(it).toLowerCase() === v || String(it.label).toLowerCase() === v; })[0];
      if (m) { cid.value = m.cid || ""; pid.value = m.pid || ""; } else { cid.value = ""; pid.value = ""; } // 정확 일치 아니면 비움(자동 매칭)
      applyDoc(m);
    });
    input.addEventListener("blur", function () { setTimeout(hide, 150); });
    pop.addEventListener("mousedown", function (e) { e.preventDefault(); });
    pop.addEventListener("click", function (e) { var b = e.target.closest("button"); if (!b) return; if (b.hasAttribute("data-idx")) pick(view[Number(b.getAttribute("data-idx"))]); });
    comboKbdNav(input, pop); // 방향키 이동·엔터 선택

    // 추천 칩([data-payer-suggest]) — 이 프로젝트의 당사자(제작/운영·소속·아티스트)를 1클릭으로 청구처에 넣는다.
    // 기본 선택은 없다(2026-07-15 — '제작/운영=결제자' 자동 파생 폐기). 칩은 편의일 뿐 아무것도 미리 고르지 않는다.
    if (form) {
      Array.prototype.forEach.call(form.querySelectorAll("[data-payer-suggest]"), function (chip) {
        chip.addEventListener("click", function () {
          var pidv = chip.getAttribute("data-payer-suggest");
          var it = items.filter(function (x) { return String(x.cid) === String(pidv) || String(x.pid) === String(pidv); })[0];
          if (it) pick(it);
          else { // 콤보 옵션에 없는 당사자(관계자 등) — id만 세팅하고 이름 표시
            input.value = chip.getAttribute("data-payer-suggest-name") || "";
            cid.value = pidv; pid.value = ""; applyDoc(null); hide();
            // fireInput() 금지 — input 핸들러의 '정확 일치 아니면 비움' 동기화가 방금 세팅한 id를 되지운다.
            cid.dispatchEvent(new Event("change", { bubbles: true })); // dirty 감시 통지만
          }
        });
      });
      // 청구 항목 미선택 제출 차단(2026-08-13) — 견적서 등 미리보기 버튼(formtarget=_blank)이 그대로 열려
      // 빈 새 탭에 서버 오류 화면만 뜨던 문제(사용자 리포트 "404 페이지 같다"). 항목 검사를 청구처 검사보다
      // 먼저 해서 둘 다 비어 있을 때 토스트 두 개가 같은 자리에 겹쳐 뜨는 것을 막는다.
      // 청구처 미선택 제출 차단(서버도 PAYER_REQUIRED로 막지만, 여기서 바로 알려 준다).
      form.addEventListener("submit", function (e) {
        if (e.submitter && e.submitter.hasAttribute && e.submitter.hasAttribute("data-waive-btn")) return; // 청구 안 함 토글
        if (!cid.value && !pid.value) {
          e.preventDefault(); // 서버도 PAYER_REQUIRED로 막지만, 여기서 즉시 알려 준다(제출 자체를 안 보냄)
          if (window.__toast) window.__toast("청구처를 선택하세요 — 실제 결제하는 곳·사람을 고릅니다.");
          input.focus();
        }
      });
    }

    // 초기 문서 라벨·경고(선택값이 있을 때만 — 새 폼은 비어 있음)
    applyDoc(items.filter(function (it) { return (cid.value && String(it.cid) === String(cid.value)) || (pid.value && String(it.pid) === String(pid.value)); })[0]);
  });
})();

// 드롭존([data-dropzone]): 파일 끌어놓기 또는 클릭 선택. CSP-safe(인라인 0, 외부 JS 파일).
// [data-dropzone] 클릭 → 내부 input[type=file].click(). dragover/drop → input.files 할당 + 파일명 표시.
(function () {
  "use strict";
  Array.prototype.forEach.call(document.querySelectorAll("[data-dropzone]"), function (zone) {
    var input = zone.querySelector('input[type="file"]');
    if (!input) return;
    var label = zone.querySelector("[data-dropzone-label]");
    var display = zone.querySelector("[data-dropzone-display]");

    // 붙여넣기 단축키 OS 구분(2026-07-09 사용자 요청): 맥=⌘V, 그 외=Ctrl+V. 서버는 Ctrl+V로 렌더하고 맥에서만 치환.
    var isMac = /Mac|iPhone|iPad|iPod/.test(navigator.platform || "") || /Mac OS X/.test(navigator.userAgent || "");
    if (isMac && label && label.textContent.indexOf("Ctrl+V") !== -1) label.textContent = label.textContent.replace(/Ctrl\+V/g, "⌘V");
    if (isMac && display) {
      var aria = display.getAttribute("aria-label");
      if (aria && aria.indexOf("Ctrl+V") !== -1) display.setAttribute("aria-label", aria.replace(/Ctrl\+V/g, "⌘V"));
    }

    // 클릭 = 필드 포커스만(붙여넣기 Ctrl+V 준비) — 파일 선택 대화상자는 [파일 찾기] 버튼 전용
    // (2026-07-09 사용자 요청: 필드 클릭마다 대화상자가 떠서 붙여넣기 흐름을 방해하던 것. 대화상자는 버튼으로 충분).
    zone.addEventListener("click", function (e) {
      if (e.target === input) return;
      if (display && display.focus) display.focus();
    });

    // '파일 찾기' 버튼(폼 내부, 드롭존 형제) → 파일 선택 대화상자(윈도우 크롬 등 드래그 안 되는 환경 대안)
    var form0 = zone.closest("form");
    var pick = form0 && form0.querySelector("[data-dropzone-pick]");
    if (pick) pick.addEventListener("click", function () { input.click(); });

    // 붙여넣기(Ctrl+V): 필드에 포커스한 뒤 이미지/파일 붙여넣기 → 즉시 업로드(드래그앤드롭 대안).
    function handlePaste(e) {
      var cd = e.clipboardData || window.clipboardData;
      if (!cd) return;
      var f = null;
      if (cd.files && cd.files.length) f = cd.files[0];
      else if (cd.items) { for (var i = 0; i < cd.items.length; i++) { if (cd.items[i].kind === "file") { f = cd.items[i].getAsFile(); break; } } }
      if (!f) return;
      e.preventDefault();
      try { var dt = new DataTransfer(); dt.items.add(f); input.files = dt.files; } catch (_e) { /* DataTransfer 미지원 */ }
      if (label) label.textContent = (f.name || "붙여넣은 이미지") + " · 업로드 중…";
      autoSubmit();
    }
    zone.addEventListener("paste", handlePaste); // 포커스된 드롭존 필드에서 붙여넣기(버블링 포함)

    // 드래그 시 시각적 하이라이트
    function highlight(on) {
      if (display) display.style.boxShadow = on ? "0 0 0 2px var(--color-primary, currentColor)" : "";
    }
    // 파일 선택/드롭 즉시 업로드 폼 자동 제출(별도 '업로드' 클릭 불필요 — 자동 저장). requestSubmit 미지원 시 submit 폴백.
    function autoSubmit() {
      var form = zone.closest("form");
      if (!form || !(input.files && input.files.length)) return;
      if (label) label.textContent = (input.files[0].name || "") + " · 업로드 중…";
      if (form.requestSubmit) form.requestSubmit(); else form.submit();
    }
    zone.addEventListener("dragover", function (e) { e.preventDefault(); highlight(true); });
    zone.addEventListener("dragenter", function (e) { e.preventDefault(); highlight(true); });
    zone.addEventListener("dragleave", function () { highlight(false); });

    // 드롭: input.files에 할당 + 파일명 표시(DataTransfer API, 현대 브라우저) + 자동 업로드
    zone.addEventListener("drop", function (e) {
      e.preventDefault();
      highlight(false);
      var droppedFiles = e.dataTransfer && e.dataTransfer.files;
      if (!droppedFiles || !droppedFiles.length) return;
      try {
        var dt = new DataTransfer();
        dt.items.add(droppedFiles[0]);
        input.files = dt.files;
      } catch (_e) { /* DataTransfer 미지원 환경에서는 파일명 표시만 */ }
      if (label) label.textContent = droppedFiles[0].name;
      autoSubmit(); // 드롭 즉시 업로드
    });

    // 파일 선택(클릭) 후 파일명 표시 + 자동 업로드
    input.addEventListener("change", function () {
      if (input.files && input.files[0]) {
        if (label) label.textContent = input.files[0].name;
        autoSubmit();
      }
    });
  });
})();

// 저장·처리 후 그 행으로 복귀(?open=ID): 청구 목록은 인보이스(inv-), 프로젝트는 세션(sess-)·작업(task-, ?expand=) 줄.
// 세션은 저장하면 서버가 목록을 다시 그려 페이지 맨 위로 튀었다(2026-08-03 사용자 요청 — 저장만 하고 그 자리에).
(function () {
  "use strict";
  var q = location.search || "";
  var m = q.match(/[?&]open=(\d+)/), t = q.match(/[?&]expand=(\d+)/), tab = q.match(/[?&]tab=(tracks|deliverables)\b/);
  var el = m ? document.getElementById("inv-" + m[1]) || document.getElementById("sess-" + m[1])
    : t ? document.getElementById("task-" + t[1])
    : tab && !/[?&]flash=added/.test(q) ? document.getElementById(tab[1] === "tracks" ? "tasks" : tab[1]) : null;
  if (!el || !el.scrollIntoView) return;
  // 레이아웃 안정(폰트·이미지 로드) 후 중앙 정렬 스크롤.
  setTimeout(function () { el.scrollIntoView({ block: "center" }); }, 60);
})();

// (수동 청구 폼의 VAT 토글 핸들러는 2026-07-08 수동 청구 폐지와 함께 제거 — from-tasks 청구 폼의 VAT 계산은 할인 폼 경로가 담당.)

// 클라이언트 목록: 상세 갔다 돌아오면 스크롤 위치 복원(필터는 서버 ?from= 로 백링크에 유지).
// 상세 링크 클릭 시 현재 목록 URL+스크롤을 저장하고, 같은 URL로 목록이 다시 로드되면 스크롤 복원.
(function () {
  "use strict";
  if (!/^\/clients\/?$/.test(location.pathname)) return;
  var KEY = "clientsScroll";
  var here = location.pathname + location.search;
  try {
    var raw = sessionStorage.getItem(KEY);
    if (raw) {
      var o = JSON.parse(raw);
      if (o && o.url === here) window.scrollTo(0, o.y || 0);
      sessionStorage.removeItem(KEY);
    }
  } catch (e) {}
  document.addEventListener("click", function (e) {
    var a = e.target.closest && e.target.closest('a[href^="/clients/"]');
    if (a) { try { sessionStorage.setItem(KEY, JSON.stringify({ url: here, y: window.scrollY })); } catch (_e) {} }
  });
})();

// 모달 스크롤 잠금(전 모달 공통, 2026-07-04 사용자 요청): 모달이 열려 있으면 배경(문서) 스크롤을 잠근다.
// 모든 모달은 [data-*-modal]/[data-nav-guard] 마커를 갖고 '열림 = hidden 클래스 없음'(토글형) 또는 'DOM에 존재'(동적형).
// 하나라도 열리면 <html>·<body> overflow:hidden(+스크롤바 폭만큼 padding으로 레이아웃 점프 방지). 전부 닫히면 복원.
(function () {
  "use strict";
  var SEL = "[data-pc-modal],[data-cc-modal],[data-gc-modal],[data-artist-modal],[data-nav-guard],[data-modal]";
  var locked = false, scheduled = false;
  function anyOpen() {
    var els = document.querySelectorAll(SEL);
    for (var i = 0; i < els.length; i++) if (!els[i].classList.contains("hidden")) return true;
    return false;
  }
  function apply() {
    scheduled = false;
    var open = anyOpen();
    if (open === locked) return;
    locked = open;
    if (open) {
      var sw = window.innerWidth - document.documentElement.clientWidth; // 스크롤바 폭
      document.documentElement.style.overflow = "hidden";
      document.body.style.overflow = "hidden";
      if (sw > 0) document.body.style.paddingRight = sw + "px";
    } else {
      document.documentElement.style.overflow = "";
      document.body.style.overflow = "";
      document.body.style.paddingRight = "";
    }
  }
  function schedule() { if (scheduled) return; scheduled = true; (window.requestAnimationFrame || setTimeout)(apply); }
  new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] });
  schedule();
})();

// 검색 typeahead(2026-07-04): [data-search-suggest] 검색 인풋에 타이핑하면 서버(data-suggest-url)에서
// 매칭 결과를 받아 드롭다운으로 제안 → 클릭/엔터로 해당 상세로 이동. 하이라이트 없이 엔터면 폼 제출(전체 검색).
(function () {
  "use strict";
  Array.prototype.forEach.call(document.querySelectorAll("[data-search-suggest]"), function (root) {
    var input = root.querySelector('input[name="q"]');
    var pop = root.querySelector("[data-suggest-pop]");
    var url = root.getAttribute("data-suggest-url");
    if (!input || !pop || !url) return;
    var isGlobal = input.hasAttribute("data-global-search"); // 전역 검색만 빈 상태에서 "최근"을 보여준다
    var items = [], hi = -1, timer = null, ctrl = null, lastQ = null;
    function recentItems() { // localStorage의 최근 방문 → 드롭다운 항목(그룹 헤더 "최근", 부제=분류)
      var list;
      try { list = JSON.parse(localStorage.getItem("omg:recent") || "[]"); } catch (_e) { return []; }
      if (!Array.isArray(list)) return [];
      return list.filter(function (x) { return x && x.href && x.label; })
        .map(function (x) { return { cat: "최근", label: x.label, sub: x.cat || "", href: x.href }; });
    }
    function hide() { pop.classList.add("hidden"); input.setAttribute("aria-expanded", "false"); hi = -1; }
    function show() { pop.classList.remove("hidden"); input.setAttribute("aria-expanded", "true"); }
    // 선택 대상은 <a>만(카테고리 헤더 <div>는 건너뛴다 — 전역 검색 그룹 헤더). cat 없는 기존 suggest는 헤더 없이 그대로.
    function links() { return pop.querySelectorAll("a"); }
    function setHi(i) {
      var rs = links();
      if (!rs.length) { hi = -1; return; }
      hi = Math.max(0, Math.min(i, rs.length - 1));
      for (var k = 0; k < rs.length; k++) rs[k].classList.toggle("bg-elevated", k === hi);
      if (rs[hi] && rs[hi].scrollIntoView) rs[hi].scrollIntoView({ block: "nearest" });
    }
    function render() {
      if (!items.length) { pop.innerHTML = ""; hide(); return; }
      var prevCat = null, html = "";
      for (var i = 0; i < items.length; i++) {
        var it = items[i];
        if (it.cat && it.cat !== prevCat) { // 카테고리 바뀌는 곳에 그룹 헤더(비선택)
          html += '<div class="px-3 pt-2 pb-1 text-[11px] font-semibold text-muted" aria-hidden="true">' + esc(it.cat) + "</div>";
          prevCat = it.cat;
        }
        html += '<a href="' + esc(it.href) + '" class="flex flex-col gap-0.5 px-3 py-2 hover:bg-elevated"><span class="truncate text-sm text-fg">' + esc(it.label) + "</span>" + (it.sub ? '<span class="truncate text-xs text-muted">' + esc(it.sub) + "</span>" : "") + "</a>";
      }
      pop.innerHTML = html;
      hi = -1; show();
    }
    function fetchSuggest() {
      var q = input.value.trim();
      lastQ = q;
      // 전역 검색(searchAll)은 5개 엔티티를 한 번에 훑는 무거운 집계라(2026-08-22 감사 — 데이터가 늘수록
      // 키 입력마다 누적 비용), 최소 2글자부터 호출한다. 다른 지역 suggest(업체·연락처 등)는 원래대로 1글자.
      var minLen = isGlobal ? 2 : 1;
      if (q.length < minLen) { items = isGlobal ? recentItems() : []; render(); return; } // 전역 검색은 빈 입력=최근 방문
      if (ctrl && ctrl.abort) { try { ctrl.abort(); } catch (_e) {} }
      ctrl = window.AbortController ? new AbortController() : null;
      fetch(url + (url.indexOf("?") >= 0 ? "&" : "?") + "q=" + encodeURIComponent(q), { headers: { Accept: "application/json" }, credentials: "same-origin", signal: ctrl ? ctrl.signal : undefined })
        .then(function (r) { return r.ok ? r.json() : []; })
        .then(function (d) { if (input.value.trim() !== lastQ) return; items = Array.isArray(d) ? d : []; render(); })
        .catch(function () {});
    }
    input.addEventListener("input", function () { clearTimeout(timer); timer = setTimeout(fetchSuggest, 200); });
    input.addEventListener("focus", function () { // ⌘K로 포커스하면(빈 입력) 최근 방문을 바로 띄운다
      if (isGlobal && input.value.trim().length < 1) { items = recentItems(); render(); return; }
      if (items.length) show();
    });
    input.addEventListener("blur", function () { setTimeout(hide, 150); });
    input.addEventListener("keydown", function (e) {
      if (e.isComposing || e.keyCode === 229) return; // 한글 IME 조합 중 키 무시
      var open = !pop.classList.contains("hidden");
      if (e.key === "ArrowDown") { if (open) { e.preventDefault(); setHi(hi + 1); } }
      else if (e.key === "ArrowUp") { if (open) { e.preventDefault(); setHi(hi - 1); } }
      else if (e.key === "Enter") { var rs = links(); if (open && hi >= 0 && rs[hi]) { e.preventDefault(); rs[hi].click(); } } // 하이라이트 선택 이동, 없으면 폼 제출(전체 검색)
      else if (e.key === "Escape") { hide(); }
    });
    pop.addEventListener("mousedown", function (e) { e.preventDefault(); }); // 클릭 전 blur로 닫히는 것 방지
    pop.addEventListener("mousemove", function (e) { var a = e.target.closest("a"); if (!a) return; var rs = links(); for (var k = 0; k < rs.length; k++) if (rs[k] === a) { setHi(k); break; } });
  });
})();

// 전역 검색 단축키(2026-07-21): ⌘K(맥)/Ctrl+K 또는 '/'(입력 포커스 아닐 때) → 사이드바 검색창 포커스.
(function () {
  "use strict";
  var box = document.querySelector("[data-global-search]");
  if (!box) return;
  var mac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || "");
  box.setAttribute("placeholder", mac ? "검색  ⌘K" : "검색  Ctrl+K"); // 플랫폼별 힌트(placeholder는 정적이라 여기서 세팅)
  function editable(el) {
    if (!el) return false;
    var t = (el.tagName || "").toLowerCase();
    return t === "input" || t === "textarea" || t === "select" || el.isContentEditable;
  }
  document.addEventListener("keydown", function (e) {
    if (e.isComposing || e.keyCode === 229) return; // 한글 IME 조합 중 무시(#18)
    var cmdK = (e.key === "k" || e.key === "K") && (e.metaKey || e.ctrlKey);
    var slash = e.key === "/" && !e.metaKey && !e.ctrlKey && !e.altKey && !editable(e.target); // '/'는 입력 중이 아닐 때만(타이핑 방해 금지)
    if (!cmdK && !slash) return;
    e.preventDefault();
    box.focus();
    if (box.select) box.select();
  });
})();

// 최근 방문 기록(2026-07-22): 상세 페이지가 layout에 렌더한 [data-recent-item]을 localStorage에 쌓는다
// (같은 항목은 최신으로 승격·최대 8건). 전역 검색(⌘K)이 타이핑 전 빈 상태에서 "최근"으로 보여준다.
(function () {
  "use strict";
  var el = document.querySelector("[data-recent-item]");
  if (!el) return;
  var item;
  try { item = JSON.parse(el.getAttribute("data-recent-item")); } catch (_e) { return; }
  if (!item || !item.href) return;
  var list;
  try { list = JSON.parse(localStorage.getItem("omg:recent") || "[]"); } catch (_e) { list = []; }
  if (!Array.isArray(list)) list = [];
  list = list.filter(function (x) { return x && x.href !== item.href; }); // 같은 항목 중복 제거(방금 것을 맨 앞으로)
  list.unshift(item);
  if (list.length > 8) list = list.slice(0, 8);
  try { localStorage.setItem("omg:recent", JSON.stringify(list)); } catch (_e) {}
})();

// 네비게이션 단축키(2026-07-22): g 다음에 니모닉 문자 → 그 메뉴로 이동(Linear·GitHub식 순차 단축키).
//  h 오늘 · p 프로젝트 · s 일정 · d 자료전달 · i 청구 · c 연락처 · o 업체·그룹 · r 매출 · w 외주 · e 환경설정.
// ⚠️ 입력 중엔 절대 안 먹는다(사용자 요청): editable 요소 포커스·한글 IME 조합·수식키(⌘/Ctrl/Alt) 조합을 전부 무시.
// 목적지는 서버가 렌더한 [data-nav-key] 사이드바 링크에서만 찾는다 → 권한 없는 메뉴는 링크 자체가 없어 점프 안 함(403 방지).
(function () {
  "use strict";
  function editable(el) {
    if (!el) return false;
    var t = (el.tagName || "").toLowerCase();
    return t === "input" || t === "textarea" || t === "select" || el.isContentEditable;
  }
  var armed = false, timer = null;
  function disarm() { armed = false; if (timer) { clearTimeout(timer); timer = null; } }
  document.addEventListener("keydown", function (e) {
    if (e.isComposing || e.keyCode === 229) return; // 한글 IME 조합 중(#18)
    if (e.metaKey || e.ctrlKey || e.altKey) return;  // ⌘/Ctrl/Alt 조합(브라우저·OS 단축키)은 건드리지 않음
    if (editable(e.target)) { disarm(); return; }     // 입력·선택·contenteditable 포커스면 단축키 없음(핵심)
    var k = (e.key || "").toLowerCase();
    if (armed) {
      disarm();
      if (!/^[a-z]$/.test(k)) return; // g 다음은 영문 한 글자만(셀렉터 안전)
      var link = document.querySelector('[data-nav-key="' + k + '"]');
      if (link && link.getAttribute("href")) { e.preventDefault(); link.click(); } // 실제 사이드바 링크 클릭=이동
      return;
    }
    if (k === "g") { armed = true; timer = setTimeout(disarm, 1500); return; } // g 후 1.5초 안에 둘째 키
    // n = 새로 만들기 메뉴 열기 → s(세션)/t(작업)로 고른다(2026-10-13 — 세션·작업을 먼저 고르게).
    // 사이드바 버튼이 렌더된 계정(편집 권한)에서만 동작. 메뉴가 열려 있을 때만 s/t를 가로챈다.
    var openNew = document.querySelector("details[data-new-menu][open]");
    if (openNew && (k === "s" || k === "t")) {
      var pick = openNew.querySelector('[data-new-kind="' + k + '"]');
      if (pick) { e.preventDefault(); pick.click(); }
      return;
    }
    if (openNew && k === "escape") { openNew.removeAttribute("open"); return; }
    if (k === "n") {
      var nb = document.querySelector("[data-new-shortcut]");
      var menu = nb && nb.closest("details[data-new-menu]");
      if (menu) {
        e.preventDefault();
        menu.setAttribute("open", "");
        var first = menu.querySelector("[data-new-kind]");
        if (first) first.focus();
      }
    }
  });
})();

// 목록 실시간 필터([data-live-filter] 검색 입력 → [data-filter-list] 직접 자식 행을 textContent로 즉시 필터, 2026-07-15).
// 검색 버튼(폼 제출=서버 ?q=)을 누르기 전에 이미 로드된 목록에서 검색어에 매칭되는 행만 남긴다(클라이언트 목록).
// [data-live-remote](2026-07-17): 목록이 상한(capList, 기본 100건)으로 잘린 경우 — 로드된 행만 훑는 실시간 필터가
//   100번째 뒤 항목을 못 찾던 문제 → 타이핑 시 디바운스 후 서버 전체 검색 결과로 [data-filter-list]를 교체한다.
//   즉시 필터(로드분)로 빠른 피드백 + 서버 보강으로 전체 커버. 검색어 비우면 원본(로드분) 복원.
(function () {
  "use strict";
  var remoteTimer = null, remoteToken = 0;
  // 초성 검색(2026-08-02): 검색어가 **초성만**이면 행의 data-cho(서버가 찍은 초성열)로 매칭한다.
  // 초성 변환은 서버(lib/chosung.js)에만 두고 여기선 ①초성만인지 판정 ②쌍자음 병합만 한다 —
  // 자모 규칙을 양쪽에 두면 갈린다. 이 두 상수는 lib/chosung.js의 COMPAT·MERGE와 같아야 한다.
  var CHO_COMPAT = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ";
  var CHO_MERGE = { "ㄲ": "ㄱ", "ㄸ": "ㄷ", "ㅃ": "ㅂ", "ㅆ": "ㅅ", "ㅉ": "ㅈ" };
  function isChosungQuery(q) {
    if (!q) return false;
    for (var i = 0; i < q.length; i++) if (CHO_COMPAT.indexOf(q[i]) < 0) return false;
    return true;
  }
  function normalizeChosung(q) {
    var out = "";
    for (var i = 0; i < q.length; i++) out += CHO_MERGE[q[i]] || q[i];
    return out;
  }
  function clientFilter(list, q) {
    var rows = list.children, shown = 0;
    var cho = isChosungQuery(q) ? normalizeChosung(q) : null; // 초성 질의면 data-cho만 본다(초성 헤더는 속성이 없어 함께 숨는다)
    for (var i = 0; i < rows.length; i++) {
      var match = !q || (cho
        ? ((rows[i].getAttribute && rows[i].getAttribute("data-cho")) || "").indexOf(cho) >= 0
        : (rows[i].textContent || "").toLowerCase().indexOf(q) >= 0);
      // ⚠️ 행은 class="flex ..."(display:flex)라 [hidden] 속성(display:none, UA 스타일)이 밀린다 → 인라인 style로 숨긴다(인라인이 클래스 규칙을 이김).
      rows[i].style.display = match ? "" : "none";
      if (match) shown++;
    }
    var empty = document.querySelector("[data-filter-empty]");
    if (empty) empty.hidden = !(q && shown === 0); // 빈 결과 안내는 display 유틸 클래스가 없어 [hidden]로 충분(매칭 0 + 검색어 있을 때만)
  }
  function scheduleRemote(input, list, q) {
    clearTimeout(remoteTimer);
    if (!q) { // 검색어 비면 원본(로드분) 복원 후 서버 왕복 생략
      if (list.__origHTML != null) { list.innerHTML = list.__origHTML; list.__origHTML = null; }
      clientFilter(list, "");
      return;
    }
    remoteTimer = setTimeout(function () {
      var form = input.form; if (!form) return;
      var params = new URLSearchParams();
      Array.prototype.forEach.call(form.querySelectorAll("input[name], select[name]"), function (el) {
        if (el.name && el.name !== "q" && el.value) params.set(el.name, el.value); // 탭·필터(group/kind/tab) 유지
      });
      params.set("q", q);
      params.set("limit", "10000"); // 상한 해제 — 서버가 매칭 전체 반환
      var url = (form.getAttribute("action") || location.pathname) + "?" + params.toString();
      var my = ++remoteToken;
      fetch(url, { credentials: "same-origin" }).then(function (r) { if (!r.ok) throw 0; return r.text(); }).then(function (html) {
        if (my !== remoteToken) return; // 최신 요청만 반영(경합 방지)
        if (String(input.value || "").trim().toLowerCase() !== q) return; // 그 사이 타이핑이 바뀌었으면 폐기
        var doc = new DOMParser().parseFromString(html, "text/html");
        var nl = doc.querySelector("[data-filter-list]"); // 매칭 0건이면 서버가 emptyState를 내 nl 없음 → 목록 비움
        if (list.__origHTML == null) list.__origHTML = list.innerHTML; // 최초 1회 원본(로드분) 보관
        list.innerHTML = nl ? nl.innerHTML : "";
        var empty = document.querySelector("[data-filter-empty]");
        if (empty) empty.hidden = list.querySelector("*") != null; // 결과 없으면 안내 표시
      }).catch(function () {}); // 네트워크·오류는 조용히(로드분 필터 결과 유지)
    }, 220);
  }
  document.addEventListener("input", function (e) {
    var input = e.target;
    if (!input || !input.hasAttribute || !input.hasAttribute("data-live-filter")) return;
    var list = document.querySelector("[data-filter-list]");
    if (!list) return;
    var q = String(input.value || "").trim().toLowerCase();
    clientFilter(list, q); // 로드된 행 즉시 필터(빠른 피드백)
    if (input.hasAttribute("data-live-remote")) scheduleRemote(input, list, q); // 상한 초과분은 서버 전체 검색으로 보강
  });
})();

// 장소 주소 자동완성([data-place-suggest], 2026-07-05): Google Places 백엔드 프록시(/sessions/place-suggest).
// 검색 typeahead와 달리 '이동'이 아니라 선택 시 입력칸을 채운다(fill 모드). 미설정(키 없음)이면 서버가 []라 조용히 무동작.
(function () {
  "use strict";
  Array.prototype.forEach.call(document.querySelectorAll("[data-place-suggest]"), function (root) {
    var input = root.querySelector("[data-place-input]");
    var pop = root.querySelector("[data-place-pop]");
    var url = root.getAttribute("data-place-url");
    if (!input || !pop || !url) return;
    var items = [], hi = -1, timer = null, ctrl = null, lastQ = null;
    function hide() { pop.classList.add("hidden"); hi = -1; }
    function show() { pop.classList.remove("hidden"); }
    function setHi(i) {
      var rs = pop.children;
      if (!rs.length) { hi = -1; return; }
      hi = Math.max(0, Math.min(i, rs.length - 1));
      for (var k = 0; k < rs.length; k++) rs[k].classList.toggle("bg-elevated", k === hi);
      if (rs[hi] && rs[hi].scrollIntoView) rs[hi].scrollIntoView({ block: "nearest" });
    }
    function render() {
      if (!items.length) { pop.innerHTML = ""; hide(); return; }
      pop.innerHTML = items.map(function (it) {
        return '<button type="button" class="flex w-full flex-col gap-0.5 px-3 py-2 text-left hover:bg-elevated active:bg-elevated" data-place-val="' + esc(it.value) + '" data-place-id="' + esc(it.placeId || "") + '"><span class="truncate text-sm text-fg">' + esc(it.label) + "</span>" + (it.sub ? '<span class="truncate text-xs text-muted">' + esc(it.sub) + "</span>" : "") + "</button>";
      }).join("");
      hi = -1; show();
    }
    // 캘린더 제목에 붙일 짧은 장소(2026-08-03). 🔒 **주소와 라벨은 함께 움직인다** — 고르면 채우고,
    // 주소를 손으로 고치면 비운다. 안 그러면 '장충체육관'을 골랐다가 주소만 딴 곳으로 바꿔도 제목엔
    // 장충체육관이 남아, 화면의 주소와 캘린더 제목이 서로 다른 곳을 가리킨다.
    var labelField = (input.form || document).querySelector("[data-place-label]");
    function setLabel(v) { if (labelField) labelField.value = v || ""; }
    function fetchLabel(placeId) {
      if (!labelField || !placeId) return;
      fetch("/sessions/place-label?id=" + encodeURIComponent(placeId), { headers: { Accept: "application/json" }, credentials: "same-origin" })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (d) { if (d && d.label) setLabel(d.label); }) // 실패·빈 값이면 라벨 없이 간다(제목 무변경)
        .catch(function () {});
    }
    function pick(btn) {
      var val = typeof btn === "string" ? btn : btn.getAttribute("data-place-val");
      var pid = typeof btn === "string" ? "" : btn.getAttribute("data-place-id");
      input.value = val;
      input.dispatchEvent(new Event("change", { bubbles: true }));
      setLabel(""); // 새 장소를 고르는 중 — 옛 라벨을 먼저 지우고(조회 실패 시 옛 값이 남지 않게) 받아서 채운다
      fetchLabel(pid);
      hide(); items = [];
    }
    function fetchSuggest() {
      var q = input.value.trim();
      lastQ = q;
      if (q.length < 2) { items = []; render(); return; }
      if (ctrl && ctrl.abort) { try { ctrl.abort(); } catch (_e) {} }
      ctrl = window.AbortController ? new AbortController() : null;
      fetch(url + "?q=" + encodeURIComponent(q), { headers: { Accept: "application/json" }, credentials: "same-origin", signal: ctrl ? ctrl.signal : undefined })
        .then(function (r) { return r.ok ? r.json() : []; })
        .then(function (d) { if (input.value.trim() !== lastQ) return; items = Array.isArray(d) ? d : []; render(); })
        .catch(function () {});
    }
    input.addEventListener("input", function () {
      setLabel(""); // 손으로 고친 주소 = 고른 장소가 아니다 → 제목에 옛 장소가 남지 않게 라벨을 버린다
      clearTimeout(timer); timer = setTimeout(fetchSuggest, 250);
    });
    input.addEventListener("blur", function () { setTimeout(hide, 150); });
    input.addEventListener("keydown", function (e) {
      if (e.isComposing || e.keyCode === 229) return; // 한글 IME 조합 중 키 무시
      var open = !pop.classList.contains("hidden");
      if (e.key === "ArrowDown") { if (open) { e.preventDefault(); setHi(hi + 1); } }
      else if (e.key === "ArrowUp") { if (open) { e.preventDefault(); setHi(hi - 1); } }
      else if (e.key === "Enter") {
        // 제안이 열려 있으면 Enter가 폼 제출(세션 추가)로 새지 않게 항상 막는다. 하이라이트가 있으면 그 제안 선택,
        // 없으면 타이핑한 주소를 그대로 두고 목록만 닫는다(장소칸은 자유 입력 — 타이핑 텍스트 자체가 유효한 장소).
        if (open) {
          e.preventDefault();
          if (hi >= 0 && pop.children[hi]) pick(pop.children[hi]); // 요소째 넘긴다 — 라벨 조회에 placeId가 필요
          else hide();
        }
      }
      else if (e.key === "Escape") { hide(); }
    });
    pop.addEventListener("mousedown", function (e) { e.preventDefault(); }); // 클릭 전 blur 방지
    pop.addEventListener("click", function (e) { var b = e.target.closest("[data-place-val]"); if (b) pick(b); });
    pop.addEventListener("mousemove", function (e) { var b = e.target.closest("[data-place-val]"); if (!b) return; var rs = pop.children; for (var k = 0; k < rs.length; k++) if (rs[k] === b) { setHi(k); break; } });
  });
})();

// ── 첨부 파일 '보기' 팝업(사업자등록증 등) — 새 창을 디스플레이 오른쪽 위에 50% 크기로(2026-07-08 사용자 요청).
// 탭(target=_blank)은 위치·크기 지정이 불가해 window.open 팝업으로. 팝업 차단 시 기존 새 탭 폴백(preventDefault 안 함).
(function () {
  document.addEventListener("click", function (e) {
    var a = e.target && e.target.closest ? e.target.closest("a[data-popup-view]") : null;
    if (!a) return;
    var s = window.screen || {};
    var sw = s.availWidth || s.width || 1280;
    var sh = s.availHeight || s.height || 800;
    // 세로 문서(사업자등록증 A4 스캔) 기본 비율로 크게(2026-07-08 사용자 요청 — 50%×50% 가로창은 작고 비율이 안 맞음).
    // 높이=화면 92%, 폭=높이×0.72(A4 근사). 실제 이미지 비율은 뷰어(viewer.js)가 로드 후 창을 재조정.
    var h = Math.round(sh * 0.92);
    var w = Math.min(Math.round(h * 0.72), Math.round(sw * 0.9));
    var left = (s.availLeft || 0) + sw - w; // 오른쪽 끝
    var top = s.availTop || 0; // 위쪽 끝
    var win = window.open(a.href, "attachmentView", "popup=yes,width=" + w + ",height=" + h + ",left=" + left + ",top=" + top);
    if (win) { e.preventDefault(); try { win.focus(); } catch (_e) {} }
  });
})();

// ── 연락처 목록 키보드 이동(2026-07-17 사용자 요청 '연락처 선택 후 위아래 키로 옮겨 다니게') ──
// 애플 연락처처럼 ↑↓로 앞뒤 사람으로 이동한다. 서버 렌더라 이동 = 그 사람의 페이지 로드이고,
// 새 페이지에서 선택 행에 다시 포커스를 줘 연속으로 넘길 수 있다.
// **포커스가 목록 안에 있을 때만** 가로챈다 — 오른쪽 상세를 보는 중엔 ↑↓가 평소대로 스크롤이어야 하므로.
(function () {
  "use strict";
  function listRoot() { return document.querySelector("[data-nav-list]"); }
  // 실시간 필터로 숨겨진 행은 건너뛴다 — 보이는 행만 이동 대상.
  // 판정은 **인라인 style.display**로: 필터가 그렇게 숨기고(함정 #26), offsetParent는 레이아웃이 없는 jsdom에서 항상 null이라 못 쓴다.
  function visibleRows(root) {
    var out = [], all = root.querySelectorAll("a");
    for (var i = 0; i < all.length; i++) if (all[i].style.display !== "none") out.push(all[i]);
    return out;
  }
  // 스크롤 보존 키 = **서버가 찍어준 값**([data-nav-list="contacts:all"] 등).
  // ⚠️URL로 만들면 안 된다(2026-07-20 사용자 리포트 '첫 선택 때만 스크롤이 튄다'): 목록은 `/contacts`(탭 쿼리 없음)인데
  // 행 링크는 `/contacts/24?tab=all`이라 **첫 이동에서만 키가 달라져** 복원이 실패했다(둘째부터는 양쪽 다 ?tab=all이라 정상).
  // 활성 탭의 기본값을 아는 건 서버뿐이라 서버가 키를 직접 준다. 값이 없으면 옛 URL 방식으로 폴백(다른 목록 호환).
  function scrollKey() {
    var root = listRoot();
    var stamped = root && root.getAttribute("data-nav-list");
    if (stamped) return "navScroll:" + stamped;
    var seg = location.pathname.split("/")[1] || "root";
    var tab = new URLSearchParams(location.search).get("tab") || "";
    return "navScroll:" + seg + (tab ? ":" + tab : "");
  }
  function saveScroll() {
    var root = listRoot();
    if (!root) return;
    try { sessionStorage.setItem(scrollKey(), String(root.scrollTop)); } catch (_e) {}
  }
  // 행 클릭·↑↓ 이동은 곧 페이지 재로드다 — 떠나기 전에 목록 스크롤을 저장한다(캡처 단계라 이동보다 먼저).
  document.addEventListener("click", function (e) {
    if (!listRoot()) return;
    if (e.target && e.target.closest && e.target.closest("[data-nav-list] a")) saveScroll();
  }, true);

  // 선택된 행에 포커스 — 클릭·이동 직후 바로 ↑↓가 먹게(사용자가 이미 다른 곳을 잡고 있으면 뺏지 않음).
  function focusSelected() {
    var root = listRoot();
    if (!root) return;
    // ① 떠나기 전 위치 복원 — 선택해도 목록이 '보던 자리' 그대로 있게.
    // 이게 없으면 목록이 0에서 시작하고 아래 scrollIntoView가 **보이게 만드는 최소한만** 움직여
    // 선택 행이 목록 맨 아래에 딱 붙는다(2026-07-20 사용자 리포트 — 실측으로 재현·확인).
    var saved = null;
    try { saved = sessionStorage.getItem(scrollKey()); } catch (_e) {}
    if (saved !== null) root.scrollTop = Number(saved) || 0;
    var cur = root.querySelector('[aria-current]');
    if (!cur) return;
    if (!document.activeElement || document.activeElement === document.body) {
      try { cur.focus({ preventScroll: true }); } catch (_e) { cur.focus(); }
    }
    // ② 복원해도 선택 행이 안 보이는 경우에만 최소 이동 — ↑↓로 가장자리를 넘었을 때, URL로 직접 들어왔을 때.
    var rr = root.getBoundingClientRect(), cr = cur.getBoundingClientRect();
    if (cr.top < rr.top || cr.bottom > rr.bottom) {
      if (cur.scrollIntoView) cur.scrollIntoView({ block: "nearest" }); // 목록 자체가 스크롤 영역이라 페이지는 안 튄다
    }
  }
  document.addEventListener("keydown", function (e) {
    if (e.isComposing || e.keyCode === 229) return; // 한글 IME 조합 중(함정 #18)
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
    var root = listRoot();
    if (!root || !root.contains(e.target)) return; // 목록 밖(상세 패널·검색창)에선 기본 동작(스크롤) 유지
    var rows = visibleRows(root);
    if (!rows.length) return;
    var idx = rows.indexOf(e.target);
    if (idx < 0) idx = rows.indexOf(root.querySelector('[aria-current]'));
    var next = idx < 0
      ? (e.key === "ArrowDown" ? rows[0] : rows[rows.length - 1])
      : rows[idx + (e.key === "ArrowDown" ? 1 : -1)];
    if (!next) return; // 처음/끝에서는 아무것도 안 함(순환하지 않음)
    e.preventDefault(); // 목록 안에서만 스크롤 대신 이동
    next.click(); // 링크 이동(a.click → 서버 렌더 페이지 로드)
  });
  focusSelected();
})();

// ── 초성 인덱스 레일(iCloud식, 2026-07-18 사용자 요청) ──
// 오른쪽 초성 레일([data-cho-rail])의 글자를 클릭·드래그하면 목록 스크롤 영역([data-nav-list])을
// 그 초성 섹션 헤더([data-cho-head])로 스크롤한다. 서버 렌더라 로드 시 1회 배선(초성 2개 이상일 때만 레일 존재).
(function () {
  "use strict";
  var rail = document.querySelector("[data-cho-rail]");
  var scroller = document.querySelector("[data-nav-list]");
  if (!rail || !scroller) return;
  function jump(key) {
    var head = scroller.querySelector('[data-cho-head="' + key + '"]'); // 값=단일 초성/영문/#, 이스케이프 불필요
    if (!head) return;
    var sr = scroller.getBoundingClientRect(), hr = head.getBoundingClientRect();
    scroller.scrollTop += hr.top - sr.top; // 헤더를 스크롤 영역 최상단에 맞춤(sticky 헤더와 일치)
    Array.prototype.forEach.call(rail.children, function (b) { b.classList.toggle("cl-rail-on", b.getAttribute("data-cho-jump") === key); });
  }
  function keyFromPoint(x, y) {
    var el = document.elementFromPoint(x, y);
    var b = el && el.closest && el.closest("[data-cho-jump]");
    return b ? b.getAttribute("data-cho-jump") : null;
  }
  var dragging = false;
  rail.addEventListener("pointerdown", function (e) {
    e.preventDefault(); // 포커스·페이지 스크롤 방지(레일 버튼 tabindex=-1)
    dragging = true;
    try { rail.setPointerCapture(e.pointerId); } catch (_e) {}
    var k = keyFromPoint(e.clientX, e.clientY);
    if (k) jump(k);
  });
  rail.addEventListener("pointermove", function (e) {
    if (!dragging) return;
    var k = keyFromPoint(e.clientX, e.clientY); // 드래그 스크럽(손가락 따라 섹션 이동)
    if (k) jump(k);
  });
  function end() { dragging = false; }
  rail.addEventListener("pointerup", end);
  rail.addEventListener("pointercancel", end);
})();

// ── 이름 목록 폭 드래그 조절(2026-07-18 사용자 요청) ──
// 목록↔상세 사이 리사이저([data-cl-resizer])를 드래그하면 왼쪽 목록 폭(CSS 변수 --cl-list-w)을 조절하고
// localStorage에 저장(키=data-cl-width-key — 연락처·업체그룹은 clListW 공유, 매출은 revListW로 분리).
// 키보드 ←→로도 조절(a11y). lg 이상에서만 리사이저가 보인다.
(function () {
  "use strict";
  var panes = document.querySelector("[data-cl-panes]");
  var handle = panes && panes.querySelector("[data-cl-resizer]");
  var left = panes && panes.querySelector(".cl-col-left");
  if (!panes || !handle || !left) return;
  var KEY = panes.getAttribute("data-cl-width-key") || "clListW", MIN = 180, MAX = 560;
  function apply(px) {
    px = Math.max(MIN, Math.min(px, MAX));
    panes.style.setProperty("--cl-list-w", px + "px");
    return px;
  }
  function save() {
    try { var w = panes.style.getPropertyValue("--cl-list-w"); if (w) localStorage.setItem(KEY, w); } catch (_e) {}
  }
  try { var saved = localStorage.getItem(KEY); if (saved) panes.style.setProperty("--cl-list-w", saved); } catch (_e) {}
  var dragging = false;
  handle.addEventListener("pointerdown", function (e) {
    e.preventDefault();
    dragging = true;
    handle.classList.add("cl-resizing");
    document.body.style.userSelect = "none";
    try { handle.setPointerCapture(e.pointerId); } catch (_e) {}
  });
  handle.addEventListener("pointermove", function (e) {
    if (!dragging) return;
    apply(e.clientX - left.getBoundingClientRect().left);
  });
  function end() {
    if (!dragging) return;
    dragging = false;
    handle.classList.remove("cl-resizing");
    document.body.style.userSelect = "";
    save();
  }
  handle.addEventListener("pointerup", end);
  handle.addEventListener("pointercancel", end);
  handle.addEventListener("keydown", function (e) {
    if (e.isComposing || e.keyCode === 229) return; // IME 조합 중 무시(함정 #18)
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    apply(left.getBoundingClientRect().width + (e.key === "ArrowRight" ? 16 : -16));
    save();
  });
  // 더블클릭 = 기본 폭(18rem)으로 복귀 — 변수·저장값 제거하면 CSS 폴백(var(--cl-list-w, 18rem))이 적용된다.
  handle.addEventListener("dblclick", function () {
    panes.style.removeProperty("--cl-list-w");
    try { localStorage.removeItem(KEY); } catch (_e) {}
  });
})();

// ── 필터 폼 자동 제출(2026-07-19 사용자 요청 '보기 안 눌러도 바로 변경') ──
// [data-auto-submit] 폼 안의 select를 바꾸면 즉시 제출한다(매출 기간 컨트롤). 서버 렌더 GET 폼이라
// 제출=그 조건으로 페이지 재로드. '보기' 버튼은 <noscript>에만 있어 JS가 있으면 보이지 않는다.
// select의 change는 값이 확정된 뒤에만 발생하므로 IME 가드가 필요 없다(텍스트 입력이 아니다).
(function () {
  "use strict";
  document.addEventListener("change", function (e) {
    var el = e.target;
    if (!el || !el.matches || !el.matches("select")) return;
    var form = el.closest("form[data-auto-submit]");
    if (form) form.submit();
  });
})();

// 제안 칩([data-fill-value][data-fill-target]) 클릭 → 대상 입력칸 채움 + dirty 통지(장비 종류·장소).
document.addEventListener("click", function (e) {
  var chip = e.target.closest ? e.target.closest("[data-fill-value][data-fill-target]") : null;
  if (!chip) return;
  var form = chip.form || (chip.closest ? chip.closest("form") : null);
  var input = form ? form.querySelector(chip.getAttribute("data-fill-target")) : document.querySelector(chip.getAttribute("data-fill-target"));
  if (!input) return;
  input.value = chip.getAttribute("data-fill-value");
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true })); // dirty 감시 통지(함정 #23)
});

// 빠른 생성 /new(개편 1단계, 2026-10-13 — docs/redesign/01-quick-create.md).
//  ① 프로젝트 이름 콤보: 타이핑하면 기존 프로젝트 제안 → 고르면 ?project_id=로 다시 불러온다(입력한 본문 칸 유지).
//     서버가 그 프로젝트 값으로 상세 칸을 채워 그리므로 아티스트·담당자 콤보를 JS로 재초기화할 필요가 없다.
//  ② 같은 이름 확인(사용자 결정: 항상 확인): 타이핑 중 정확 일치를 미리 조회해 두고, 제출 시 있으면 막고 패널을 띄운다.
//     (제출 시점에 비동기 조회하면 다시 제출할 때 겹침 확인창이 두 번 뜬다 — 그래서 미리 조회.)
//  ③ 프로젝트 정보 변경 표시: 로드 시점과 제출 시점의 칸 값을 비교해 project_info_touched=1. 이벤트 추적은
//     콤보 위젯이 hidden 값을 바꾸는 방식이 제각각이라 놓칠 수 있다 — 값 비교는 방식과 무관하게 정확하다.
(function () {
  "use strict";
  var form = document.querySelector("[data-new-form]");
  if (!form) return;
  var CARRY = ["session_date", "start_time", "end_time", "end_date", "session_type", "room_id", "task_type", "song_title", "work_date"];

  function carryQuery() {
    var parts = [];
    CARRY.forEach(function (n) {
      var el = form.elements[n];
      if (el && el.value) parts.push(n + "=" + encodeURIComponent(el.value));
    });
    var ad = form.querySelector('input[name="all_day"]');
    if (ad && ad.checked) parts.push("all_day=1");
    return parts.join("&");
  }

  // ── ① 프로젝트 콤보 ──
  var pick = form.querySelector("[data-project-pick]");
  var matches = {}; // 정리된 제목 → 정확 일치 후보 배열(조회 완료분)
  var clean = function (v) { return String(v || "").replace(/\s+/g, " ").trim(); };
  if (pick) {
    var input = pick.querySelector("[data-project-input]");
    var pop = pick.querySelector("[data-suggest-pop]");
    var hint = form.querySelector("[data-project-dup-hint]");
    var items = [], hi = -1, timer = null;
    // 입력 상자(data-pick-inline): 다시 불러오지 않고 그 자리에서 고른 프로젝트로 바꾼다.
    var inline = pick.hasAttribute("data-pick-inline");
    var picked = pick.querySelector("[data-picked-id]");
    var setPicked = function (it) {
      picked.value = it ? it.id : "";
      input.disabled = !!it;
      input.style.display = it ? "none" : "";
      pick.querySelector("[data-picked]").style.display = it ? "flex" : "none";
      pick.querySelector("[data-picked-title]").textContent = it ? it.label : "";
      pick.querySelector("[data-picked-sub]").textContent = it ? it.sub || "" : "";
      var panel = form.querySelector("[data-dup-panel]");
      if (panel) { panel.hidden = true; panel.innerHTML = ""; panel.className = ""; }
      hide();
      form.dispatchEvent(new CustomEvent("project-picked"));
    };
    if (inline) {
      setTimeout(function () { setPicked(null); }, 0);
      pick.querySelector("[data-picked-clear]").addEventListener("click", function () { setPicked(null); input.focus(); input.select(); });
    }
    var go = function (it) {
      if (inline) {
        setPicked(it);
        var next = form.querySelector("fieldset[data-composer-kind]:not([disabled]) [data-start-input], fieldset[data-composer-kind]:not([disabled]) [data-composer-songs]");
        if (next) next.focus();
        return;
      }
      var id = it.id;
      var base = pick.getAttribute("data-pick-base") || "/new?type=session";
      var q = carryQuery();
      window.location.assign(base + "&project_id=" + encodeURIComponent(id) + (q ? "&" + q : ""));
    };
    var hide = function () { pop.classList.add("hidden"); input.setAttribute("aria-expanded", "false"); hi = -1; };
    var render = function () {
      if (!items.length) { pop.innerHTML = ""; hide(); return; }
      pop.innerHTML = items.map(function (it, i) {
        return '<button type="button" data-i="' + i + '" class="flex w-full flex-col gap-0.5 px-3 py-2 text-left hover:bg-elevated"><span class="truncate text-sm text-fg">' + esc(it.label) + "</span>" + (it.sub ? '<span class="truncate text-xs text-muted">' + esc(it.sub) + "</span>" : "") + "</button>";
      }).join("");
      pop.classList.remove("hidden"); input.setAttribute("aria-expanded", "true"); hi = -1;
    };
    var setHi = function (i) {
      var bs = pop.querySelectorAll("button");
      if (!bs.length) return;
      hi = Math.max(0, Math.min(i, bs.length - 1));
      for (var k = 0; k < bs.length; k++) bs[k].classList.toggle("bg-elevated", k === hi);
    };
    var checkMatch = function () {
      var t = clean(input.value);
      if (!t) { if (hint) hint.classList.add("hidden"); return; }
      if (matches[t]) { if (hint) hint.classList.toggle("hidden", !matches[t].length); return; }
      fetch(pick.getAttribute("data-match-url") + "?title=" + encodeURIComponent(t), { headers: { Accept: "application/json" }, credentials: "same-origin" })
        .then(function (r) { return r.ok ? r.json() : []; })
        .then(function (d) { matches[t] = Array.isArray(d) ? d : []; if (clean(input.value) === t && hint) hint.classList.toggle("hidden", !matches[t].length); })
        .catch(function () {});
    };
    var fetchSuggest = function () {
      var q = clean(input.value);
      checkMatch();
      if (!q) { items = []; render(); return; }
      fetch(pick.getAttribute("data-suggest-url") + "?q=" + encodeURIComponent(q), { headers: { Accept: "application/json" }, credentials: "same-origin" })
        .then(function (r) { return r.ok ? r.json() : []; })
        .then(function (d) { if (clean(input.value) !== q) return; items = Array.isArray(d) ? d : []; render(); })
        .catch(function () {});
    };
    input.addEventListener("input", function () { clearTimeout(timer); timer = setTimeout(fetchSuggest, 200); });
    input.addEventListener("blur", function () { setTimeout(hide, 150); });
    input.addEventListener("keydown", function (e) {
      if (e.isComposing || e.keyCode === 229) return; // 한글 조합 중(함정 #18)
      var open = !pop.classList.contains("hidden");
      if (e.key === "ArrowDown" && open) { e.preventDefault(); setHi(hi + 1); }
      else if (e.key === "ArrowUp" && open) { e.preventDefault(); setHi(hi - 1); }
      else if (e.key === "Enter" && open && hi >= 0) { e.preventDefault(); go(items[hi]); }
      else if (e.key === "Escape") hide();
    });
    pop.addEventListener("mousedown", function (e) { e.preventDefault(); }); // 클릭 전 blur로 닫히지 않게
    pop.addEventListener("click", function (e) {
      var b = e.target.closest && e.target.closest("button[data-i]");
      if (b && items[+b.getAttribute("data-i")]) go(items[+b.getAttribute("data-i")]);
    });
    if (clean(input.value)) checkMatch(); // 서버가 되돌린 폼(값 보존)이면 바로 조회
  }

  function dupPanelHtml(rows) {
    var li = rows.map(function (r) {
      var sub = [r.artist, r.session_cnt ? "세션 " + r.session_cnt + "건" : "", r.last_date ? "최근 " + r.last_date : ""].filter(Boolean).join(" · ");
      return '<li class="flex items-center justify-between gap-2 py-1.5"><span class="min-w-0"><span class="block truncate text-sm font-medium">' + esc(r.title) + "</span>" + (sub ? '<span class="block truncate text-xs text-muted">' + esc(sub) + "</span>" : "") + '</span><button type="submit" name="project_id" value="' + esc(String(r.id)) + '" class="btn-ghost btn-xs shrink-0">이 프로젝트에 추가</button></li>';
    }).join("");
    return '<p class="text-sm font-medium text-warning">같은 이름의 프로젝트가 있습니다</p><p class="mt-0.5 text-xs text-muted">기존 프로젝트에 추가하거나, 다른 프로젝트라면 새로 만드세요.</p><ul class="mt-2 divide-y divide-border">' + li + '</ul><button type="submit" name="project_new_confirmed" value="1" class="btn-ghost btn-xs mt-2">새 프로젝트로 만들기</button>';
  }

  // ── ③ 프로젝트 정보 변경 감지(값 스냅샷 비교) ──
  var info = form.querySelector("[data-project-info]");
  var touched = form.querySelector("[data-project-info-touched]");
  var warn = form.querySelector("[data-project-info-warn]");
  function snapshot() {
    if (!info) return "";
    return Array.prototype.map.call(info.querySelectorAll("input[name], select[name], textarea[name]"), function (el) {
      if (el === touched) return "";
      if (el.type === "checkbox" || el.type === "radio") return el.name + "=" + (el.checked ? el.value : "");
      return el.name + "=" + el.value;
    }).join("&");
  }
  var initial = null;
  // 콤보 위젯들이 로드 직후 hidden 값을 정리할 수 있으므로 한 틱 뒤의 상태를 기준으로 삼는다.
  setTimeout(function () { initial = snapshot(); }, 0);
  function refreshWarn() {
    if (!warn || initial == null) return;
    warn.classList.toggle("hidden", snapshot() === initial);
  }
  if (info && warn) { info.addEventListener("change", refreshWarn); info.addEventListener("input", refreshWarn); info.addEventListener("click", function () { setTimeout(refreshWarn, 0); }); }

  form.addEventListener("submit", function (e) {
    if (touched) touched.value = initial != null && snapshot() !== initial ? "1" : "0";
    if (!pick || pick.querySelector("[data-project-input]").disabled) return; // 기존 프로젝트가 정해진 폼
    var by = e.submitter && e.submitter.getAttribute("name");
    if (by === "project_id" || by === "project_new_confirmed") return; // 패널에서 고른 제출
    var t = clean(pick.querySelector("[data-project-input]").value);
    var rows = matches[t];
    if (!rows || !rows.length) return; // 같은 이름 없음(또는 조회 전 — 그러면 서버가 같은 확인 화면으로 되돌린다)
    e.preventDefault();
    var panel = form.querySelector("[data-dup-panel]");
    if (!panel) return;
    panel.innerHTML = dupPanelHtml(rows);
    panel.className = (form.hasAttribute("data-composer") ? "mt-3 " : "") + "rounded-lg border border-warning/40 bg-warning/5 p-3";
    panel.hidden = false;
    if (panel.scrollIntoView) panel.scrollIntoView({ block: "center", behavior: "smooth" });
  });
})();

// 입력 상자([data-composer]): 세션/작업 전환, 기존 프로젝트면 아티스트·제작 칸 숨김, 종일이면 종료 날짜, 곡명 Enter = 추가.
(function () {
  "use strict";
  var form = document.querySelector("[data-composer]");
  if (!form) return;
  var title = form.querySelector("[data-project-input]");
  var fresh = form.querySelector("[data-composer-new]");
  var songs = form.querySelector("[data-composer-songs]");
  function sync() {
    var kind = form.querySelector('input[name="kind"]:checked').value;
    Array.prototype.forEach.call(form.querySelectorAll("[data-composer-kind]"), function (f) {
      var on = f.getAttribute("data-composer-kind") === kind;
      f.disabled = !on; f.hidden = !on;
    });
    if (fresh) fresh.hidden = fresh.disabled = title.disabled; // 기존 프로젝트를 고르면 그 프로젝트 정보는 건드리지 않는다
  }
  form.addEventListener("change", sync);
  form.addEventListener("project-picked", sync);
  function grow() { songs.rows = Math.min(8, songs.value.split("\n").length); }
  songs.addEventListener("input", grow);
  songs.addEventListener("keydown", function (e) {
    if (e.isComposing || e.keyCode === 229) return; // 한글 조합 중(함정 #18)
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); form.requestSubmit(form.querySelector("[data-composer-submit]")); }
  });
  window.addEventListener("pageshow", sync); // 뒤로 가기로 돌아오면 브라우저가 고른 값을 되살린다
  sync(); grow();
})();

// 종일이면 종료 날짜를 보이고 소요 시간을 숨긴다 — 입력 상자와 프로젝트의 세션 수정 칸(views.composer.js sessionFieldset).
(function () {
  "use strict";
  function sync(form) {
    var end = form && form.querySelector("[data-composer-end]");
    if (!end) return;
    var on = form.querySelector("[data-all-day]").checked;
    end.hidden = !on;
    form.querySelector("[data-duration-label]").hidden = on;
  }
  function all() { Array.prototype.forEach.call(document.querySelectorAll("[data-session-form]"), sync); }
  document.addEventListener("change", function (e) { if (e.target.matches && e.target.matches("[data-all-day]")) sync(e.target.form); });
  window.addEventListener("pageshow", all);
  all();
})();

// 프로젝트 한 장: 줄을 골라 청구서 만들기(안 고르면 지난 미청구 전부 = data-all), 곡 이름을 고칠 때만 '같은 곡 함께'.
(function () {
  "use strict";
  document.addEventListener("input", function (e) {
    if (!e.target.matches || !e.target.matches("[data-song-title]")) return;
    var all = e.target.form.querySelector("[data-song-all]");
    if (all) all.style.display = e.target.value.trim() === e.target.defaultValue ? "none" : "flex";
  });
  Array.prototype.forEach.call(document.querySelectorAll("[data-song-all]"), function (el) { el.hidden = false; el.style.display = "none"; });

  var form = document.querySelector("[data-bill-form]");
  if (!form) return;
  var due = form.getAttribute("data-all").split(",").filter(Boolean);
  function picked() { return Array.prototype.filter.call(document.querySelectorAll("[data-sheet-item]"), function (b) { return b.checked; }).length; }
  function refresh() {
    var n = picked();
    form.querySelector("[data-bill-count]").textContent = n ? n + "건 선택" : "미청구 " + due.length + "건";
    form.style.display = n || due.length ? "" : "none";
  }
  document.addEventListener("change", function (e) { if (e.target.matches && e.target.matches("[data-sheet-item]")) refresh(); });
  form.addEventListener("submit", function (e) {
    if (picked()) return;
    e.preventDefault();
    window.location.assign(form.getAttribute("action") + "?" + due.map(function (k) { return "items=" + k; }).join("&") + "&return=" + encodeURIComponent(form.elements["return"].value));
  });
  window.addEventListener("pageshow", refresh);
  refresh();
})();

// 청구 대기함(개편 3단계, 2026-10-13): 선택 개수 표시 + 프로젝트별 '모두 선택' + 아무것도 안 고르고 제출 막기.
(function () {
  "use strict";
  var form = document.querySelector("[data-inbox-form]");
  if (!form) return;
  var countEl = form.querySelector("[data-inbox-count]");
  function boxes() { return form.querySelectorAll("[data-inbox-item]"); }
  function refresh() {
    var n = 0;
    Array.prototype.forEach.call(boxes(), function (cb) { if (cb.checked) n++; });
    if (countEl) countEl.textContent = n ? "선택 " + n + "건" : "항목을 고르세요";
    // 묶음별 선택 수 — 접힌 묶음에서도 무엇을 골랐는지 보이게(2026-10-13 기본 접힘).
    Array.prototype.forEach.call(form.querySelectorAll("[data-inbox-group]"), function (g) {
      var m = 0;
      Array.prototype.forEach.call(g.querySelectorAll("[data-inbox-item]"), function (cb) { if (cb.checked) m++; });
      var el = g.querySelector("[data-inbox-group-count]");
      if (el) el.textContent = m ? m + "건 선택됨" : "";
      var btn = g.querySelector("[data-inbox-select-all]");
      var all = g.querySelectorAll("[data-inbox-item]");
      if (btn) btn.textContent = all.length && m === all.length ? "선택 해제" : "모두 선택";
    });
    return n;
  }
  form.addEventListener("change", function (e) { if (e.target && e.target.hasAttribute && e.target.hasAttribute("data-inbox-item")) refresh(); });
  Array.prototype.forEach.call(form.querySelectorAll("[data-inbox-select-all]"), function (btn) {
    btn.addEventListener("click", function (e) {
      e.preventDefault(); // 접힌 줄(summary) 안의 버튼 — 고르기만 하고 펼침/접힘은 건드리지 않는다
      var group = btn.closest("[data-inbox-group]");
      if (!group) return;
      var items = group.querySelectorAll("[data-inbox-item]");
      var all = Array.prototype.every.call(items, function (cb) { return cb.checked; });
      // '모두 선택'은 일정 전 세션의 '청구할까요?' 확인을 건너뛴다 — 묶어서 고르는 건 의도가 분명하다.
      Array.prototype.forEach.call(items, function (cb) { cb.checked = !all; });
      refresh();
    });
  });
  // 모두 펼치기 / 접기
  Array.prototype.forEach.call(form.querySelectorAll("[data-inbox-expand]"), function (b) {
    b.addEventListener("click", function () {
      var open = b.getAttribute("data-inbox-expand") === "1";
      Array.prototype.forEach.call(form.querySelectorAll("details[data-inbox-group]"), function (d) { d.open = open; });
    });
  });
  form.addEventListener("submit", function (e) {
    if (e.submitter && e.submitter.hasAttribute && e.submitter.hasAttribute("data-waive-btn")) return; // 청구 안 함 토글
    if (e.submitter && e.submitter.getAttribute && e.submitter.getAttribute("formaction")) return; // 되돌리기 등 다른 동작
    if (!refresh()) { e.preventDefault(); if (window.__toast) window.__toast("청구할 항목을 하나 이상 고르세요."); }
  });
  refresh();
})();

// 청구처별 초안(개편 6단계): 카드마다 독립 폼 — 전부 체크된 채 시작하고, 덜 골랐을 때만 '3/7건 선택'을 보인다.
(function () {
  "use strict";
  Array.prototype.forEach.call(document.querySelectorAll("[data-draft-form]"), function (form) {
    var tag = form.querySelector("[data-draft-count]");
    function refresh() {
      var all = form.querySelectorAll("[data-inbox-item]"), n = 0;
      Array.prototype.forEach.call(all, function (cb) { if (cb.checked) n++; });
      if (tag) tag.textContent = n === all.length ? "" : n + "/" + all.length + "건 선택";
      return n;
    }
    form.addEventListener("change", refresh);
    form.addEventListener("submit", function (e) {
      if (e.submitter && e.submitter.getAttribute && e.submitter.getAttribute("formaction")) return; // 청구 안 함·되돌리기
      if (!refresh()) { e.preventDefault(); if (window.__toast) window.__toast("청구할 항목을 하나 이상 고르세요."); }
    });
    refresh(); // 뒤로 가기로 돌아오면 브라우저가 체크 상태를 되살린다
  });
})();

// 청구서 작성(개편 3단계): 줄 추가·빼기 + 공급가·할인·VAT·총액 실시간 + 0원(빈 금액) 줄 확인.
// 서버가 같은 규칙으로 다시 계산·검증한다(이 화면은 미리보기일 뿐 — JS가 꺼져도 발행은 정확하다).
(function () {
  "use strict";
  var form = document.querySelector("[data-compose-form]");
  if (!form) return;
  var box = form.querySelector("[data-compose-lines]");
  var tpl = form.querySelector("[data-compose-free-template]");
  var disc = form.querySelector("[data-compose-discount]");
  var pct = form.querySelector("[data-compose-pct]");
  var vat = form.querySelector("[data-compose-vat]");
  var zero = form.querySelector("[data-compose-zero]");
  function num(v) { return parseInt(String(v || "").replace(/[^\d]/g, "") || "0", 10) || 0; }
  function won(n) { return "₩" + String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ","); }
  function lines() { return box ? box.querySelectorAll("[data-compose-line]") : []; }
  function isBlankFree(row) {
    var k = row.querySelector('input[name="line_kind"]');
    var d = row.querySelector('input[name="line_desc"]');
    var a = row.querySelector('input[name="line_amount"]');
    return k && k.value === "free" && !(d && d.value.trim()) && !(a && a.value.trim());
  }
  function supply() {
    var s = 0;
    Array.prototype.forEach.call(lines(), function (row) {
      var a = row.querySelector("[data-compose-amount]");
      if (a) s += num(a.value);
    });
    return s;
  }
  function set(sel, txt) { var el = form.querySelector(sel); if (el) el.textContent = txt; }
  function update() {
    var sup = supply();
    if (pct && parseFloat(pct.value) > 0 && disc) disc.value = Math.round(sup * Math.min(100, parseFloat(pct.value)) / 100).toLocaleString("en-US");
    var d = Math.min(num(disc && disc.value), sup);
    var taxable = sup - d;
    var tax = !vat || vat.checked ? Math.round(taxable * 0.1) : 0;
    set("[data-compose-supply]", won(sup));
    var row = form.querySelector("[data-compose-discount-row]");
    if (row) row.style.display = d > 0 ? "" : "none"; // hidden 속성은 flex 유틸에 밀린다(함정 #26) — 인라인 display로
    set("[data-compose-discount-amt]", "-" + won(d));
    set("[data-compose-tax]", won(tax));
    set("[data-compose-total]", won(taxable + tax));
  }
  form.addEventListener("input", function (e) {
    if (e.target === disc && pct) pct.value = ""; // 정액을 고치면 정률은 비운다
    update();
  });
  form.addEventListener("change", update);
  form.addEventListener("click", function (e) {
    var rm = e.target.closest && e.target.closest("[data-compose-remove]");
    if (rm) {
      var row = rm.closest("[data-compose-line]");
      if (row && row.parentNode) row.parentNode.removeChild(row);
      update();
      return;
    }
    if (e.target.closest && e.target.closest("[data-compose-add]") && tpl && box) {
      var wrap = document.createElement("div");
      wrap.innerHTML = tpl.innerHTML;
      var line = wrap.firstElementChild;
      if (line) { box.appendChild(line); var d = line.querySelector('input[name="line_desc"]'); if (d) d.focus(); }
    }
  });
  form.addEventListener("submit", function (e) {
    if (e.submitter && e.submitter.getAttribute("formtarget") === "_blank") return; // 미리보기 PDF는 확인 없이
    var hasZero = false;
    var hasLine = false;
    Array.prototype.forEach.call(lines(), function (row) {
      if (isBlankFree(row)) return; // 비워 둔 자유 줄은 서버도 무시
      hasLine = true;
      var a = row.querySelector("[data-compose-amount]");
      if (!(num(a && a.value) > 0)) hasZero = true;
    });
    if (!hasLine) { e.preventDefault(); if (window.__toast) window.__toast("청구할 줄이 없습니다."); return; }
    if (hasZero) {
      if (!window.confirm("금액이 비었거나 0원인 줄이 있습니다. 0원으로 발행할까요?")) { e.preventDefault(); return; }
      if (zero) zero.value = "1";
    } else if (zero) zero.value = "0";
  });

  // ── 자동 저장(2026-11-13 사용자 요청 '작성하던 거 자동 저장') ──
  // 이 브라우저의 localStorage에만 보관 → 같은 항목 조합으로 다시 열면 복원, 발행하면 삭제.
  // ⚠️ 발행일(issued_date)은 저장하지 않는다 — '발행하는 날'이라 항상 오늘(옛 초안이 과거 일자로 발행시키던 위험, 2026-07-15).
  // ⚠️ 처음 모습과 같아지면 저장본을 지운다 — 건드리지도 않은 기본값이 며칠 뒤 되살아나지 않게.
  var payer = form.querySelector("[data-picker-combo]");
  var titleEl = form.querySelector('input[name="title"]');
  var pemail = form.querySelector("[data-payer-email]");
  var pemailSet = form.querySelector("[data-payer-email-set]");
  var sig = [];
  Array.prototype.forEach.call(lines(), function (row) {
    var k = row.querySelector('input[name="line_kind"]'), id = row.querySelector('input[name="line_id"]');
    if (k && k.value !== "free" && id) sig.push(k.value + id.value);
  });
  // 초안에서 열었으면 '달+청구처'로 저장한다 — 그 사이 항목이 늘어도 적던 금액이 남게(개편 6단계).
  var draftKey = form.getAttribute("data-draft-key");
  var ITEMS_KEY = "invcompose:" + (sig.sort().join(",") || "free");
  var KEY = draftKey ? "invcompose:draft:" + draftKey : ITEMS_KEY;
  var removed = {}; // 이 화면에서 뺀 줄 — 복원 때 '뺀 줄'과 '새로 생긴 줄'을 구분한다(초안만)
  function trackRemoved() {
    var now = {};
    Array.prototype.forEach.call(lines(), function (row) { now[lineVal(row, "line_kind") + lineVal(row, "line_id")] = 1; });
    sig.forEach(function (k) { if (!now[k]) removed[k] = 1; });
    return Object.keys(removed).sort();
  }
  function lineVal(row, name) { var el = row.querySelector('[name="' + name + '"]'); return el ? el.value : ""; }
  function snapshot() {
    var p = null;
    if (payer) {
      var c = payer.querySelector("[data-pk-cid]"), pp = payer.querySelector("[data-pk-pid]"), i = payer.querySelector("[data-pk-input]");
      p = { cid: c ? c.value : "", pid: pp ? pp.value : "", label: i ? i.value : "" };
    }
    var ls = [];
    Array.prototype.forEach.call(lines(), function (row) {
      if (isBlankFree(row)) return;
      ls.push({ k: lineVal(row, "line_kind"), i: lineVal(row, "line_id"), d: lineVal(row, "line_date"), t: lineVal(row, "line_desc"), a: lineVal(row, "line_amount") });
    });
    return {
      p: p, t: titleEl ? titleEl.value : "", da: disc ? disc.value : "", dp: pct ? pct.value : "",
      vat: vat ? !!vat.checked : true, pe: pemail ? pemail.value : "", pes: pemailSet ? pemailSet.value : "0", l: ls, rm: draftKey ? trackRemoved() : undefined
    };
  }
  var initial = null;
  var saveT = null;
  function persist() {
    try {
      var cur = JSON.stringify(snapshot());
      if (cur === initial) localStorage.removeItem(KEY); else localStorage.setItem(KEY, cur);
      var tag = form.querySelector("[data-compose-saved]");
      if (tag) { tag.textContent = cur === initial ? "" : "자동 저장됨 ✓"; }
    } catch (_e) {}
  }
  function schedule() { if (saveT) clearTimeout(saveT); saveT = setTimeout(persist, 400); }

  var saved = null;
  try { saved = JSON.parse(localStorage.getItem(KEY) || "null"); } catch (_e) { saved = null; }
  if (draftKey) {
    // 저장본의 항목이 지금 하나도 없으면 이미 다른 길로 청구된 옛 초안이다 — 계약금 같은 자유 줄이 되살아나 두 번 청구되지 않게 버린다.
    var fresh = function (s) {
      return s && Array.isArray(s.l) && (s.l.some(function (x) { return x.k !== "free" && sig.indexOf(x.k + x.i) >= 0; }) || (s.rm || []).some(function (k) { return sig.indexOf(k) >= 0; }));
    };
    if (saved && !fresh(saved)) { saved = null; try { localStorage.removeItem(KEY); } catch (_e) {} }
    // 같은 항목을 프로젝트별(또는 초안 기능 이전)에서 쓰다 만 저장본이 있으면 이어 쓴다.
    if (!saved) { try { saved = JSON.parse(localStorage.getItem(ITEMS_KEY) || "null"); } catch (_e) { saved = null; } }
  }
  initial = JSON.stringify(snapshot()); // 복원 전 모습 = 서버가 준 기본값
  if (saved && typeof saved === "object" && Array.isArray(saved.l)) {
    if (saved.p && payer && payer.__pkSet) payer.__pkSet(saved.p);
    if (titleEl && saved.t != null) titleEl.value = saved.t;
    if (disc && saved.da != null) disc.value = saved.da;
    if (pct && saved.dp != null) pct.value = saved.dp;
    if (vat) vat.checked = !!saved.vat;
    if (pemail && saved.pe != null) { pemail.value = saved.pe; if (pemailSet) pemailSet.value = saved.pes === "1" ? "1" : "0"; } // __pkSet 프리필 뒤에
    // 줄: 대기함 항목은 같은 항목끼리 맞춰 설명·금액 복원(빼 둔 줄은 그대로 뺀 채), 자유 줄은 저장본대로 다시 만든다.
    var byKey = {};
    saved.l.forEach(function (s) { if (s.k !== "free") byKey[s.k + s.i] = s; });
    Array.prototype.forEach.call(lines(), function (row) {
      var k = lineVal(row, "line_kind"), id = lineVal(row, "line_id");
      if (k === "free") { if (row.parentNode) row.parentNode.removeChild(row); return; }
      var s = byKey[k + id];
      if (!s) {
        if (draftKey && (saved.rm || []).indexOf(k + id) < 0) return; // 저장한 뒤 새로 생긴 항목 — 빈 금액으로 남긴다
        if (row.parentNode) row.parentNode.removeChild(row);
        return;
      }
      var d = row.querySelector('input[name="line_desc"]'), a = row.querySelector('input[name="line_amount"]');
      if (d) d.value = s.t; if (a) a.value = s.a;
    });
    if (box && tpl) {
      saved.l.forEach(function (s) {
        if (s.k !== "free") return;
        var wrap = document.createElement("div");
        wrap.innerHTML = tpl.innerHTML;
        var line = wrap.firstElementChild;
        if (!line) return;
        var dt = line.querySelector('input[name="line_date"]'), d2 = line.querySelector('input[name="line_desc"]'), a2 = line.querySelector('input[name="line_amount"]');
        if (dt) dt.value = s.d; if (d2) d2.value = s.t; if (a2) a2.value = s.a;
        box.appendChild(line);
      });
      if (box.lastElementChild && !isBlankFree(box.lastElementChild)) { // 입력할 빈 자유 줄 하나는 항상 남긴다
        var w2 = document.createElement("div"); w2.innerHTML = tpl.innerHTML;
        if (w2.firstElementChild) box.appendChild(w2.firstElementChild);
      }
    }
    if (window.__toast) window.__toast("작성 중이던 내용을 불러왔습니다.");
    // 뺀 줄·고친 내용을 되돌릴 길 — 저장본을 버리고 서버가 준 처음 모습으로.
    var reset = form.querySelector("[data-compose-reset]");
    if (reset) {
      reset.classList.remove("hidden");
      reset.addEventListener("click", function () {
        if (!window.confirm("적어 둔 내용을 지우고 처음부터 다시 쓸까요?")) return;
        if (saveT) clearTimeout(saveT);
        saveT = null;
        try { localStorage.removeItem(KEY); localStorage.removeItem(ITEMS_KEY); } catch (_e) {}
        window.location.reload();
      });
    }
  }
  form.addEventListener("input", schedule);
  form.addEventListener("change", schedule);
  form.addEventListener("click", function (e) {
    if (e.target.closest && (e.target.closest("[data-compose-remove]") || e.target.closest("[data-compose-add]") || e.target.closest("[data-payer-suggest]"))) schedule();
  });
  window.addEventListener("pagehide", function () { if (saveT) { clearTimeout(saveT); persist(); } });
  // 발행하면 삭제 — 막힌 제출(항목 없음·0원 취소)은 유지, 미리보기 PDF는 대상 아님.
  form.addEventListener("submit", function (e) {
    if (e.defaultPrevented) return;
    if (e.submitter && e.submitter.getAttribute("formtarget") === "_blank") return;
    // saveT를 비워야 이동 직전 pagehide가 다시 저장하지 않는다.
    if (saveT) clearTimeout(saveT);
    saveT = null;
    try { localStorage.removeItem(KEY); localStorage.removeItem(ITEMS_KEY); } catch (_e) {}
  });

  // ── 참고 금액(개편 6단계) — 누르면 그 줄 금액칸에. 청구처를 바꾸면 그 청구처의 지난 금액으로 다시 받는다. ──
  form.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest("[data-last-fill]");
    if (!b) return;
    var row = b.closest("[data-compose-line]"), a = row && row.querySelector("[data-compose-amount]");
    if (!a) return;
    a.value = num(b.getAttribute("data-last-fill")).toLocaleString("en-US");
    a.dispatchEvent(new Event("input", { bubbles: true })); // 합계·자동 저장 갱신
  });
  function payerId() {
    var c = payer && payer.querySelector("[data-pk-cid]"), p = payer && payer.querySelector("[data-pk-pid]");
    return (c && c.value) || (p && p.value) || "";
  }
  var refPayer = form.getAttribute("data-ref-payer") || ""; // 서버가 참고 금액을 그린 청구처(자동 저장 복원으로 지금 값과 다를 수 있다)
  function refreshRefs() {
    var id = payerId();
    if (id === refPayer) return;
    refPayer = id;
    var cells = form.querySelectorAll("[data-last-amount]");
    Array.prototype.forEach.call(cells, function (c) { c.textContent = ""; }); // 남의 금액이 남아 있지 않게 먼저 비운다
    if (!id || !cells.length) return;
    var keys = Array.prototype.map.call(cells, function (c) { return c.getAttribute("data-last-amount"); });
    fetch("/invoices/last-amounts?payer=" + encodeURIComponent(id) + "&items=" + keys.join(","))
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (map) {
        if (!map || refPayer !== id) return; // 그 사이 다른 청구처로 바꿨으면 버린다
        Array.prototype.forEach.call(form.querySelectorAll("[data-last-amount]"), function (c) {
          var ref = map[c.getAttribute("data-last-amount")];
          if (!ref) return;
          var b = document.createElement("button");
          b.type = "button";
          b.className = "text-xs text-muted hover:text-primary";
          b.title = "누르면 금액칸에 넣습니다";
          b.setAttribute("data-last-fill", ref.amount);
          b.textContent = ref.text;
          c.appendChild(b);
        });
      })
      .catch(function () {}); // 참고 정보라 실패해도 작성은 계속된다
  }
  if (payer) {
    form.addEventListener("input", refreshRefs);
    form.addEventListener("change", refreshRefs);
    refreshRefs();
  }
  update();
})();
