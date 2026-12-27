"use strict";

const path = require("path");
const express = require("express");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const cookieParser = require("cookie-parser");

const { config } = require("./config");
const { init } = require("./db");
const { attachUser } = require("./auth");
const { runWithTheme } = require("./lib/request-theme");
const { sidebarShortcuts } = require("./data/dashboard");
const { errorPage } = require("./views");

const authRoutes = require("./routes/auth.routes");
const dashboardRoutes = require("./routes/dashboard.routes");
const projectRoutes = require("./routes/projects.routes");
const deliverableRoutes = require("./routes/deliverables.routes");
const invoiceRoutes = require("./routes/invoices.routes");
const sessionRoutes = require("./routes/sessions.routes");
const newRoutes = require("./routes/new.routes"); // /new 빠른 생성(개편 1단계)
const searchRoutes = require("./routes/search.routes");
const clientRoutes = require("./routes/clients.routes");
const contactRoutes = require("./routes/contacts.routes");
const workerRoutes = require("./routes/workers.routes");
const revenueRoutes = require("./routes/revenue.routes");
const settingsRoutes = require("./routes/settings.routes");
const maintenanceRoutes = require("./routes/maintenance.routes");
const equipmentRoutes = require("./routes/equipment.routes");

init(); // 스키마/마이그레이션 보장

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1); // Render 등 프록시 뒤에서 secure 쿠키/IP 정확히

// ── 보안 헤더(helmet + CSP). 인라인 스크립트 없음 → 엄격 CSP 가능 ──
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "https://fonts.googleapis.com", "https://cdn.jsdelivr.net"],
        fontSrc: ["'self'", "https://fonts.gstatic.com", "https://cdn.jsdelivr.net", "data:"],
        imgSrc: ["'self'", "data:"],
        connectSrc: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
      },
    },
    crossOriginEmbedderPolicy: false,
  })
);

// ── Rate limit(쓰기/로그인 보호) ──
app.use(
  rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 600, // 1인+소수 클라이언트엔 충분
    standardHeaders: true,
    legacyHeaders: false,
  })
);

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

// 동일 출처 검사(CSRF 방어). 프로토콜(http/https) 차이는 무시하고 host(도메인:포트)로 비교한다.
// CSP upgrade-insecure-requests 등으로 브라우저가 폼 Origin을 https로 올려 보내도 같은 host면 허용.
function hostOf(urlOrHost) {
  if (!urlOrHost) return "";
  try {
    return new URL(urlOrHost.includes("://") ? urlOrHost : `http://${urlOrHost}`).host;
  } catch {
    return "";
  }
}

function sameOriginRequest(req) {
  if (SAFE_METHODS.has(req.method)) return true;

  // 1) Fetch Metadata 우선: 브라우저가 보내는 신뢰 가능한 헤더(JS로 변조 불가).
  //    동일 출처 폼 제출은 same-origin, 외부 사이트의 CSRF는 cross-site로 구분된다.
  const fetchSite = req.get("sec-fetch-site");
  if (fetchSite) {
    // same-site는 뺀다(2026-08-22 감사) — 등록 가능 도메인이 같으면 붙는데, studios.omgworks.kr(공개
    // CMS 보유)도 erp.omgworks.kr과 same-site라 이 검사를 통과하고 SameSite=Lax 쿠키도 함께 실린다.
    // CSRF 토큰이 없는 구조라 origin 검사가 유일한 방어선인데, 이 앱엔 정당한 서브도메인 호출자가 없다.
    return fetchSite === "same-origin" || fetchSite === "none";
  }

  // 2) 폴백: Origin host(도메인:포트) 비교(프로토콜 차이는 무시).
  const origin = req.get("origin");
  if (origin) {
    const originHost = hostOf(origin);
    return originHost === hostOf(req.get("host")) || originHost === hostOf(config.baseUrl);
  }

  // 3) Origin·Sec-Fetch-Site 둘 다 없는 경우:
  //    서버-투-서버 요청(Authorization 헤더 보유) 또는 /internal/ 경로(cron 백업)는 허용.
  //    그 외는 기본 거부(CSRF 강화).
  if (req.get("authorization") || req.path.startsWith("/internal/")) return true;
  return false;
}

app.use((req, res, next) => {
  if (sameOriginRequest(req)) return next();
  // 쿼리스트링은 로그에서 제외(req.path) — 토큰 등 시크릿이 경고 로그에 남지 않도록.
  console.warn(`[bad-origin] ${req.method} ${req.path} sec-fetch-site=${req.get("sec-fetch-site") || "-"} origin=${req.get("origin") || "-"}`);
  if (req.accepts("html")) return res.status(403).send(errorPage({ code: 403, title: "요청 출처를 확인할 수 없습니다", message: "보안을 위해 외부 출처에서 온 요청을 차단했습니다.", user: null }));
  return res.status(403).json({ error: "bad_origin" });
});

app.use(cookieParser());
app.use(express.urlencoded({ extended: true, limit: "1mb" })); // 클래식 폼 POST
app.use(express.json({ limit: "1mb" }));

// 왼쪽 메뉴의 바로가기도 같은 컨텍스트로 넘긴다(layout을 부르는 라우트마다 전달하지 않으려고).
// 테마(라이트/다크) 쿠키를 요청 컨텍스트에 담아 layout()이 <html>에 첫 페인트로 렌더(FOUC 방지, 2026-07-21).
// 나머지 요청 처리를 AsyncLocalStorage 컨텍스트로 감싼다(cookieParser 이후라 req.cookies 사용 가능).
app.use((req, _res, next) => runWithTheme({ theme: req.cookies.theme, shortcuts: () => sidebarShortcuts(req.user) }, next));

// 모든 요청에 req.user 부착(라우트 차단은 각 라우트의 미들웨어가 담당)
app.use(attachUser);

// 로그인 상태 응답은 전부 no-store(2026-08-22 감사) — 일부 민감 라우트(청구·매출·정산 등)만
// 개별적으로 no-store를 붙이고 있었는데, 정작 주민등록번호·계좌번호가 렌더되는 화면 대부분은
// Cache-Control이 아예 없어 브라우저 디스크 캐시에 남을 수 있었다. 개별 라우트의 기존 헤더는
// 그대로 둬도 무해(같은 값 재설정).
app.use((req, res, next) => {
  if (req.user) res.setHeader("Cache-Control", "private, no-store");
  next();
});

// 헬스체크(인증 불필요)
app.get("/healthz", (_req, res) => res.json({ ok: true }));

// 파비콘: 실제 아이콘은 모든 페이지 <head>의 인라인 SVG data-URI(views.js FAVICON)로 나간다.
// 브라우저가 관례적으로 자동 요청하는 이 경로들은 파일이 없어 404 핸들러로 갔고, 파비콘 요청의
// Accept 헤더에 */*가 있어 `req.accepts("html")`이 참 → 매 요청마다 전체 errorPage를 렌더했다.
// 여기서 204로 끊는다(본문 없음 = 브라우저는 <link> 아이콘을 계속 사용).
app.get(["/favicon.ico", "/apple-touch-icon.png", "/apple-touch-icon-precomposed.png"], (_req, res) => res.status(204).end());

// ── 라우트 ──
// 중요(플레이북 §3-1): 인증 게이팅 라우트가 정적 서빙보다 먼저 와야 한다.
// 보호 대상 HTML은 모두 서버 렌더 라우트이며, static은 /css·/js 자산만 제공한다.
app.use("/", authRoutes); // /login, /auth/google, /logout, (/dev-login)
app.use("/", maintenanceRoutes); // /internal/cron/* (BACKUP_TOKEN 게이트, 세션 불필요)
app.use("/", dashboardRoutes); // /  (requireAuth)
app.use("/projects", projectRoutes); // requireAuth(열람) — 내부 도구: 로그인 직원 전 프로젝트 열람, 편집·작업·자료는 requireEditor
app.use("/", deliverableRoutes); // /deliverables, /projects/:pid/deliverables, 공개 /d/:token
app.use("/invoices", invoiceRoutes); // 목록·생성·삭제·PDF=requireBilling(치프·대표·스태프), 계산서·입금 처리=requireInvoice(치프·대표)
app.use("/", sessionRoutes); // /sessions (일정) + 세션 CRUD
app.use("/new", newRoutes); // 빠른 생성(세션·작업 + 프로젝트 자동 생성) — requireEditor
app.use("/clients", clientRoutes); // requireEditor(목록·상세·편집·첨부 서류 모두 치프·스태프)
app.use("/contacts", contactRoutes); // requireEditor (클라이언트 측 담당자 마스터 + 소속 이력)
app.use("/workers", workerRoutes); // 열람·정산=requireInvoice(치프·대표), 추가·삭제·수정(마스터)=requireChief
app.use("/revenue", revenueRoutes); // requireInvoice (담당 엔지니어별 매출, 대표·치프 — 스태프 제외)
app.use("/settings", settingsRoutes); // requireEditor(환경설정·콘텐츠=치프·스태프), 로그인 계정 관리(/users*)만 requireChief
app.use("/equipment", equipmentRoutes); // requireEditor(대표·치프·스태프) — 보유 장비 대장 CRUD
app.use("/search", searchRoutes); // 전역 통합 검색 — /search(전체 결과 페이지)·/search/suggest(드롭다운 JSON), requireAuth

// 정적 자산(css/js)만 — 보호 대상 HTML은 여기 없음
app.use(
  express.static(path.join(__dirname, "..", "public"), {
    index: false,
    // 1시간 → 1년 immutable(2026-07-20 성능 점검). 참조 URL이 전부 `?v=<ASSET_VERSION>`이라
    // 파일이 바뀌면 URL 자체가 바뀐다 → 옛 캐시를 붙들 수 없다. 1시간이면 한 시간마다 자산 4개를
    // 재검증(304)하는데, 원본이 싱가포르라 왕복 1회가 ~65ms다. immutable은 그 재검증 자체를 없앤다.
    // ⚠️ 전제: layout이 참조하는 정적 파일이 **전부** views.js ASSET_FILES에 들어 있어야 한다.
    maxAge: config.isProd ? "365d" : 0,
    immutable: config.isProd,
  })
);

// 404
app.use((req, res) => {
  if (req.accepts("html")) return res.status(404).send(errorPage({ code: 404, title: "페이지를 찾을 수 없습니다", message: "주소를 확인해 주세요.", user: req.user }));
  res.status(404).json({ error: "not_found" });
});

// 전역 에러 핸들러(필수: listen 안정화 + 500 노출 방지)
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, _next) => {
  console.error("[error]", err && err.stack ? err.stack : err);
  if (res.headersSent) return;
  if (err && err.code === "LIMIT_FILE_SIZE") {
    const msg = `업로드 파일은 ${config.maxUploadMb}MB 이하여야 합니다.`;
    if (req.accepts("html")) return res.status(413).send(errorPage({ code: 413, title: "파일이 너무 큽니다", message: msg, user: req.user }));
    return res.status(413).json({ error: "file_too_large", maxUploadMb: config.maxUploadMb });
  }
  if (req.accepts("html")) return res.status(500).send(errorPage({ code: 500, title: "서버 오류가 발생했습니다", message: "잠시 후 다시 시도해 주세요.", user: req.user }));
  res.status(500).json({ error: "server_error" });
});

// 0.0.0.0 바인딩(플레이북 §3-5): 포트 즉시 감지로 무중단 재배포
const server = app.listen(config.port, "0.0.0.0", () => {
  console.log(`🎙️  OMG Studios ERP listening on ${config.baseUrl} (port ${config.port})`);
  if (process.env.NODE_ENV !== "test") require("./calendar-check").start(); // 구글 캘린더와 다른 일정 찾기(10분마다)
  if (config.devLogin) console.log("⚠️  DEV_LOGIN 활성화 — /dev-login 사용 가능(프로덕션 금지)");
  if (!config.googleConfigured) console.log("ℹ️  Google OAuth 미설정 — 관리자 OAuth 로그인 비활성(DEV_LOGIN으로 검증)");
});

process.on("unhandledRejection", (r) => console.error("[unhandledRejection]", r));
process.on("uncaughtException", (e) => console.error("[uncaughtException]", e));

// 배포 재시작(SIGTERM) 시 진행 중인 알림 전송(fire-and-forget)을 최대 5초 기다린 뒤 종료.
// main 커밋=자동배포라 재시작이 잦은데, 즉시 종료되면 방금 발행한 청구의 알림이 무음 유실된다(2026-07-13 점검).
process.once("SIGTERM", async () => {
  try {
    const { drained } = await require("./notify").drainNotifications(5000);
    if (drained) console.log(`[shutdown] 진행 중 알림 ${drained}건 전송 대기 완료`);
  } catch (_e) { /* 종료를 막지 않음 */ }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref(); // close가 안 끝나도 종료 보장
});

module.exports = server;
