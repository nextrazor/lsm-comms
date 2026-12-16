import assert from "node:assert/strict";
import test from "node:test";
import { formatExternalRsvpStatus, groupExternalAttendees } from "../src/calendar-utils.js";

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
