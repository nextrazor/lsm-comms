import assert from "node:assert/strict";
import test from "node:test";
import { scoreMeetingMatch } from "../src/routes/connector-meetings.js";

test("scoreMeetingMatch matches exact, Russian stopword-stripped, and typo-tolerant queries", () => {
  const title = "LSM - Еженедельная встреча по направлению";

  const exact = scoreMeetingMatch(title, null, "LSM");
  assert.ok(exact >= 20, `expected strong match for LSM, got ${exact}`);

  const withTypo = scoreMeetingMatch(
    title,
    null,
    "последние результаты встречи по нарпавлению LSM",
  );
  assert.ok(withTypo >= 26, `expected typo-tolerant match for нарпавлению LSM, got ${withTypo}`);

  const unrelated = scoreMeetingMatch(title, null, "бюджетирование маркетинга 2027");
  assert.equal(unrelated, 0);

  const betterMatch = scoreMeetingMatch(title, null, "направлению LSM");
  const weakerMatch = scoreMeetingMatch("Встреча руководителей блоков", null, "направлению LSM");
  assert.ok(betterMatch > weakerMatch);
});
