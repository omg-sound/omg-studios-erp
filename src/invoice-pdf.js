"use strict";

/**
 * 발행 인보이스 → 한국식 거래명세서 A4 PDF.
 * 파이프라인: PDFKit 직접 그리기(**벡터 텍스트**) — 2026-07-28 전환.
 * 옛 파이프라인(SVG → resvg PNG → pdf-lib 이미지 삽입)은 ①글자가 150dpi 비트맵이라 번지고
 * ②번들 폰트에 가나·한자 글리프가 없어 일본어가 통째로 사라졌다. 둘 다 이 전환으로 해소.
 * - 좌표계: PDFKit은 SVG와 같다(원점 좌상단·y 아래로 증가) → 옛 1240×1754 좌표를 그대로 쓰고
 *   페이지에 scale(A4폭/1240)만 걸어 A4로 축소한다. **레이아웃 수치는 옛 코드와 동일**.
 * - 폰트: public/fonts의 Noto Sans CJK KR static(한글·가나·CJK 한자 전체·₩ 커버 — pan-CJK 전체 빌드,
 *   docs/fonts-README.md 참조). PDFKit이 쓰인 글자만 서브셋해 임베드.
 * - 모든 사용자 데이터는 그대로 그린다(SVG 이스케이프 불필요 — 문자열 결합이 아니라 API 호출).
 */

const path = require("path");
const PDFDocument = require("pdfkit");
const { docNumberWithType } = require("./config"); // 문서 유형별 번호(견적서=OMG-EST-…·내역서=OMG-L-…·거래명세서=OMG-…)

const FONT_DIR = path.join(__dirname, "../public/fonts");
const FONT_REGULAR = path.join(FONT_DIR, "NotoSansKR-Regular.ttf");
const FONT_BOLD = path.join(FONT_DIR, "NotoSansKR-Bold.ttf");
const FALLBACK_REGULAR = path.join(FONT_DIR, "NotoSans-Regular.ttf");
const FALLBACK_BOLD = path.join(FONT_DIR, "NotoSans-Bold.ttf");

const CANVAS_W = 1240; // 옛 SVG 캔버스(좌표 기준) — 수치를 바꾸지 않으려고 유지
const CANVAS_H = 1754;
const A4 = [595.28, 841.89];
const SCALE = A4[0] / CANVAS_W; // 1240 좌표 → A4 pt

/** 정수 → "1,234,000"(로케일 비의존). */
function commas(n) {
  return String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}
function won(n) {
  return "₩" + commas(n);
}

// 기본 폰트에 없는 라틴 글자(ş·Ł·ź 등 — 해외 공연장·도시명)는 대체 폰트로 그리고,
// 거기에도 없으면 부호를 뗀다(안 그러면 네모로 나간다).
const NO_DECOMPOSE = { "Ł": "L", "ł": "l", "Đ": "D", "đ": "d", "ı": "i" };

/** 과도하게 긴 값은 말줄임해 컬럼 밖 오버플로를 막는다. */
function truncate(s, n) {
  const str = String(s == null ? "" : s);
  return str.length > n ? str.slice(0, n - 1) + "…" : str;
}

/**
 * 공급자 주소를 최대 두 줄로. 40자가 넘으면 **쉼표 뒤**에서 나눈다(한 줄 최대 54자 — 공급자 칸 폭)
 * ("…15길 27-3, 지하1층 B101호 …" → 도로명 / 상세 주소). 쉼표가 없으면 54자 안의 마지막 공백에서.
 * 두 줄로도 넘치면 둘째 줄만 말줄임(공급자 칸 아래 청구처 박스와 겹치지 않게).
 */
const ADDRESS_LINE_MAX = 54;
const ADDRESS_WRAP_AT = 40; // 이보다 길면 두 줄(도로명 / 상세) — 한 줄 한계(54자) 근처에서 호수·동이 잘리던 주소(2026-10-13)
function addressLines(addr) {
  const a = String(addr || "").replace(/\s+/g, " ").trim();
  if (!a) return [];
  if (a.length <= ADDRESS_WRAP_AT) return [a];
  const comma = a.indexOf(", ");
  let cut = comma > 0 && comma <= ADDRESS_LINE_MAX ? comma : a.lastIndexOf(" ", ADDRESS_LINE_MAX);
  if (cut <= 0) cut = ADDRESS_LINE_MAX;
  const first = a.slice(0, cut).replace(/,\s*$/, "").trim();
  const rest = a.slice(cut).replace(/^,?\s*/, "").trim();
  return [first, truncate(rest, ADDRESS_LINE_MAX)].filter(Boolean);
}

/**
 * 문서 색(2026-07-30 — 앱 톤 통일). 옛 값은 크림·클레이 시절의 **따뜻한** 회색·베이지였는데, 앱이 흰 바탕·
 * 중립 회색·파랑으로 정리되며 고객에게 나가는 이 문서만 옛 정체성으로 남아 있었다. 역할별로 이름을 붙여
 * 한곳에 모았다(다음 톤 조정은 이 객체만 고치면 된다).
 * ⚠️**대비를 낮추지 않았다** — 라벨·푸터는 오히려 올렸다(라벨 3.44→4.55, 푸터 2.68→4.54 on white).
 */
const C = {
  ink: "#111111", // 본문·강조 (구 #1f1d1b warm near-black)
  body: "#6b6b6b", // 보조 텍스트 — 이미 중립이라 값 유지
  label: "#6b6b6b", // 항목 라벨(청구처·번호·발행됨·이어서) (구 #8a8678)
  faint: "#767676", // 푸터 안내문 (구 #9c9688 — 참고용 문구라 읽혀야 한다)
  line: "#c9cacc", // 구분선·납부금액 선 (구 #cfcabb)
  boxLine: "#d8d9db", // 청구처 박스 테두리 (구 #e2e0d8)
  rowLine: "#eceef0", // 품목 표 행 선 (구 #ece9df)
  headFill: "#f4f5f6", // 헤더 배경 (구 #f4f3ee)
  discount: "#0f7034", // 할인 행 — 앱 success와 통일 (구 #16a34a)
};

/** 그리기 헬퍼 묶음 — 옛 text()/line()/rect()와 같은 인자, 반환 대신 doc에 그린다. */
function painter(doc) {
  const font = (weight) => (weight >= 600 ? FONT_BOLD : FONT_REGULAR);
  const has = (path_, c) => {
    doc.font(path_);
    return doc._font.font.hasGlyphForCodePoint(c.codePointAt(0));
  };
  // 문자열을 폰트별 토막으로 — 대부분은 기본 폰트 한 토막.
  const runs = (str, weight) => {
    const main = font(weight);
    const alt = weight >= 600 ? FALLBACK_BOLD : FALLBACK_REGULAR;
    const out = [];
    for (const c of str) {
      let f = main;
      let ch = c;
      if (!has(main, c)) {
        if (has(alt, c)) f = alt;
        else ch = NO_DECOMPOSE[c] || c.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
      }
      const last = out[out.length - 1];
      if (last && last.f === f) last.s += ch;
      else out.push({ f, s: ch });
    }
    return out;
  };
  const measure = (str, size, weight) =>
    runs(str, weight).reduce((sum, r) => sum + doc.font(r.f).fontSize(size).widthOfString(r.s), 0);
  return {
    width(s, size, weight) {
      return measure(String(s), size, weight);
    },
    text(x, y, s, { size = 22, weight = 400, anchor = "start", color = C.ink, maxWidth = 0 } = {}) {
      let str = String(s == null ? "" : s);
      // 폭 제한: 넘치면 뒤를 잘라 말줄임(글자 수가 아니라 실제 폭 — 영문 이름은 좁아 더 많이 들어간다).
      if (maxWidth && measure(str, size, weight) > maxWidth) {
        const chars = Array.from(str);
        while (chars.length && measure(`${chars.join("")}…`, size, weight) > maxWidth) chars.pop();
        str = `${chars.join("")}…`;
      }
      let px = anchor === "end" ? x - measure(str, size, weight) : x;
      for (const r of runs(str, weight)) {
        doc.font(r.f).fontSize(size).fillColor(color);
        // SVG y=베이스라인, PDFKit y=텍스트 상단 → 그 폰트의 ascender만큼 올린다.
        const ascent = (doc._font.ascender / 1000) * size;
        const w = doc.widthOfString(r.s);
        doc.text(r.s, px, y - ascent, { lineBreak: false });
        px += w;
      }
    },
    line(x1, y1, x2, y2, color = C.line, w = 1) {
      doc.moveTo(x1, y1).lineTo(x2, y2).lineWidth(w).strokeColor(color).stroke();
    },
    rect(x, y, w, h, { fill = "none", stroke = C.line, sw = 1, radius = 0 } = {}) {
      if (radius) doc.roundedRect(x, y, w, h, radius);
      else doc.rect(x, y, w, h);
      doc.lineWidth(sw);
      if (fill !== "none" && stroke !== "none") doc.fillColor(fill).strokeColor(stroke).fillAndStroke();
      else if (fill !== "none") doc.fillColor(fill).fill();
      else doc.strokeColor(stroke).stroke();
    },
    image(dataUri, x, y, w, h) {
      const m = /^data:image\/(png|jpe?g);base64,(.+)$/i.exec(String(dataUri || ""));
      if (!m) return;
      try {
        doc.image(Buffer.from(m[2], "base64"), x, y, { fit: [w, h], align: "right", valign: "top" });
      } catch (_e) {
        /* 로고가 깨져도 문서는 나가야 한다 */
      }
    },
  };
}

/**
 * 내역서(거래명세서) 페이지들을 doc에 직접 그린다(1240×1754 좌표계, scale로 A4에 맞춤).
 * 항목이 한 페이지를 넘으면 여러 페이지로 나눈다(2026-07-10 스케일 점검 — 이전 'MAX_ROWS=22 + 외 N건' 클램프는
 * 실제 페이지 용량(~11행)을 넘어서 12항목부터 합계·납부금액이 페이지 밖으로 잘리고 푸터와 겹치던 잠복 결함).
 * 1페이지 = 타이틀·공급자·로고·청구처 박스 + 표. 이후 페이지 = 축약 헤더 + 표 이어서. 합계·납부금액 = 마지막 페이지(공간 없으면 전용 페이지).
 */
function drawPages(doc, { studio, client, invoice, items, logo, docType }) {
  const W = CANVAS_W;
  const H = CANVAS_H;
  const M = 80;
  const right = W - M;
  const title = docType || "거래명세서";
  const isQuote = title === "견적서";
  const payLabel = isQuote ? "견적 금액" : "납부하실금액";
  const footerText = isQuote
    ? "본 견적서는 참고용이며, 실제 청구 시 금액이 변동될 수 있습니다."
    : `본 ${title}는 참고용이며, 세금계산서는 별도(국세청 홈택스)로 발행됩니다.`;

  // discount_amount > 0이면: 소계(=라인 합산 공급가) → 할인 → 과세표준 → VAT → 합계.
  // discount_amount = 0이면: 기존 소계/VAT/합계 3줄 레이아웃 유지.
  const discountAmt = Math.max(0, invoice.discount_amount || 0);
  const tax = invoice.tax_amount || 0;
  const grand = invoice.amount || 0;
  // 소계(공급가): discount 있으면 라인 합산, 없으면 역산(amount-tax)과 동일. 라인이 없는 수동 인보이스는 역산 기준.
  const lineTotal = items.reduce((s, it) => s + (it.amount || 0), 0);
  const supply = discountAmt > 0 && lineTotal > 0
    ? lineTotal // 할인 있음: 라인 합산(과세표준 = lineTotal - discountAmt)
    : Math.max(0, (invoice.amount || 0) - tax); // 할인 없음: 역산(기존 동작 유지)

  const ROW_H = 60;
  const HEAD_H = 50;
  const footerY = H - 64;
  const rowsEnd = footerY - 40; // 행이 침범하면 안 되는 하한(푸터 위 여유)
  const number = docNumberWithType(invoice.invoice_number, docType) || "—";

  // 표 머리(품목|금액) — 페이지마다 반복.
  const tableHead = (p, y) => {
    p.rect(M, y, W - 2 * M, HEAD_H, { fill: C.headFill, stroke: "none" });
    p.text(M + 18, y + 33, "품목", { size: 18, weight: 700 });
    p.text(right - 18, y + 33, "금액", { size: 18, weight: 700, anchor: "end" });
  };

  // 페이지 헤더: 1페이지=풀 헤더(타이틀·공급자·로고·청구처 박스), 이후=축약(타이틀 소 + 번호).
  function pageHeader(first) {
    if (!first) {
      return {
        draw(p) {
          p.text(M, 100, title, { size: 30, weight: 700 });
          p.text(right, 100, `${number} · 이어서`, { size: 17, color: C.label, anchor: "end" });
        },
        tableY: 150,
      };
    }
    return {
      draw(p) {
        p.text(M, 132, title, { size: 52, weight: 700 });
        p.text(M, 210, studio.studio_biz_name || "공급자", { size: 27, weight: 700 });
        let hy = 250;
        const supplierLines = [
          ...addressLines(studio.studio_address), // 길면 두 줄(2026-10-13 사용자 요청 — 한 줄이면 호수·동이 잘렸다)
          studio.studio_tel,
          studio.studio_biz_no ? `사업자등록번호 : ${studio.studio_biz_no}` : "",
          studio.studio_owner_name ? `대표 : ${studio.studio_owner_name}` : "",
        ].filter(Boolean);
        for (const ln of supplierLines) {
          p.text(M, hy, truncate(ln, 54), { size: 18, color: C.body });
          hy += 30;
        }
        if (logo) {
          // 로고를 타이틀(거래명세서)과 같은 높이로 — 우측 상단, 타이틀 상단선에 맞춰 정렬(YMin 앵커).
          p.image(logo, right - 280, 78, 280, 130);
        }
        // 청구처 / 번호·발행일 박스
        const boxY = 440;
        const boxH = 130;
        p.rect(M, boxY, W - 2 * M, boxH, { stroke: C.boxLine, sw: 1.5, radius: 10 });
        p.text(M + 26, boxY + 42, "청구처", { size: 17, color: C.label });
        p.text(M + 26, boxY + 88, truncate(client.name || "—", 28), { size: 26, weight: 700 });
        const metaLabelX = right - 320;
        p.text(metaLabelX, boxY + 42, `${title} 번호`, { size: 17, color: C.label });
        p.text(right - 26, boxY + 42, number, { size: 19, weight: 600, anchor: "end" });
        p.text(metaLabelX, boxY + 90, "발행됨", { size: 17, color: C.label });
        p.text(right - 26, boxY + 90, invoice.issued_date || "—", { size: 19, weight: 500, anchor: "end" });
      },
      tableY: 440 + 130 + 60,
    };
  }

  // 합계 블록에 필요한 높이(마지막 페이지에서 확보): 여백 + 합계행들 + 납부하실금액.
  const sumRowsCount = discountAmt > 0 && lineTotal > 0 ? (tax > 0 ? 5 : 4) : (tax > 0 ? 3 : 2);
  const totalsNeed = 56 + sumRowsCount * 44 + 24 + 60;

  // ① 행을 페이지별로 채운다(페이지 용량 = rowsEnd까지). 각 페이지 그리기는 클로저로 모아 마지막에 실행한다.
  const pages = [];
  let idx = 0;
  do {
    const { draw: headDraw, tableY } = pageHeader(pages.length === 0);
    const rowsStart = tableY + HEAD_H;
    let ry = rowsStart;
    const rows = [];
    while (idx < items.length && ry + ROW_H <= rowsEnd) {
      const it = items[idx];
      const label = it.description || [it.track_title, it.task_type].filter(Boolean).join(" - ") || "작업";
      rows.push({ label, amount: it.amount, ry });
      ry += ROW_H;
      idx++;
    }
    pages.push({
      draw(p) {
        headDraw(p);
        tableHead(p, tableY);
        for (const r of rows) {
          // 금액 칸(오른쪽 170) 앞까지.
          p.text(M + 18, r.ry + 38, r.label, { size: 19, weight: 600, maxWidth: right - M - 36 - 170 });
          p.text(right - 18, r.ry + 38, won(r.amount), { size: 19, weight: 600, anchor: "end" });
          const lineY = r.ry + ROW_H;
          p.line(M, lineY, right, lineY, C.rowLine);
        }
      },
      ry,
    });
  } while (idx < items.length);

  // ② 합계·납부는 마지막 페이지에 — 남은 공간이 부족하면 전용 페이지 추가.
  let last = pages[pages.length - 1];
  if (last.ry + totalsNeed > rowsEnd) {
    const { draw: headDraw, tableY } = pageHeader(false);
    last = { draw: headDraw, ry: tableY };
    pages.push(last);
  }
  {
    const sumLabelX = right - 360;
    let sy = last.ry + 56;
    const sumRows = [];
    const sumRow = (label, value, bold, color) => {
      sumRows.push({ label, value, bold, color, sy });
      sy += 44;
    };
    if (discountAmt > 0 && lineTotal > 0) {
      // 라인아이템이 있는 청구(from-tasks)에서만 할인 레이아웃 — 수동 인보이스(lineTotal=0, 할인은 표시용)는 소계/VAT/합계로 폴백해 과세표준·VAT·합계 불일치 방지.
      const taxable = supply - discountAmt;
      sumRow("소계(공급가)", won(supply));
      sumRow("할인", "- " + won(discountAmt), false, C.discount);
      sumRow("과세표준", won(taxable));
      if (tax > 0) sumRow("VAT (10%)", won(tax)); // 현금(VAT 0)이면 줄 생략
      sumRow("합계", won(grand));
    } else {
      sumRow("소계", won(supply));
      if (tax > 0) sumRow("VAT (10%)", won(tax)); // 현금(VAT 0)이면 줄 생략
      sumRow("합계", won(grand));
    }
    sy += 24;
    const payLineY = sy - 34;
    const paySy = sy;
    const prevDraw = last.draw;
    last.draw = (p) => {
      if (prevDraw) prevDraw(p);
      for (const r of sumRows) {
        const c = r.color || (r.bold ? C.ink : C.body);
        p.text(sumLabelX, r.sy, r.label, { size: 18, color: c, weight: r.bold ? 700 : 400 });
        p.text(right - 18, r.sy, r.value, { size: 19, weight: r.bold ? 700 : 500, anchor: "end", color: c });
      }
      // 납부하실금액(강조)
      p.line(sumLabelX, payLineY, right, payLineY, C.line, 1.5);
      // 금액이 커서(1억 이상) 라벨과 닿으면 라벨을 왼쪽으로 민다.
      const payX = Math.min(sumLabelX, right - 18 - p.width(won(grand), 31, 700) - 24 - p.width(payLabel, 27, 700));
      p.text(payX, paySy + 14, payLabel, { size: 27, weight: 700 });
      p.text(right - 18, paySy + 14, won(grand), { size: 31, weight: 700, anchor: "end" });
    };
  }

  // ③ 각 페이지를 실제로 그린다: 페이지 추가 → scale → 본문 → 푸터·페이지 번호.
  pages.forEach((p, i) => {
    doc.addPage({ size: A4, margin: 0 });
    doc.save();
    doc.scale(SCALE);
    const painterObj = painter(doc);
    p.draw(painterObj);
    painterObj.text(M, H - 64, footerText, { size: 15, color: C.faint });
    if (pages.length > 1) painterObj.text(right, H - 64, `${i + 1} / ${pages.length}`, { size: 15, color: C.faint, anchor: "end" });
    doc.restore();
  });
}

/** 거래명세서 PDF 버퍼 생성(메모리, 디스크 임시파일 없음 — PII 최소화). */
function renderInvoicePdf(data) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: A4, margin: 0, autoFirstPage: false, info: { Title: data && data.docType ? String(data.docType) : "거래명세서" } });
    const chunks = [];
    doc.on("data", (c) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    try {
      doc.registerFont(FONT_REGULAR, FONT_REGULAR);
      doc.registerFont(FONT_BOLD, FONT_BOLD);
      doc.registerFont(FALLBACK_REGULAR, FALLBACK_REGULAR);
      doc.registerFont(FALLBACK_BOLD, FALLBACK_BOLD);
      drawPages(doc, data);
      doc.end();
    } catch (e) {
      reject(e);
    }
  });
}

module.exports = {
  addressLines, renderInvoicePdf };
