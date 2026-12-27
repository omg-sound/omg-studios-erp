"use strict";

const fs = require("fs");
const express = require("express");
const { db, encrypt, decrypt } = require("../db");
const { requireInvoice, requireChief, isChief } = require("../auth");
const {
  listProjectManagers, getWorker, setTaskPayout, syncManagerToParty, ensurePartyForManager, formatPhone,
  listWorkerFiles, getWorkerFile, upsertWorkerFile, deleteWorkerFile,
  setSessionEngineerPayout, workerPayoutSummary, renameStaff,
} = require("../data");
const storage = require("../storage");
const { asyncHandler } = require("../lib/async");
const { logAudit } = require("../lib/audit"); // 파괴적·재무 액션 기록(fail-safe)
const { buildUpload, decodeName, detectMimeFromFile } = require("../lib/attachments"); // 첨부 보안 로직 공용(2026-07-09 통합)
const { layout, pageHeader, flashBanner, emptyState, errorPage, formatKRW, fileViewerPage } = require("../views");
const { billingTabs } = require("../views.billing");
const { contactPanes } = require("../views.contacts"); // 2단 골격 공용(연락처·업체·매출과 동일)
const { workerNameList, workerAddForm, workerSheet } = require("../views.workers");
const { safePath } = require("../lib/nav");
const { withTx } = require("../lib/tx");
const { todayYmd, isValidYmd } = require("../lib/date");

const router = express.Router();
// 권한 분리(2026-07-03, 사용자 결정): 열람·상세·정산(지급 처리/취소) = 치프·대표(requireInvoice, 재무 성격),
// 마스터(추가·삭제·정보수정) = 치프(requireChief). 스태프는 /workers 미노출 — 외주 지급단가(worker_rate)는
// 작업 편집(requireEditor)에서 입력하고, 실제 지급/정산은 대표·치프가 이 화면에서 실행한다.

// 첨부 서류 업로드(2026-07-06, clients.routes와 동일 패턴 — 디스크 multer + 매직바이트 검증).
const upload = buildUpload("omgwf_"); // 공용 첨부 업로더(lib/attachments — 매직바이트·한도 정책 단일화)

/** 첨부 서류 종류 목록(화이트리스트) — 주민등록증 사본·통장사본(2026-07-06 사용자 요청, 외주 정산·본인확인용). */
const FILE_KINDS = [
  { key: "id_card", label: "주민등록증 사본" },
  { key: "bankbook", label: "통장사본" },
];

/** 왼쪽 이름 목록(+ 치프는 [+ 작업자]) + 오른쪽 정산. 아무도 안 고르면 오른쪽은 비운다. */
function renderWorkers(req, sel, right = "") {
  const rows = listProjectManagers({ includeInactive: true, externalOnly: true }).map((w) => ({ worker: w, summary: workerPayoutSummary(w) }));
  const left = `${rows.length
    ? workerNameList({ rows, selectedId: sel ? sel.id : null, hrefFn: (w) => `/workers/${w.id}?return=${encodeURIComponent(req.originalUrl)}` })
    : emptyState("등록된 외주 작업자가 없습니다.")}${isChief(req.user) ? workerAddForm() : ""}`;
  const body = `
    ${flashBanner(req.query)}
    ${pageHeader({ title: "청구", action: `<a href="/workers/export.csv" class="btn-ghost btn-sm">정산 CSV</a>` })}
    ${billingTabs("workers", { user: req.user })}
    ${contactPanes({ left, right, hasSelection: !!sel, backHref: safePath(req.query.return) || "/workers", backLabel: "외주 정산", rightWide: true })}`;
  return layout({ title: sel ? sel.name : "외주 정산", user: req.user, current: "/workers", body, wide: true });
}

router.get("/", requireInvoice, (req, res) => {
  res.send(renderWorkers(req, null));
});

// 정산 CSV 내보내기(회계 — 외주 원천징수 신고). 지급 완료분 전체(지급일 열로 세무사가 지급월 필터).
// **`/:id`보다 위에 등록**(문자 라우트가 param 라우트보다 먼저 매칭되도록). requireInvoice(치프·대표).
router.get("/export.csv", requireInvoice, (req, res) => {
  const { payoutExportRows, payoutCsv } = require("../data");
  const csv = payoutCsv(payoutExportRows());
  const fname = "외주정산_전체.csv";
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(fname)}`);
  res.setHeader("Cache-Control", "no-store"); // 정산액·원천세 = 민감
  res.send(csv);
});

router.post("/", requireChief, (req, res) => {
  const name = String(req.body.worker_name != null ? req.body.worker_name : req.body.name || "").trim(); // 폼 필드=worker_name(자동완성 회피)
  if (name) {
    const info = db()
      .prepare("INSERT INTO project_managers (name, email, phone, active) VALUES (?, ?, ?, 1)")
      .run(name, String(req.body.email || "").trim() || null, formatPhone(req.body.phone));
    ensurePartyForManager(info.lastInsertRowid); // 새 외주 작업자 → 연동 연락처+성·이름 자동 생성
  }
  res.redirect("/workers?flash=created");
});

router.post("/:id/delete", requireChief, (req, res) => {
  const wDel = getWorker(Number(req.params.id));
  // 지급 완료 이력이 있으면 거부 — session_engineers가 작업자 CASCADE라 이미 이체한 기록이 통째로 사라지고,
  // 정산 CSV(payoutExportRows)가 작업자 행을 순회하는 구조라 작업 지급 이력도 신고 자료에서 함께 빠진다(2026-07-23 평가).
  if (wDel) {
    const paidSession = db().prepare("SELECT 1 FROM session_engineers WHERE manager_id = ? AND worker_paid = 1 LIMIT 1").get(wDel.id);
    const paidTask = db()
      .prepare("SELECT 1 FROM track_tasks WHERE worker_paid = 1 AND (engineer_id = @id OR (engineer_id IS NULL AND engineer_name = @name)) LIMIT 1")
      .get({ id: wDel.id, name: wDel.name || "" });
    if (paidSession || paidTask) {
      return res.status(409).send(
        errorPage({
          code: 409,
          title: "지급 이력이 있는 작업자는 삭제할 수 없습니다",
          message: "이미 지급 처리된 정산 기록이 있습니다(원천세 신고 근거). 정산 화면에서 해당 지급을 취소한 뒤 다시 시도하세요.",
          user: req.user,
        })
      );
    }
  }
  // 첨부 실파일(주민등록증·통장사본)도 함께 회수 — 행만 CASCADE 삭제하면 Drive/로컬에 PII 스캔본이 고아로 남음(2026-07-09 PII 수명주기 점검).
  // DB 삭제 전에 목록을 확보하고, 실제로 삭제됐을 때만(changes>0 — 하우스는 이 라우트로 안 지워짐) best-effort 제거(비동기 fail-safe·흐름 비차단).
  const orphanFiles = listWorkerFiles(Number(req.params.id));
  const r = db().prepare("DELETE FROM project_managers WHERE id = ? AND user_id IS NULL").run(Number(req.params.id));
  if (r.changes > 0) for (const f of orphanFiles) Promise.resolve(storage.remove(f.storage_backend, f.file_id)).catch((e) => console.warn("[worker.delete] 첨부 삭제 실패(고아 파일 잔존):", f.storage_backend, f.file_id, e && e.message));
  if (wDel && r.changes > 0) logAudit(req.user, "worker.delete", `#${wDel.id} ${wDel.name || ""}`);
  res.redirect("/workers?flash=deleted");
});

// 외주 작업자 정보 수정(이름·전화·이메일·정산 정보) — 치프만(마스터 관리). user_id IS NULL로 외주만.
// 주민등록번호·계좌번호는 암호화 저장(db.encrypt) — DB 유출 시에도 평문 노출 방지(2026-07-06 사용자 요청).
router.post("/:id/edit", requireChief, (req, res) => {
  const id = Number(req.params.id);
  const name = String(req.body.worker_name != null ? req.body.worker_name : req.body.name || "").trim(); // 폼 필드=worker_name(자동완성 회피)
  const prev = getWorker(id);
  if (name) {
    db()
      .prepare(
        "UPDATE project_managers SET email=?, phone=?, id_number=?, bank_name=?, account_number=?, account_holder=? WHERE id=? AND user_id IS NULL"
      )
      .run(
        String(req.body.email || "").trim() || null,
        formatPhone(req.body.phone),
        encrypt(String(req.body.id_number || "").trim() || null),
        String(req.body.bank_name || "").trim() || null,
        encrypt(String(req.body.account_number || "").trim() || null),
        String(req.body.account_holder || "").trim() || null,
        id
      );
    if (prev && prev.name !== name) renameStaff(id, name); // 연락처·세션·작업의 이름까지 함께
    syncManagerToParty(id); // 전화·이메일 → 연동 연락처 동기화
    ensurePartyForManager(id); // 미연결이면 연락처 생성·연결(+성·이름 백필)
  }
  res.redirect(`/workers/${id}?flash=saved`);
});

// ── 작업자 한 명의 정산 ──
router.get("/:id", requireInvoice, asyncHandler(async (req, res) => {
  const w = getWorker(Number(req.params.id));
  if (!w) return res.status(404).send(errorPage({ code: 404, title: "외주 작업자를 찾을 수 없습니다", message: "삭제되었거나 주소가 잘못되었습니다.", user: req.user }));
  const chief = isChief(req.user);
  // 계좌번호는 이체하는 사람(치프·대표)이 보고, 주민번호와 서류는 치프만.
  const worker = { ...w, accountNumber: decrypt(w.account_number) || "", idNumber: chief ? decrypt(w.id_number) || "" : "" };
  const files = chief ? await Promise.all(FILE_KINDS.map(async ({ key, label }) => {
    const file = getWorkerFile(w.id, key);
    let ok = true; // 확인 실패는 있음으로 본다(멀쩡한 파일을 숨기지 않게)
    if (file) try { ok = await storage.exists(file.storage_backend, file.file_id); } catch { /* ok 유지 */ }
    return { key, label, file, ok };
  })) : null;
  res.setHeader("Cache-Control", "no-store"); // 계좌·주민번호
  res.send(renderWorkers(req, w, workerSheet({ worker, summary: workerPayoutSummary(w), files, fileErr: String(req.query.ferr || "") })));
}));

// ── 지급 취소 — 취소만 한다(두 번 눌러도 다시 지급되지 않게). 지급은 payout-all 하나다. ──
router.post("/:id/payout/:taskId", requireInvoice, (req, res) => cancelPayout(req, res, "t"));
router.post("/:id/session-payout/:sessionId", requireInvoice, (req, res) => cancelPayout(req, res, "s"));
function cancelPayout(req, res, kind) {
  const w = getWorker(Number(req.params.id));
  if (!w) return res.status(404).send("외주 작업자를 찾을 수 없습니다.");
  const x = workerPayoutSummary(w).paidItems.find((i) => i.key === `${kind}${Number(req.params.taskId || req.params.sessionId)}`);
  if (x) {
    if (x.kind === "task") setTaskPayout(x.id, false);
    else setSessionEngineerPayout(x.id, w.id, false);
    logAudit(req.user, "worker.payout", `${w.name} ${x.kind === "task" ? "작업" : "세션"}#${x.id} 지급 취소 (지급일 ${x.paidDate || "없음"})`);
  }
  res.redirect(`/workers/${w.id}?flash=saved`);
}

// ── 지급 처리 — 고른 것(items)만, 안 골랐으면 화면에 보였던 미지급 전부(all). ──
// 지금 미지급이고 이 작업자의 것만 바꾼다. 화면을 연 뒤 새로 생긴 항목은 보지 못했으니 지급하지 않는다.
router.post("/:id/payout-all", requireInvoice, (req, res) => {
  const w = getWorker(Number(req.params.id));
  if (!w) return res.status(404).send("외주 작업자를 찾을 수 없습니다.");
  const paidOn = isValidYmd(String(req.body.paid_on || "")) ? String(req.body.paid_on) : todayYmd(); // 실제 이체일
  const picked = [].concat(req.body.items || []).map(String);
  const keys = new Set(picked.length ? picked : String(req.body.all || "").split(","));
  const pay = workerPayoutSummary(w).items.filter((x) => keys.has(x.key));
  withTx(() => {
    for (const x of pay) {
      if (x.kind === "task") setTaskPayout(x.id, true, paidOn);
      else setSessionEngineerPayout(x.id, w.id, true, paidOn);
    }
  });
  if (pay.length) logAudit(req.user, "worker.payout", `${w.name} 지급 ${pay.length}건 ${formatKRW(pay.reduce((n, x) => n + x.rate, 0))} (지급일 ${paidOn}) ${pay.map((x) => x.key).join(",")}`);
  res.redirect(`/workers/${w.id}${pay.length ? "?flash=saved" : ""}`);
});

// ── 첨부 서류 업로드(주민등록증 사본·통장사본) — 치프만(민감정보) ──
router.post("/:id/files/:kind", requireChief, upload.single("file"), asyncHandler(async (req, res) => {
  const id = Number(req.params.id);
  const kind = req.params.kind;
  const w = getWorker(id);
  if (!w) {
    if (req.file) fs.promises.unlink(req.file.path).catch(() => {});
    return res.status(404).send(errorPage({ code: 404, title: "외주 작업자를 찾을 수 없습니다", message: "", user: req.user }));
  }
  if (!FILE_KINDS.find((k) => k.key === kind)) {
    if (req.file) fs.promises.unlink(req.file.path).catch(() => {});
    return res.redirect(`/workers/${id}?ferr=${encodeURIComponent("알 수 없는 서류 종류입니다.")}`);
  }
  if (!req.file) return res.redirect(`/workers/${id}?ferr=${encodeURIComponent("파일을 선택하세요.")}`);

  const detectedMime = detectMimeFromFile(req.file.path);
  if (!detectedMime) {
    fs.promises.unlink(req.file.path).catch(() => {});
    return res.redirect(`/workers/${id}?ferr=${encodeURIComponent("PNG, JPG, PDF 파일만 업로드할 수 있습니다.")}`);
  }

  const originalName = decodeName(req.file.originalname);
  try {
    const kindLabel = FILE_KINDS.find((k) => k.key === kind).label;
    const { backend, fileId } = await storage.put({ filePath: req.file.path, name: originalName, mimeType: detectedMime, folder: kindLabel });
    const old = upsertWorkerFile(id, kind, { storage_backend: backend, file_id: fileId, file_name: originalName, mime_type: detectedMime, file_size: req.file.size });
    if (old) await storage.remove(old.storage_backend, old.file_id);
    res.redirect(`/workers/${id}?flash=saved`);
  } catch (e) {
    console.error("[worker file upload]", e);
    const msg = e && e.code === "DRIVE_UPLOAD_FAILED"
      ? "구글 Drive 업로드에 실패했습니다 — 로컬에 저장하지 않았습니다. 잠시 후 다시 시도하세요."
      : "업로드에 실패했습니다.";
    res.redirect(`/workers/${id}?ferr=${encodeURIComponent(msg)}`);
  } finally {
    if (req.file) fs.promises.unlink(req.file.path).catch(() => {});
  }
}));

// ── 첨부 서류 인증 다운로드(치프 인증 후 프록시 — 공개 URL 없음) ──
// ── 첨부 서류 뷰어(팝업 전용, 2026-07-08) — 이미지·PDF가 팝업 창을 꽉 채우게(PDF는 iframe+#view=FitH로 폭 맞춤, 2026-07-20).
router.get("/:id/files/:kind/view", requireChief, (req, res) => {
  const id = Number(req.params.id);
  const kind = req.params.kind;
  const meta = FILE_KINDS.find((k) => k.key === kind);
  if (!meta) return res.status(404).send("파일을 찾을 수 없습니다.");
  const wf = getWorkerFile(id, kind);
  if (!wf) return res.status(404).send(errorPage({ code: 404, title: "파일이 없습니다", message: "아직 업로드된 파일이 없습니다.", user: req.user }));
  res.setHeader("Cache-Control", "private, no-store");
  res.send(fileViewerPage({ title: meta.label, rawUrl: `/workers/${id}/files/${kind}/raw`, pdf: (wf.mime_type || "").includes("pdf") }));
});

router.get("/:id/files/:kind/raw", requireChief, asyncHandler(async (req, res) => {
  const id = Number(req.params.id);
  const kind = req.params.kind;
  if (!FILE_KINDS.find((k) => k.key === kind)) return res.status(404).send("파일을 찾을 수 없습니다.");
  const wf = getWorkerFile(id, kind);
  if (!wf) return res.status(404).send(errorPage({ code: 404, title: "파일이 없습니다", message: "아직 업로드된 파일이 없습니다.", user: req.user }));
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("Content-Type", wf.mime_type || "application/octet-stream");
  res.setHeader("Content-Disposition", `inline; filename*=UTF-8''${encodeURIComponent(wf.file_name)}`);
  if (wf.file_size > 0) res.setHeader("Content-Length", wf.file_size);
  try {
    await storage.stream(wf.storage_backend, wf.file_id, res);
  } catch (e) {
    console.error("[worker file stream]", e);
    if (!res.headersSent) res.status(502).send("파일을 가져오지 못했습니다.");
    else res.destroy();
  }
}));

// ── 첨부 서류 삭제 ──
router.post("/:id/files/:kind/delete", requireChief, asyncHandler(async (req, res) => {
  const id = Number(req.params.id);
  const kind = req.params.kind;
  if (!FILE_KINDS.find((k) => k.key === kind)) return res.redirect(`/workers/${id}`);
  const old = deleteWorkerFile(id, kind);
  if (old) await storage.remove(old.storage_backend, old.file_id);
  res.redirect(`/workers/${id}?flash=deleted`);
}));

module.exports = router;
