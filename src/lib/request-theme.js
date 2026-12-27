"use strict";

/**
 * 요청별 테마 컨텍스트(2026-07-21) — 서버가 `<html>`에 data-theme를 **첫 페인트에** 렌더하기 위한 것.
 *
 * 왜: 테마(라이트/다크)는 그동안 theme-init.js가 <head>에서 세팅했는데, dev는 그 파일을 매 이동마다
 * 다시 받고(캐시 max-age=0) 프로덕션도 첫 방문엔 캐시가 없어, 그 지연 동안 서버 기본(라이트)이 먼저 그려졌다
 * 다크로 바뀌는 깜빡임이 있었다(사용자 리포트). 값을 **쿠키**로 두면 서버가 첫 HTML에 바로 넣어 깜빡임이 없다.
 *
 * 30여 곳의 layout() 호출부를 안 건드리려고 AsyncLocalStorage로 요청 컨텍스트를 흘린다(Node 내장·의존성 0).
 * 미들웨어가 쿠키를 담아 다운스트림을 감싸고, layout()이 currentThemeAttrs()로 읽는다.
 * 테스트는 컨텍스트 없이 layout()을 직접 부르므로 기본값(테마 없음 = OS 추종)을 돌려준다.
 *
 * theme-init.js는 여전히 남는다 — 첫 방문(쿠키 없음)·OS 테마 변경·쿠키만 지운 경우의 폴백 + 쿠키 기록(다음 이동부터 서버가 앎).
 *
 * ⚠️ 팔레트(시각 스타일 선택) 축은 2026-07-30 폐지 — 테마가 하나(라이트/다크만)라 흘릴 값이 theme 하나다.
 *    브라우저에 남은 옛 `palette` 쿠키는 아무도 읽지 않아 무해하다(만료되면 사라진다).
 */
const { AsyncLocalStorage } = require("async_hooks");

const als = new AsyncLocalStorage();

function runWithTheme(store, next) {
  return als.run(store || {}, next);
}

/**
 * `<html>`에 넣을 속성값. 쿠키가 없으면 테마 미설정(= OS 추종을 CSS/theme-init에 위임).
 */
function currentThemeAttrs() {
  const s = als.getStore() || {};
  const theme = s.theme === "dark" || s.theme === "light" ? s.theme : null;
  return { theme };
}

/** 왼쪽 메뉴의 바로가기(server.js가 넣은 함수를 그때 부른다). 실패해도 화면은 떠야 한다 — 오류 화면도 같은 틀을 쓴다. */
function currentShortcuts() {
  const { shortcuts } = als.getStore() || {};
  try {
    return shortcuts ? shortcuts() : { upcoming: [], billable: [] };
  } catch (e) {
    console.warn("[shortcuts]", e.message);
    return { upcoming: [], billable: [] };
  }
}

module.exports = { runWithTheme, currentThemeAttrs, currentShortcuts };
