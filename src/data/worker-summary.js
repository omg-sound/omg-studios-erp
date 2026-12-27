"use strict";

/**
 * 외주 작업자 정산 — 작업·세션 배정·서류를 합쳐 목록·상세·오늘 화면이 같은 값을 쓴다. 소비만 하는 잎 모듈(순환 없음).
 * ⚠️ 계좌는 등록 여부만 담는다. 번호는 상세 라우트만 복호화한다.
 */
const { listTasksForWorker } = require("./parties");
const { listSessionPayoutsForWorker } = require("./sessions");
const { taskTypeLabel } = require("./task-types");
const { listWorkerFiles } = require("./worker-files");
const { kstYmd } = require("../lib/date"); // created_at은 UTC — 정렬 기준을 KST 달력 날짜로(2026-07-20)

/**
 * @param {object} worker project_managers 행(외주)
 * @returns {{unpaidAmt:number, unpaidCount:number, hasAccount:boolean, hasFiles:boolean, items:object[], paidItems:object[]}}
 *   items=미지급(최근 일부터), paidItems=지급한 것(최근 지급일부터). key = 't작업번호' | 's세션번호'(지급 폼이 보내는 값).
 *   0원(단가 미입력)도 지급 대상이라 거르지 않는다.
 */
function workerPayoutSummary(worker) {
  if (!worker) return { unpaidAmt: 0, unpaidCount: 0, hasAccount: false, hasFiles: false, items: [], paidItems: [] };
  const all = [
    ...listTasksForWorker(worker).map((t) => ({
      key: `t${t.id}`, kind: "task", id: t.id, projectId: t.project_id, project: t.project_title || "",
      sub: [t.track_artist, t.track_title].filter((v) => v && v !== t.project_title).join(" · "),
      label: taskTypeLabel(t.task_type), date: kstYmd(t.created_at), canceled: false,
      rate: t.worker_rate || 0, paid: !!t.worker_paid, paidDate: t.worker_paid_date || "",
    })),
    ...listSessionPayoutsForWorker(worker).map((s) => ({
      key: `s${s.session_id}`, kind: "session", id: s.session_id, projectId: s.project_id, project: s.project_title || "",
      sub: s.project_artist && s.project_artist !== s.project_title ? s.project_artist : "",
      label: `${s.session_type || "녹음"} 세션`, date: s.session_date || "", canceled: s.status === "취소",
      rate: s.worker_rate || 0, paid: !!s.worker_paid, paidDate: s.worker_paid_date || "",
    })),
  ];
  const latest = (k) => (a, b) => String(b[k]).localeCompare(String(a[k]));
  const items = all.filter((x) => !x.paid).sort(latest("date"));
  return {
    unpaidAmt: items.reduce((n, x) => n + x.rate, 0),
    unpaidCount: items.length,
    // 이체에 필요한 최소 조건 = 은행 + 계좌번호(예금주는 없으면 이름으로 보낸다).
    hasAccount: Boolean(worker.bank_name && worker.account_number),
    hasFiles: listWorkerFiles(worker.id).length > 0,
    items,
    paidItems: all.filter((x) => x.paid).sort(latest("paidDate")),
  };
}

/**
 * 정산 CSV(회계 내보내기) — **지급 완료** 외주 지급을 한 줄씩(원천세 3.3% 분해 포함).
 * 원천징수 신고는 '지급' 기준이라 지급 완료분만 낸다(미지급은 아직 신고 대상 아님). 지급일 열로 세무사가
 * 지급월별 필터. 작업·세션 통합(정산은 둘을 구분 안 함). db 조회 → 순수 포맷터(payoutCsv)와 분리해 테스트 용이.
 */
function payoutExportRows() {
  const { listProjectManagers } = require("../data");
  const { withholding33 } = require("../lib/tax");
  const workers = listProjectManagers({ includeInactive: true, externalOnly: true });
  const rows = [];
  for (const w of workers) {
    const items = [
      ...listTasksForWorker(w).filter((t) => t.worker_paid).map((t) => ({ paidDate: t.worker_paid_date || "", project: t.project_title || "", label: taskTypeLabel(t.task_type), rate: t.worker_rate || 0 })),
      ...listSessionPayoutsForWorker(w).filter((s) => s.worker_paid).map((s) => ({ paidDate: s.worker_paid_date || "", project: s.project_title || "", label: `${s.session_type || "녹음"} 세션`, rate: s.worker_rate || 0 })),
    ];
    for (const it of items) {
      const wh = withholding33(it.rate);
      rows.push({ worker: w.name, paidDate: it.paidDate, project: it.project, label: it.label, gross: it.rate, incomeTax: wh.incomeTax, localTax: wh.localTax, net: wh.net });
    }
  }
  rows.sort((a, b) => String(a.paidDate).localeCompare(String(b.paidDate)) || String(a.worker).localeCompare(String(b.worker)));
  return rows;
}

const PAYOUT_CSV_HEADERS = ["지급일", "작업자", "프로젝트", "항목", "지급액", "소득세", "지방소득세", "실지급"];
/** payoutExportRows 결과 → CSV 문자열(순수). */
function payoutCsv(rows) {
  const { toCsv } = require("../lib/csv");
  const body = (rows || []).map((r) => [r.paidDate || "", r.worker || "", r.project || "", r.label || "", r.gross || 0, r.incomeTax || 0, r.localTax || 0, r.net || 0]);
  return toCsv(PAYOUT_CSV_HEADERS, body);
}

module.exports = { workerPayoutSummary, payoutExportRows, payoutCsv, PAYOUT_CSV_HEADERS };
