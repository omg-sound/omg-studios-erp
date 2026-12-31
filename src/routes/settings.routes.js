"use strict";

const express = require("express");
const { db } = require("../db");
const { requireChief, requireSettings, isChief, syncUserToManager, findUserById, PERMISSIONS, normalizePerms, defaultPerms, permsOf } = require("../auth");
const { normalizeRole } = require("../config");
const { detectMimeFromBuffer } = require("../lib/attachments");
const {
  createRoom,
  updateRoom,
  moveRoom,
  deleteRoom,
  bulkUpdateRooms,
  createTaskType,
  updateTaskType,
  moveTaskType,
  deleteTaskType,
  bulkUpdateTaskTypes,
  setStudioInfo,
  setStudioLogo,
  setProMinutes,
  setDefaultBooker,
  syncManagerToParty,
  ensurePartyForManager,
  ensurePartyForUser,
  formatPhone,
  getParty,
  setPartyGoogleRef,
} = require("../data");
const { layout, pageHeader, esc, flashBanner } = require("../views");
const {
  peopleTab,
  taskTypesPane,
  driveStorageSection,
  studioCalendarSection,
  roomsSection,
  bookingDefaultsSection,
  studioInfoSection,
  alertsSection,
  googleContactsSection,
  systemTab,
  systemWarnings,
  isBootstrapChief,
  settingsKeys,
  settingsTabs,
  permissionsPane,
} = require("../views.settings");
const { facts, outLink } = require("../views.party");
const { asyncHandler } = require("../lib/async");
const { logAudit } = require("../lib/audit"); // 파괴적·재무 액션 기록(fail-safe)
const multer = require("multer");
const drive = require("../drive");
const { migrateLocalFilesToDrive, driveFileCount } = require("../lib/storage-migrate");

// 로고 업로드(작은 이미지) — 메모리 버퍼로 받아 base64 data URI로 저장. 2MB 제한.
const logoUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024 } });
const calendar = require("../calendar");
const alerts = require("../notify");
const mailer = require("../mailer");
const { syncSessionEvent } = require("./sessions.routes"); // 캘린더 재동기화 버튼 — 세션 저장과 같은 동기화 경로

const router = express.Router();

router.get("/", requireSettings, asyncHandler(async (req, res) => {
  // 옛 ?tab= 링크 호환(리다이렉트·북마크·코드 잔재) — 새 키로 302.
  const TAB_MAP = { settings: "rooms", content: "tasks", people: "users", system: "system" }; // content=옛 요금표+작업 종류 → 작업 종류(요금표 삭제)
  if (req.query.tab && TAB_MAP[req.query.tab]) {
    const q = new URLSearchParams(req.query); q.delete("tab"); q.set("s", TAB_MAP[req.query.tab]);
    return res.redirect(`/settings?${q.toString()}`);
  }
  if (req.query.s === "rates") return res.redirect("/settings?s=rooms"); // 요금표 화면 삭제(개편 3·4단계) — 옛 북마크
  const chief = isChief(req.user);
  const cur = settingsKeys(chief).includes(req.query.s) ? req.query.s : "rooms";
  const warnCount = systemWarnings().length;

  let pane;
  // 룸별 캘린더 select용 목록 — 자동 연동이 켜져 있을 때만 구글에 묻는다(꺼져 있으면 고를 의미가 없고 API 왕복만 생긴다).
  if (cur === "rooms") pane = roomsSection(calendar.syncStatus().ok ? await calendar.listCalendars() : []);
  else if (cur === "tasks") pane = taskTypesPane();
  else if (cur === "booking") pane = bookingDefaultsSection();
  else if (cur === "users") pane = peopleTab(req.user);
  else if (cur === "perms") pane = permissionsPane();
  else if (cur === "studio") pane = studioInfoSection();
  else if (cur === "google") pane = (await studioCalendarSection(chief)) + driveStorageSection() + googleContactsSection(chief);
  else if (cur === "alerts") pane = alertsSection(chief);
  else pane = systemTab(chief);

  const body = `
    ${pageHeader({ title: "환경설정" })}
    ${settingsTabs(cur, { warnCount, chief })}
    <div class="composer composer-flat">${flashBanner(req.query)}${pane}</div>`;
  res.send(layout({ title: "환경설정", user: req.user, current: "/settings", body, sheet: true }));
}));

// ── 거래명세서 로고 업로드/삭제(base64 data URI, admin_state) ──
// 매직바이트 검증은 lib/attachments.detectMimeFromBuffer 공용(2026-08-22 감사 — 이 라우트만 별도
// 구현을 두고 있었고, 판정도 클라이언트가 보낸 mimetype으로 먼저 분기하는 반대 방향이었다).
router.post("/studio-logo", requireSettings, logoUpload.single("logo"), (req, res) => {
  const f = req.file;
  if (f && f.buffer && f.buffer.length) {
    const mime = detectMimeFromBuffer(f.buffer);
    if (mime !== "image/png" && mime !== "image/jpeg") return res.status(400).send("PNG 또는 JPG 이미지만 업로드할 수 있습니다.");
    setStudioLogo(`data:${mime};base64,${f.buffer.toString("base64")}`);
  }
  res.redirect("/settings?s=studio&flash=saved");
});
router.post("/default-booker", requireSettings, (req, res) => {
  setDefaultBooker(req.body.default_booker);
  res.redirect("/settings?s=booking&flash=saved");
});
// Drive 저장 폴더 점검 — 실제 Drive API로 폴더 존재 확인 + 바로가기 링크. 없으면 생성.
router.get("/drive-check", requireSettings, asyncHandler(async (req, res) => {
  if (!drive.isLinked()) return res.redirect("/settings?s=google&flash=drive_unlinked");
  let result;
  try {
    const f = await drive.checkFolder();
    // 실제 업로드 경로 왕복 — 작은 파일을 올렸다가 바로 지운다.
    let uploadOk = true;
    try { await drive.probeUpload(); } catch (pe) { uploadOk = false; console.warn("[drive-check] probe 실패:", pe && pe.message); }
    result = facts([
      ["폴더", f.webViewLink ? outLink(f.webViewLink, f.name) : esc(f.name)],
      ["상태", f.trashed ? '<span class="text-danger">휴지통에 있음 — Drive에서 복원하세요</span>' : "정상"],
      ["올리기", uploadOk ? "정상" : '<span class="text-danger">실패</span>'],
      ["파일", `${driveFileCount()}개`],
    ]);
  } catch (e) {
    result = `<p class="text-sm text-danger">폴더를 확인하지 못했습니다: ${esc((e && e.message) || String(e))}</p>
      <p class="mt-1 text-sm text-muted">서비스 계정 설정(GOOGLE_SA_KEY·DRIVE_ERP_DRIVE_ID·DRIVE_ERP_ROOT_FOLDER_ID)이나 폴더 권한을 확인하세요.</p>`;
  }
  const body = `
    ${pageHeader({ title: "공유 드라이브 확인", back: { href: "/settings?s=google", label: "환경설정" } })}
    ${result}`;
  res.send(layout({ title: "공유 드라이브 확인", user: req.user, current: "/settings", body }));
}));

// 로컬 저장 파일(client_files·deliverables)을 구글 Drive로 이관. Drive 연동 필요.
router.post("/migrate-drive", requireSettings, asyncHandler(async (req, res) => {
  const r = await migrateLocalFilesToDrive();
  if (!r.ok) return res.redirect("/settings?s=google&flash=drive_unlinked");
  // 결과는 섹션 재렌더(남은 로컬 수)로 확인. 실패분이 있으면 로그.
  if (r.failed.length) console.warn("[migrate-drive] failed:", JSON.stringify(r.failed));
  res.redirect(`/settings?s=google&flash=${r.failed.length ? "drive_partial" : "drive_done"}`);
}));
router.post("/studio-logo/delete", requireSettings, (req, res) => {
  setStudioLogo(null);
  res.redirect("/settings?s=studio&flash=deleted");
});

// ── 스튜디오 캘린더 선택 저장 ──
router.post("/studio-calendar", requireSettings, (req, res) => {
  calendar.setStudioCalendarId(req.body.calendar_id);
  res.redirect("/settings?s=google&flash=saved");
});

// ── 기존 캘린더 일정 재동기화(1회성 관리 액션) — 제목·설명 포맷을 최신 로직으로 다시 적용 ──
// gcal_event_id가 있는(=이미 구글 캘린더에 올라간) 세션 전부를 순회해 updateEvent만 다시 호출한다.
// 취소 세션도 포함한다(2026-10-22 사용자 요청 — 취소 기록도 룸 캘린더 기준으로 정리). 단 구글에서 지워진
// 취소 일정은 되살리지 않는다(recreate:false).
// 실패는 개별 건너뛰고 계속(전체 중단 방지) — fail-safe. 결과는 notice로 안내.
router.post("/resync-calendar", requireChief, asyncHandler(async (req, res) => {
  const rows = db().prepare("SELECT * FROM sessions WHERE gcal_event_id IS NOT NULL").all();
  // 저장과 같은 경로 — 구글에서 바꾼 시간은 덮어쓰지 않고, 지운 일정은 되살리지 않는다(개편 7단계). 던지지 않는다.
  let ok = 0, fail = 0, differ = 0;
  for (const s of rows) {
    const r = await syncSessionEvent(req.user, s);
    if (r.kept || r.gone) differ++; else if (r.synced) ok++; else fail++;
  }
  const notice = `캘린더 재동기화 완료 — 성공 ${ok}건${differ ? ` · 캘린더에서 바뀐 일정 ${differ}건은 그대로 둠(일정 › 캘린더 확인)` : ""}${fail ? ` · 실패 ${fail}건` : ""}(총 ${rows.length}건)`;
  res.redirect(`/settings?s=google&notice=${encodeURIComponent(notice)}${fail ? "&notice_warn=1" : ""}`);
}));

// ── 예약 일정 기본 장소 저장(레거시 단독 라우트 — 화면은 /booking-defaults 통합 폼을 씀, 존치) ──
router.post("/studio-location", requireSettings, (req, res) => {
  calendar.setStudioLocation(req.body.studio_location);
  res.redirect("/settings?s=booking&flash=saved");
});

// ── 기본 1Pro 시간(분) 저장 — 시간 입력 → 분 변환(레거시 단독 라우트 — 화면은 /booking-defaults 통합 폼을 씀, 존치) ──
router.post("/pro-minutes", requireSettings, (req, res) => {
  const hours = parseFloat(req.body.pro_hours);
  setProMinutes(Number.isFinite(hours) && hours > 0 ? Math.round(hours * 60) : null);
  res.redirect("/settings?s=booking&flash=saved");
});

// ── 예약 기본값 통합 저장(2026-07-28 화면당 저장 하나) — 기본 세션 시간·예약 담당자·기본 장소를 한 번에.
// 각 필드의 검증·정규화는 옛 /pro-minutes·/default-booker·/studio-location 본문과 동일(그대로 유지, 존치).
router.post("/booking-defaults", requireSettings, (req, res) => {
  const hours = parseFloat(req.body.pro_hours);
  setProMinutes(Number.isFinite(hours) && hours > 0 ? Math.round(hours * 60) : null);
  setDefaultBooker(req.body.default_booker);
  calendar.setStudioLocation(req.body.studio_location);
  res.redirect("/settings?s=booking&flash=saved");
});

// ── 공급자(스튜디오) 세금정보 저장 — 거래명세서 PDF용. 평문 admin_state ──
router.post("/studio-info", requireSettings, (req, res) => {
  setStudioInfo(req.body);
  res.redirect("/settings?s=studio&flash=saved");
});

// ── 알림 웹훅 설정/테스트(레거시 단독 라우트 — 화면은 /alerts 통합 폼을 씀, 존치) ──
router.post("/alert-webhook", requireChief, (req, res) => {
  alerts.setWebhookUrl(req.body.webhook_url); // 암호화 저장(또는 비우면 해제)
  const url = String(req.body.webhook_url || "").trim();
  let host = "해제";
  if (url) { try { host = new URL(url).host; } catch { host = "(형식 오류)"; } }
  logAudit(req.user, "settings.alert_webhook", host); // 외부로 나가는 채널 — URL 전체는 비밀이라 host만
  res.redirect("/settings?s=alerts&flash=saved");
});

router.post("/alert-webhook/test", requireChief, asyncHandler(async (req, res) => {
  await alerts.notify({ type: "test", title: "[테스트] OMG Studios 알림", text: "알림 채널이 정상 연결되었습니다." });
  res.redirect("/settings?s=alerts&flash=tested");
}));

// ── 알림 통합 저장(2026-07-28 화면당 저장 하나) — 웹훅+청구 알림 이메일 한 폼. 옛 /alert-webhook·/alert-email(값 저장)은
// 계약 유지(존치), 테스트 발송(/alert-webhook/test·/alert-email/test)은 값 편집이 아닌 액션이라 그대로 유지.
// 이메일 형식이 잘못됐으면 웹훅까지 통째로 저장하지 않는다(한 버튼 = 원자적 저장).
router.post("/alerts", requireChief, (req, res) => {
  const raw = String(req.body.alert_email || "");
  const bad = mailer.invalidRecipients(raw);
  if (bad.length) {
    const msg = `이메일 형식이 올바르지 않습니다: ${bad.slice(0, 3).join(", ")}`;
    return res.redirect("/settings?s=alerts&notice=" + encodeURIComponent(msg) + "&notice_warn=1");
  }

  alerts.setWebhookUrl(req.body.webhook_url); // 암호화 저장(또는 비우면 해제) — /alert-webhook 본문과 동일
  const url = String(req.body.webhook_url || "").trim();
  let host = "해제";
  if (url) { try { host = new URL(url).host; } catch { host = "(형식 오류)"; } }
  logAudit(req.user, "settings.alert_webhook", host);

  mailer.setRecipients(raw); // /alert-email 본문과 동일
  const to = mailer.getRecipients();
  logAudit(req.user, "settings.alert_email", to.length ? to.map(mailer.maskEmail).join(", ") : "해제");
  res.redirect("/settings?s=alerts&flash=saved");
});

// ── 청구 알림 이메일(2026-07-14, 레거시 단독 라우트 — 화면은 /alerts 통합 폼을 씀, 존치) — 수신 주소 저장/테스트. 치프 전용(외부로 나가는 알림 채널). ──
router.post("/alert-email", requireChief, (req, res) => {
  const raw = String(req.body.alert_email || "");
  const bad = mailer.invalidRecipients(raw);
  if (bad.length) {
    const msg = `이메일 형식이 올바르지 않습니다: ${bad.slice(0, 3).join(", ")}`;
    return res.redirect("/settings?s=alerts&notice=" + encodeURIComponent(msg) + "&notice_warn=1");
  }
  mailer.setRecipients(raw);
  const to = mailer.getRecipients();
  // 청구 PII가 상시 나가는 채널이라 변경 이력을 남긴다(주소는 마스킹 — 감사 로그에 평문 금지).
  logAudit(req.user, "settings.alert_email", to.length ? to.map(mailer.maskEmail).join(", ") : "해제");
  res.redirect("/settings?s=alerts&flash=saved");
});

router.post("/alert-email/test", requireChief, asyncHandler(async (req, res) => {
  const r = await mailer.send({
    subject: "[테스트] OMG Studios 청구 알림",
    html: `<p>청구 알림 메일이 정상 연결되었습니다.</p><p style="font-size:12px;color:#65635D">OMG Studios ERP에서 자동 발송된 알림입니다.</p>`,
  });
  const msg = r.ok
    ? `테스트 메일을 보냈습니다(${r.sent}명) — 수신함을 확인하세요.`
    : `테스트 메일 발송 실패: ${r.skipped === "not_linked" ? "구글 미연동" : r.skipped === "no_recipients" ? "수신 주소 없음" : "메일 권한을 확인하세요(스튜디오 계정 재로그인)"}`;
  res.redirect("/settings?s=alerts&notice=" + encodeURIComponent(msg) + (r.ok ? "" : "&notice_warn=1"));
}));

function ensureContactForHouseUser(userId) {
  ensurePartyForUser(findUserById(userId)); // user_id 연결 연락처 생성/보장 + 담당자 연락처 연결(중복 방지)
  const mgr = db().prepare("SELECT id FROM project_managers WHERE user_id = ? AND active = 1").get(userId);
  if (mgr) ensurePartyForManager(mgr.id); // 성·이름 자동 분리 보강
}

/** 역할이 바뀌면 그 역할의 기본 권한으로 돌아간다. */
const resetPerms = (id) => db().prepare("UPDATE users SET permissions = NULL WHERE id = ?").run(id);

// ── 사람별 권한 저장 — 화면에 실려 온 사람만. 역할 기본값과 같으면 NULL(기본값을 따른다). ──
router.post("/permissions", requireChief, (req, res) => {
  const list = (v) => [].concat(v == null ? [] : v).map(String);
  const save = db().prepare("UPDATE users SET permissions = ? WHERE id = ?");
  for (const id of new Set(list(req.body.user_id).map(Number))) {
    const target = findUserById(id);
    if (!target || !target.active || target.role === "chief") continue; // 치프는 언제나 전부 켜짐
    const before = permsOf(target);
    const after = normalizePerms(list(req.body[`perm_${id}`]));
    const changed = PERMISSIONS.filter((p) => before.includes(p.key) !== after.includes(p.key));
    if (!changed.length) continue;
    save.run(after.join() === defaultPerms(target.role).join() ? null : after.join(), id);
    logAudit(req.user, "user.perm", `${target.email} ${changed.map((p) => `${p.label} ${after.includes(p.key) ? "켬" : "끔"}`).join(" · ")}`);
  }
  res.redirect("/settings?s=perms&flash=saved");
});

// ── 하우스 엔지니어(로그인 화이트리스트) 관리 — 작업 담당자 자동 동기화 ──
router.post("/users", requireChief, (req, res) => {
  const email = String(req.body.email || "").trim().toLowerCase();
  const name = String(req.body.user_name != null ? req.body.user_name : req.body.name || "").trim(); // 폼 필드=user_name(자동완성 회피)
  const role = normalizeRole(req.body.role);
  if (email && /^\S+@\S+\.\S+$/.test(email)) {
    const exists = db().prepare("SELECT id, role, active FROM users WHERE email = ?").get(email);
    if (exists) {
      // /role과 동일 불변식: 본인 역할은 강등 불가(현재 역할 유지) + 마지막 활성 치프 강등 거부(락아웃 방지)
      let nextRole = role;
      if (exists.id === req.user.id) nextRole = req.user.role;
      if (exists.role === "chief" && nextRole !== "chief") {
        const others = db().prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'chief' AND active = 1 AND id != ?").get(exists.id).n;
        if (others === 0) return res.redirect("/settings?s=users&flash=last_chief");
      }
      // 이름은 비어있지 않을 때만 갱신(로그인으로 받은 Google 이름 보존)
      if (name) db().prepare("UPDATE users SET role = ?, name = ?, active = 1 WHERE id = ?").run(nextRole, name, exists.id);
      else db().prepare("UPDATE users SET role = ?, active = 1 WHERE id = ?").run(nextRole, exists.id);
      if (nextRole !== exists.role || !exists.active) resetPerms(exists.id);
      syncUserToManager(findUserById(exists.id));
      ensureContactForHouseUser(exists.id); // 하우스 엔지니어 → 연동 연락처+성·이름 보장
    } else {
      const info = db().prepare("INSERT INTO users (email, role, name, active) VALUES (?, ?, ?, 1)").run(email, role, name);
      syncUserToManager(findUserById(info.lastInsertRowid));
      ensureContactForHouseUser(info.lastInsertRowid); // 하우스 엔지니어 → 연동 연락처+성·이름 보장
    }
  }
  res.redirect("/settings?s=users&flash=saved"); // 저장 후 그 설정 화면으로 복귀(2026-07-28 재설계 규약)
});

router.post("/users/:id/role", requireChief, (req, res) => {
  const id = Number(req.params.id);
  const role = normalizeRole(req.body.role);
  const target = db().prepare("SELECT * FROM users WHERE id = ?").get(id);
  if (!target || target.id === req.user.id) return res.redirect("/settings?s=users&flash=saved"); // 본인 역할은 변경 불가
  // 최소 1명의 치프 유지: 치프를 비치프로 강등 시, 본인 제외 활성 치프가 0이면 거부
  if (target.role === "chief" && role !== "chief") {
    const others = db().prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'chief' AND active = 1 AND id != ?").get(id).n;
    if (others === 0) return res.redirect("/settings?s=users&flash=last_chief");
  }
  db().prepare("UPDATE users SET role = ? WHERE id = ?").run(role, id);
  if (target.role !== role) resetPerms(id);
  if (target.role !== role) logAudit(req.user, "user.role", `${target.email} ${target.role} → ${role}`);
  syncUserToManager(findUserById(id)); // 역할 변경(owner↔치프/스태프) 시 작업 담당자 활성/이름 즉시 동기화
  ensureContactForHouseUser(id); // owner↔하우스 전환 시 연락처 연결 유지(담당자 없어도 owner 연락처 보존)
  res.redirect("/settings?s=users&flash=saved");
});

router.post("/users/:id/delete", requireChief, (req, res) => {
  const id = Number(req.params.id);
  const target = db().prepare("SELECT * FROM users WHERE id = ?").get(id);
  // 본인·부트스트랩 치프는 삭제 금지(자기 잠금/락아웃 방지)
  if (target && !isBootstrapChief(target) && target.id !== req.user.id) {
    db().prepare("DELETE FROM project_managers WHERE user_id = ?").run(id); // 하우스 엔지니어 링크 제거(projects.manager_id → SET NULL)
    db().prepare("DELETE FROM users WHERE id = ?").run(id);
    logAudit(req.user, "user.delete", `${target.email} (${target.role})`);
  }
  res.redirect("/settings?s=users&flash=deleted");
});

// 하우스 엔지니어 정보 수정(이름·전화) — 이름은 users + 작업 담당자 동기화, 전화는 작업 담당자 행에 저장.
router.post("/users/:id/edit", requireChief, (req, res) => {
  const id = Number(req.params.id);
  const name = String(req.body.user_name != null ? req.body.user_name : req.body.name || "").trim(); // 폼 필드=user_name(자동완성 회피)
  if (name) db().prepare("UPDATE users SET name = ? WHERE id = ?").run(name, id);
  syncUserToManager(findUserById(id)); // 이름·이메일·활성 → 작업 담당자(이름은 renameStaff로 세션·작업·연락처까지)
  const mgr = db().prepare("SELECT id FROM project_managers WHERE user_id = ?").get(id);
  if (mgr) {
    db().prepare("UPDATE project_managers SET phone = ? WHERE id = ?").run(formatPhone(req.body.phone), mgr.id);
    syncManagerToParty(mgr.id); // 전화 → 연동 연락처 동기화(하우스는 이메일 제외)
    ensurePartyForManager(mgr.id); // 미연결이면 연락처 생성·연결(+성·이름 백필)
  }
  res.redirect("/settings?s=users&flash=saved");
});

// ── 룸(스튜디오 공간) 관리(추가·수정·순서·삭제) ──
router.post("/rooms", requireSettings, (req, res) => {
  try {
    createRoom(req.body);
  } catch (e) {
    if (e.message !== "ROOM_NAME_REQUIRED") throw e;
  }
  res.redirect("/settings?s=rooms&flash=saved");
});

// 통합 저장(2026-07-27 인라인 편집) — 섹션 전 행을 한 번에. 행별 검증·건너뜀은 데이터 계층(bulkUpdateRooms) 규약.
router.post("/rooms/bulk", requireSettings, (req, res) => {
  bulkUpdateRooms(req.body);
  res.redirect("/settings?s=rooms&flash=saved");
});

// 이름·상위·플래그 수정(2026-07-26) — 이전엔 추가·삭제만 있어 오타를 고치려면 지웠다 만들어야 했고
// 그러면 그 장소로 잡힌 세션이 전부 '장소 미지정'이 됐다. id를 보존하는 수정 경로.
router.post("/rooms/:id", requireSettings, (req, res) => {
  try {
    updateRoom(Number(req.params.id), req.body);
  } catch (e) {
    if (e.message !== "ROOM_NAME_REQUIRED") throw e; // 이름 누락은 조용히 저장 안 함
  }
  res.redirect("/settings?s=rooms&flash=saved");
});

// 표시 순서 이동(같은 상위 안에서 위/아래 한 칸).
router.post("/rooms/:id/move", requireSettings, (req, res) => {
  moveRoom(Number(req.params.id), req.body.dir === "up" ? "up" : "down");
  res.redirect(`/settings?s=rooms#room-${req.params.id}`);
});

router.post("/rooms/:id/delete", requireSettings, (req, res) => {
  deleteRoom(Number(req.params.id)); // 참조 세션 room_id → NULL 후 행 삭제(data.deleteRoom)
  res.redirect("/settings?s=rooms&flash=deleted");
});

// ── 작업 종류 카탈로그 관리(삭제-only) ──
router.post("/task-types", requireSettings, (req, res) => {
  try {
    createTaskType(req.body);
  } catch (e) {
    if (e.message !== "TASK_TYPE_LABEL_REQUIRED") throw e;
  }
  res.redirect("/settings?s=tasks&flash=saved");
});

// 통합 저장(2026-07-27 인라인 편집) — 섹션 전 행을 한 번에. 행별 검증·건너뜀은 데이터 계층(bulkUpdateTaskTypes) 규약.
router.post("/task-types/bulk", requireSettings, (req, res) => {
  bulkUpdateTaskTypes(req.body);
  res.redirect("/settings?s=tasks&flash=saved");
});

router.post("/task-types/:id", requireSettings, (req, res) => {
  try {
    updateTaskType(Number(req.params.id), req.body);
  } catch (e) {
    if (e.message !== "TASK_TYPE_LABEL_REQUIRED") throw e;
  }
  res.redirect("/settings?s=tasks&flash=saved");
});

// 작업 종류 순서 이동(위/아래) — 곡·콘텐츠 빠른추가·드롭다운 순서에 반영.
router.post("/task-types/:id/move", requireSettings, (req, res) => {
  moveTaskType(Number(req.params.id), req.body.dir === "up" ? "up" : "down");
  res.redirect(`/settings?s=tasks#task-type-${req.params.id}`);
});

router.post("/task-types/:id/delete", requireSettings, (req, res) => {
  deleteTaskType(Number(req.params.id));
  res.redirect("/settings?s=tasks&flash=deleted");
});

// ── 구글 연락처 일괄 내보내기(치프) ── 미연동(google_resource_name NULL) 연락처를 구글 주소록에 push(1회성, 2026-07-09 사용자 요청).
// 실패해도 계속(건별 fail-safe — people.createPerson이 null 반환·[people] 로그), 성공분만 resourceName/etag 기록. 재실행 멱등(연동분은 대상 제외).
router.post("/push-contacts", requireChief, asyncHandler(async (req, res) => {
  const people = require("../people");
  if (!people.peopleClient()) {
    return res.redirect("/settings?s=google&notice=" + encodeURIComponent("구글 연락처 미연동 — 치프 계정으로 재로그인(연락처 권한 동의) 후 다시 시도하세요.") + "&notice_warn=1");
  }
  const rows = db().prepare("SELECT id FROM parties WHERE kind='person' AND google_resource_name IS NULL ORDER BY id").all();
  let ok = 0, fail = 0;
  for (const r of rows) {
    const ref = await people.createPerson(getParty(r.id));
    if (ref) { setPartyGoogleRef(r.id, ref.resourceName, ref.etag); ok++; }
    else fail++;
  }
  const msg = `구글 내보내기 완료 — 성공 ${ok}명${fail ? ` · 실패 ${fail}명(서버 로그 확인)` : ""}`;
  res.redirect(`/settings?s=google&notice=${encodeURIComponent(msg)}${fail ? "&notice_warn=1" : ""}`);
}));

// ── 수동 DB 백업(치프, 2026-07-09 관리 개선) — cron과 동일 산출물(VACUUM INTO + uploads 스냅샷 + Drive 오프사이트 fail-safe).
router.post("/backup-now", requireChief, asyncHandler(async (req, res) => {
  const { backupDatabase, backupUploads } = require("../lib/maintenance");
  const drive = require("../drive");
  let notice, warn = false;
  try {
    const b = backupDatabase();
    try { backupUploads(); } catch (_e) { /* 첨부 스냅샷 실패는 비차단 */ }
    let off = "";
    if (drive.isLinked() && b && b.file) {
      try { await drive.backupToDrive(b.file); off = " · Drive 오프사이트 완료"; } catch (_e) { off = " · Drive 업로드 실패(로그 확인)"; warn = true; }
    }
    logAudit(req.user, "system.backup", (b && b.file ? require("path").basename(b.file) : "") + off.trim());
    notice = `백업 완료 — ${b && b.file ? require("path").basename(b.file) : "생성됨"}${off}`;
  } catch (e) {
    notice = `백업 실패: ${e.message}`; warn = true;
  }
  res.redirect(`/settings?s=system&notice=${encodeURIComponent(notice)}${warn ? "&notice_warn=1" : ""}`);
}));

module.exports = router;
