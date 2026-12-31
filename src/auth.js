"use strict";

const jwt = require("jsonwebtoken");
const { config } = require("./config");
const { db } = require("./db");
const { renameStaff } = require("./data/people-links"); // db만 의존 — 순환 없음
const { logAccessDaily, clientIp } = require("./lib/audit"); // 접속 기록(하루 첫 1건, fail-safe)
const { deviceLabel } = require("./lib/user-agent"); // 기기 이름(브라우저/OS)

// 인증 = 전원 Google 화이트리스트 로그인. 비밀번호(scrypt) 계정은 폐기됨.

// ── 세션 = httpOnly 서명 JWT 쿠키(30일) ──

/** user → 서명된 JWT(클레임은 최소: id/role/email). */
function signToken(user) {
  return jwt.sign(
    { uid: user.id, role: user.role, email: user.email },
    config.sessionSecret,
    { expiresIn: "30d" }
  );
}

function setSessionCookie(res, user) {
  res.cookie(config.cookieName, signToken(user), {
    httpOnly: true,
    secure: config.isProd, // 프로덕션은 HTTPS 전용
    sameSite: "lax",
    maxAge: config.sessionMaxAgeMs,
    path: "/",
  });
}

function clearSessionCookie(res) {
  res.clearCookie(config.cookieName, { path: "/" });
}

// ── 사용자 조회/생성 ──

function findUserById(id) {
  return db().prepare("SELECT * FROM users WHERE id = ?").get(id);
}
function findUserByEmail(email) {
  return db()
    .prepare("SELECT * FROM users WHERE email = ?")
    .get(String(email || "").trim().toLowerCase());
}

/**
 * Google 로그인 화이트리스트 처리.
 * - ADMIN_EMAIL과 일치하면 부트스트랩 치프(admin)로 보장(없으면 생성).
 * - 그 외에는 관리자가 미리 등록한 활성 사용자(users 행)만 로그인 허용 — 등록된 role 그대로.
 * - 화이트리스트에 없거나 비활성이면 null(로그인 거부).
 * @returns {object|null} 로그인 허용 시 user, 아니면 null
 */
/** 로그인 성공 시각 기록(계정 위생 표시용 — fail-safe, 로그인 흐름을 절대 막지 않음). */
function touchLastLogin(userId) {
  try { db().prepare("UPDATE users SET last_login = datetime('now') WHERE id = ?").run(Number(userId)); } catch (_e) { /* 표시용 — 무시 */ }
}

function upsertUserFromGoogle(profile) {
  const email = String(profile.email || "").trim().toLowerCase();
  if (!email) return null;
  const isBootstrapAdmin = Boolean(config.adminEmail) && email === config.adminEmail;
  const existing = findUserByEmail(email);

  if (existing) {
    if (!existing.active && !isBootstrapAdmin) return null; // 비활성 차단
    // ADMIN_EMAIL이라도 기존 역할 존중(스태프·대표로 강등 가능). 단 활성 치프가 0이면 락아웃 방지로 chief 복구.
    let role = existing.role;
    if (isBootstrapAdmin && existing.role !== "chief") {
      const otherChiefs = db().prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'chief' AND active = 1 AND id != ?").get(existing.id).n;
      if (otherChiefs === 0) role = "chief";
    }
    db()
      .prepare("UPDATE users SET name=?, google_sub=?, role=?, active=1 WHERE id=?")
      .run((existing.name && existing.name.trim()) ? existing.name : (profile.name || ""), profile.sub || existing.google_sub || null, role, existing.id); // 기존 이름 보존(한글 수동 수정이 Google 영문에 덮어쓰이지 않게); 빈 경우만 Google 이름
    const u = findUserById(existing.id);
    syncUserToManager(u); // 로그인 시 하우스 엔지니어 이름을 작업 담당자로 동기화
    ensureContactForUserSafe(u); // 로그인 계정(owner 포함)을 연락처에 연결(부트스트랩 치프 등 누락 방지)
    return u;
  }

  // 신규: 부트스트랩 치프만 자동 생성, 그 외 미등록 이메일은 거부.
  if (!isBootstrapAdmin) return null;
  const info = db()
    .prepare("INSERT INTO users (email, role, name, google_sub, active) VALUES (?, 'chief', ?, ?, 1)")
    .run(email, profile.name || "", profile.sub || null);
  const u = findUserById(info.lastInsertRowid);
  syncUserToManager(u);
  ensureContactForUserSafe(u);
  return u;
}

// data.js는 auth.js를 require하므로(순환) 로드시점 import 대신 호출시점 lazy require + fail-safe.
function ensureContactForUserSafe(u) {
  try { require("./data").ensurePartyForUser(u); } catch (e) { /* 연락처 연동 실패는 로그인 비차단 */ }
}

/**
 * 하우스 엔지니어(로그인 사용자) → 작업 담당자(project_managers) 자동 동기화.
 * 활성 + 이름 있으면 링크 담당자 행 upsert(이름·이메일·활성), 비활성/이름없음이면 링크 담당자 비활성.
 * 외주 작업자(user_id=null)는 건드리지 않는다.
 */
function syncUserToManager(user) {
  if (!user || !user.id) return;
  const name = String(user.name || "").trim();
  const existing = db().prepare("SELECT * FROM project_managers WHERE user_id = ?").get(user.id);
  // 역할은 보지 않는다 — 대표(owner)도 PM·세션·작업에 배정된다(2026-08-02 사용자 결정).
  if (!name || !user.active) {
    if (existing) db().prepare("UPDATE project_managers SET active = 0 WHERE id = ?").run(existing.id);
    return;
  }
  if (existing) {
    db().prepare("UPDATE project_managers SET email = ?, active = 1 WHERE id = ?").run(user.email || null, existing.id);
    if (existing.name !== name) renameStaff(existing.id, name); // 이름은 세션·작업·연락처까지 함께(개편 8단계)
  } else {
    db().prepare("INSERT INTO project_managers (name, email, active, user_id) VALUES (?, ?, 1, ?)").run(name, user.email || null, user.id);
  }
}

// ── 미들웨어 ──

// 보기 모드(2026-07-09 사용자 요청) — 치프가 실제 권한 변경 없이 대표/스태프 화면을 미리보는 모드 전환.
// 쿠키는 평문이어도 안전: attachUser가 **실제 role=chief일 때만** 적용하므로 권한 '축소'만 가능(상승 불가).
const VIEWAS_COOKIE = "omg_viewas";

/** 쿠키 검증 → req.user 채움(없으면 null). 비활성 계정은 차단. 라우트를 막지는 않음.
 *  치프 + 보기 모드 쿠키(owner|staff)면 req.user.role을 그 역할로 바꿔 전 화면·게이트가 그 역할로 동작
 *  (req.user.real_role="chief"·view_as에 원 역할 보존 — DB users.role은 불변). */
function attachUser(req, _res, next) {
  req.user = null;
  const token = req.cookies && req.cookies[config.cookieName];
  if (token) {
    try {
      const payload = jwt.verify(token, config.sessionSecret);
      const user = findUserById(payload.uid);
      // 활성 + 유효 역할(owner/chief/staff)만 세션 인정. 비활성화/역할 박탈 시 즉시 로그아웃 효과.
      if (user && user.active && isLoggedInRole(user)) {
        const v = req.cookies && req.cookies[VIEWAS_COOKIE];
        req.user = user.role === "chief" && (v === "owner" || v === "staff")
          ? { ...user, role: v, permissions: null, real_role: "chief", view_as: v }
          : user;
        // 접속 기록 — 사람당 하루 첫 1건(2026-07-20). 로그인 쿠키가 30일이라 '브라우저 켜서 ERP를 여는 것'은
        // 로그인 이벤트가 아니어서, 실제 사용 흔적은 여기서만 남길 수 있다. 역할은 **실제 역할**(user.role)로 —
        // 보기 모드 중이면 req.user.role이 축소돼 있어 그걸 쓰면 치프 접속이 스태프로 기록된다.
        logAccessDaily(user, deviceLabel(req.get && req.get("user-agent")), clientIp(req));
      }
    } catch {
      /* 만료/위조 토큰은 무시 */
    }
  }
  next();
}

// ── 권한 술어(역할 3단계) ──
function isOwner(user) {
  return Boolean(user) && user.role === "owner";
}
function isChief(user) {
  return Boolean(user) && user.role === "chief";
}
function isStaffRole(user) {
  return Boolean(user) && user.role === "staff";
}
/** 로그인 가능한 내부 역할(owner/chief/staff). */
function isLoggedInRole(user) {
  return isOwner(user) || isChief(user) || isStaffRole(user);
}
/** 프로젝트·항목·작업·클라이언트·연락처 편집 권한(치프/스태프/대표 — 2026-07-07 대표 전면 개방). */
function canEdit(user) {
  return isChief(user) || isStaffRole(user) || isOwner(user);
}

// ── 사람별 권한(환경설정 › 권한) ──
// 값이 없으면(users.permissions NULL) 역할 기본값(on). 치프는 언제나 전부 켜져 있다(잠금 방지).
const PERMISSIONS = [
  { key: "bill", label: "청구서", on: ["owner", "staff"] },
  { key: "tax", label: "계산서·입금", on: ["owner"] },
  { key: "payout", label: "외주 정산", on: ["owner"] },
  { key: "revenue", label: "매출", on: ["owner"] },
  { key: "deliver", label: "자료 전달", on: ["staff"] },
  { key: "settings", label: "환경설정", on: ["staff"] },
];

/** 아는 항목만, 정해진 순서로. 계산서·입금은 청구서를 볼 수 있어야 쓸 수 있다. */
function normalizePerms(keys) {
  const set = new Set(keys);
  if (set.has("tax")) set.add("bill");
  return PERMISSIONS.map((p) => p.key).filter((k) => set.has(k));
}
const defaultPerms = (role) => PERMISSIONS.filter((p) => role === "chief" || p.on.includes(role)).map((p) => p.key);
/** 이 사람에게 켜져 있는 권한 목록. */
function permsOf(user) {
  if (!user) return [];
  if (user.role === "chief" || user.permissions == null) return defaultPerms(user.role);
  return isLoggedInRole(user) ? normalizePerms(String(user.permissions).split(",")) : [];
}
const can = (user, key) => permsOf(user).includes(key);

const canBill = (user) => can(user, "bill");
/** 계산서 발행·입금 처리, 청구 내역 CSV. */
const canInvoice = (user) => can(user, "tax");
const canPayout = (user) => can(user, "payout");
const canRevenue = (user) => can(user, "revenue");
const canDeliver = (user) => can(user, "deliver");
const canSettings = (user) => can(user, "settings");

/** 로그인 필수. 아니면 로그인 페이지로(브라우저) 또는 401(API). */
function requireAuth(req, res, next) {
  if (req.user) return next();
  if (req.path && req.path.startsWith("/api")) return res.status(401).json({ error: "unauthorized" });
  if (req.accepts("html")) return res.redirect("/login?next=" + encodeURIComponent(req.originalUrl));
  return res.status(401).json({ error: "unauthorized" });
}

/** 권한 게이트 공통 처리: 미로그인=401/로그인 리다이렉트, 권한부족=403. */
function gate(predicate, denyMessage) {
  return function (req, res, next) {
    if (req.user && predicate(req.user)) return next();
    if (!req.user) {
      if (req.path && req.path.startsWith("/api")) return res.status(401).json({ error: "unauthorized" });
      if (req.accepts("html")) return res.redirect("/login?next=" + encodeURIComponent(req.originalUrl));
      return res.status(401).json({ error: "unauthorized" });
    }
    if (req.path && req.path.startsWith("/api")) return res.status(403).json({ error: "forbidden" });
    if (req.accepts("html")) return res.status(403).send(denyMessage);
    return res.status(403).json({ error: "forbidden" });
  };
}

/** 치프/스태프/대표 — 프로젝트·항목·작업·클라이언트·연락처 편집. */
const requireEditor = gate(canEdit, "권한이 없습니다(편집 권한 필요).");
/** 치프 전용 — 스태프·담당자·클라이언트·설정 관리. */
const requireChief = gate(isChief, "권한이 없습니다(치프 엔지니어 전용).");
const requireBilling = gate(canBill, "권한이 없습니다(청구서).");
const requireInvoice = gate(canInvoice, "권한이 없습니다(계산서·입금).");
const requirePayout = gate(canPayout, "권한이 없습니다(외주 정산).");
const requireRevenue = gate(canRevenue, "권한이 없습니다(매출).");
const requireDeliver = gate(canDeliver, "권한이 없습니다(자료 전달).");
const requireSettings = gate(canSettings, "권한이 없습니다(환경설정).");

// ── Google OAuth2 클라이언트 ──
function oauthClient() {
  const { google } = require("googleapis");
  return new google.auth.OAuth2(
    config.google.clientId,
    config.google.clientSecret,
    config.google.redirectUri
  );
}

module.exports = {
  signToken,
  setSessionCookie,
  clearSessionCookie,
  findUserById,
  findUserByEmail,
  upsertUserFromGoogle,
  syncUserToManager,
  attachUser,
  touchLastLogin,
  VIEWAS_COOKIE,
  isOwner,
  isChief,
  isStaffRole,
  isLoggedInRole,
  canEdit,
  PERMISSIONS,
  normalizePerms,
  defaultPerms,
  permsOf,
  can,
  canBill,
  canInvoice,
  canPayout,
  canRevenue,
  canDeliver,
  canSettings,
  requireAuth,
  requireEditor,
  requireChief,
  requireBilling,
  requireInvoice,
  requirePayout,
  requireRevenue,
  requireDeliver,
  requireSettings,
  oauthClient,
};
