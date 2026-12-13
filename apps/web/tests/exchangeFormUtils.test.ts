import assert from "node:assert/strict";
import test from "node:test";
import { validateExchangeForm } from "../src/components/exchangeFormUtils.js";

test("validateExchangeForm reports exact field errors and allows password omission when editing", () => {
  const missingServer = validateExchangeForm({
    ewsUrl: "",
    email: "user@company.ru",
    password: "secret",
    hasExistingAccount: false,
  });
  assert.deepEqual(missingServer, {
    ok: false,
    field: "ewsUrl",
    message: "Укажите адрес сервера Exchange (например, mail.company.ru)",
  });

  const badEmail = validateExchangeForm({
    ewsUrl: "mail.company.ru",
    email: "not-an-email",
    password: "secret",
    hasExistingAccount: false,
  });
  assert.equal(badEmail.ok, false);
  if (!badEmail.ok) {
    assert.equal(badEmail.field, "email");
    assert.match(badEmail.message, /корректный корпоративный email/);
  }

  const missingPasswordNew = validateExchangeForm({
    ewsUrl: "mail.company.ru",
    email: "user@company.ru",
    password: "",
    hasExistingAccount: false,
  });
  assert.deepEqual(missingPasswordNew, {
    ok: false,
    field: "password",
    message: "Введите пароль от учётной записи Exchange",
  });

  const existingNoPassword = validateExchangeForm({
    ewsUrl: "mail.company.ru",
    email: "user@company.ru",
    password: "",
    hasExistingAccount: true,
  });
  assert.deepEqual(existingNoPassword, { ok: true });
});
