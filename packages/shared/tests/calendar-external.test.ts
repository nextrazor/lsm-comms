import assert from "node:assert/strict";
import test from "node:test";
import {
  CALENDAR_WEEK_HOUR_HEIGHT,
  computeWeekBlockGeometry,
  formatExternalRsvpStatus,
  groupExternalAttendees,
  layoutWeekDayBlocks,
} from "../src/calendar-utils.js";

test("formatExternalRsvpStatus maps EWS response types to Russian labels and semantic tones", () => {
  assert.deepEqual(formatExternalRsvpStatus("Accept"), { label: "Принято", tone: "success" });
  assert.deepEqual(formatExternalRsvpStatus("accepted"), { label: "Принято", tone: "success" });
  assert.deepEqual(formatExternalRsvpStatus("Tentative"), {
    label: "Под вопросом",
    tone: "warning",
  });
  assert.deepEqual(formatExternalRsvpStatus("Decline"), { label: "Отклонено", tone: "danger" });
  assert.deepEqual(formatExternalRsvpStatus("Organizer"), {
    label: "Организатор",
    tone: "neutral",
  });
  assert.deepEqual(formatExternalRsvpStatus("NoResponseReceived"), {
    label: "Без ответа",
    tone: "neutral",
  });
  assert.deepEqual(formatExternalRsvpStatus(null), { label: "Без ответа", tone: "neutral" });
  assert.deepEqual(formatExternalRsvpStatus("CustomState"), {
    label: "CustomState",
    tone: "neutral",
  });
});

test("groupExternalAttendees splits required, optional, resources and deduplicates emails", () => {
  const grouped = groupExternalAttendees([
    { name: "Анна", email: "anna@corp.local", responseType: "Accept", type: "required" },
    { name: "Legacy Без Типа", email: "legacy@corp.local", responseType: "Unknown" },
    { name: "Борис", email: "boris@corp.local", responseType: "Tentative", type: "optional" },
    { name: "Дубль Анны", email: "ANNA@corp.local", type: "optional" },
    { name: "Переговорная 1", email: "room1@corp.local", type: "resource" },
    { name: "Только имя", email: "", type: "required" },
  ]);

  assert.equal(grouped.required.length, 3);
  assert.equal(grouped.optional.length, 2);
  assert.equal(grouped.resources.length, 1);
  assert.equal(grouped.total, 6);
  assert.deepEqual(grouped.allEmails, [
    "anna@corp.local",
    "legacy@corp.local",
    "boris@corp.local",
    "room1@corp.local",
  ]);
});

test("computeWeekBlockGeometry adapts density and line counts across short and long meetings without clipping", () => {
  const g20 = computeWeekBlockGeometry(600, 20);
  assert.equal(g20.top, (600 / 60) * CALENDAR_WEEK_HOUR_HEIGHT);
  assert.equal(g20.height, 22);
  assert.equal(g20.density, "inline");
  assert.equal(g20.titleMaxLines, 1);

  const g30 = computeWeekBlockGeometry(690, 30);
  assert.equal(g30.height, 34);
  assert.equal(g30.density, "compact");
  assert.equal(g30.titleMaxLines, 1);
  // 2px border + 4px padding + 12px time + 14px title = 32px <= 34px
  assert.ok(g30.height >= 32);

  const g45 = computeWeekBlockGeometry(600, 45);
  assert.equal(g45.height, 52);
  assert.equal(g45.density, "standard");
  assert.equal(g45.titleMaxLines, 2);

  const g60 = computeWeekBlockGeometry(600, 60);
  assert.equal(g60.height, 70);
  assert.equal(g60.density, "standard");
  assert.equal(g60.titleMaxLines, 3);

  const g90 = computeWeekBlockGeometry(600, 90);
  assert.equal(g90.height, 106);
  assert.equal(g90.density, "standard");
  assert.equal(g90.titleMaxLines, 5);

  const g120 = computeWeekBlockGeometry(600, 120);
  assert.equal(g120.height, 142);
  assert.equal(g120.density, "standard");
  assert.equal(g120.titleMaxLines, 6);

  // Near-midnight event gets clamped and falls back to inline density.
  const gLate = computeWeekBlockGeometry(1430, 60);
  assert.equal(gLate.height, 16);
  assert.equal(gLate.density, "inline");
  assert.equal(gLate.titleMaxLines, 1);
});

test("layoutWeekDayBlocks places chained and multi-column overlapping events without horizontal collisions", () => {
  assert.deepEqual(layoutWeekDayBlocks([]), []);

  // Chain: A (10:00-11:00), B (10:30-11:30), C (11:00-12:00) -> 2 columns, C reuses col 0.
  const chain = layoutWeekDayBlocks([
    { id: "a", startMin: 600, dur: 60 },
    { id: "b", startMin: 630, dur: 60 },
    { id: "c", startMin: 660, dur: 60 },
  ]);
  const byId = new Map(chain.map((item) => [item.block.id, item]));
  assert.equal(byId.get("a")?.totalCols, 2);
  assert.equal(byId.get("a")?.col, 0);
  assert.equal(byId.get("b")?.col, 1);
  assert.equal(byId.get("c")?.col, 0);

  // Expand rightward into free columns: A (10-12), B (10-10:30), C (10-10:30), D (11-12).
  const expanded = layoutWeekDayBlocks([
    { id: "a", startMin: 600, dur: 120 },
    { id: "b", startMin: 600, dur: 30 },
    { id: "c", startMin: 600, dur: 30 },
    { id: "d", startMin: 660, dur: 60 },
  ]);
  const expById = new Map(expanded.map((item) => [item.block.id, item]));
  assert.equal(expById.get("a")?.totalCols, 3);
  assert.equal(expById.get("d")?.col, 1);
  assert.equal(expById.get("d")?.colSpan, 2);

  // Verify zero horizontal overlap between any time-overlapping pair.
  for (let i = 0; i < expanded.length; i++) {
    for (let j = i + 1; j < expanded.length; j++) {
      const p = expanded[i]!;
      const q = expanded[j]!;
      const timeOverlaps =
        p.block.startMin < q.block.startMin + q.block.dur &&
        q.block.startMin < p.block.startMin + p.block.dur;
      if (!timeOverlaps) continue;
      const colOverlaps = p.col < q.col + q.colSpan && q.col < p.col + p.colSpan;
      assert.equal(colOverlaps, false, `${p.block.id} and ${q.block.id} must not collide`);
    }
  }
});
