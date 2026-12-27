"use strict";

// CLAUDE.md는 매 작업마다 통째로 읽힌다. 두 번 덜어냈는데(2026-07) 두 번 다 다시 불어 245KB까지 갔다 → 기계로 막는다.
// 넘치면 한도를 올리지 말고 영역 규칙은 .claude/rules/, 경위는 커밋·docs/redesign/으로 옮긴다.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const RULES = path.join(ROOT, ".claude", "rules");
const read = (p) => fs.readFileSync(p, "utf8");

test("CLAUDE.md는 200줄·24KB 이하, 영역 규칙은 파일당 16KB 이하", () => {
  const main = read(path.join(ROOT, "CLAUDE.md"));
  assert.ok(main.split("\n").length <= 200, "CLAUDE.md 200줄 초과");
  assert.ok(Buffer.byteLength(main) <= 24 * 1024, "CLAUDE.md 24KB 초과");
  for (const f of fs.readdirSync(RULES)) assert.ok(fs.statSync(path.join(RULES, f)).size <= 16 * 1024, `${f} 16KB 초과`);
});

test("영역 규칙의 paths는 실제 파일을 가리키고, 문서 지도에 모두 있다", () => {
  const main = read(path.join(ROOT, "CLAUDE.md"));
  const expand = (p) => { const m = /\{([^}]+)\}/.exec(p); return m ? m[1].split(",").map((x) => p.replace(m[0], x)) : [p]; };
  for (const f of fs.readdirSync(RULES)) {
    assert.ok(main.includes(`.claude/rules/${f}`), `${f}가 CLAUDE.md 문서 지도에 없음`);
    const front = read(path.join(RULES, f)).split("---")[1];
    const paths = [...front.matchAll(/- "([^"]+)"/g)].flatMap((m) => expand(m[1]));
    assert.ok(paths.length, `${f} paths 없음`);
    for (const p of paths) {
      const dir = path.join(ROOT, path.dirname(p));
      const re = new RegExp("^" + path.basename(p).replace(/\./g, "\\.").replace(/\*+/g, ".*") + "$");
      assert.ok(fs.existsSync(dir) && fs.readdirSync(dir).some((n) => re.test(n)), `${f}: ${p}에 맞는 파일이 없음`);
    }
  }
});
