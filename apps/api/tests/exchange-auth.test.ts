import assert from "node:assert/strict";
import test from "node:test";
import { connectExchangeSchema } from "@lsm/shared";
import { HttpError, parseBody } from "../src/lib/http.js";
import { formatEwsTransportError } from "../src/services/ews.js";

test("parseBody returns Russian fieldErrors in details and defaults optional username to email", () => {
  assert.throws(
    () =>
      parseBody(
        connectExchangeSchema,
        { ewsUrl: "badhost", email: "invalid-email" },
        "Проверьте корректность полей Exchange",
      ),
    (err: unknown) => {
      if (!(err instanceof HttpError) || err.statusCode !== 400) return false;
      const fe = (err.details as { fieldErrors?: Record<string, string[]> })?.fieldErrors ?? {};
      return (
        Boolean(fe.ewsUrl?.[0]?.includes("доменное имя")) &&
        Boolean(fe.email?.[0]?.includes("корректный корпоративный email"))
      );
    },
  );

  const ok = parseBody(connectExchangeSchema, {
    ewsUrl: "mail.corp.local",
    email: "user@corp.local",
  });
  assert.equal(ok.username, "user@corp.local");
  assert.equal(ok.allowSelfSignedTls, true);
});

test("formatEwsTransportError returns clear Russian diagnostics for DNS, network, and TLS errors", () => {
  const dnsErr = formatEwsTransportError(
    Object.assign(new Error("getaddrinfo EAI_AGAIN"), { code: "EAI_AGAIN" }),
    "mail.corp.local",
  );
  assert.match(dnsErr.message, /не найден в DNS.*EAI_AGAIN/);

  const netErr = formatEwsTransportError(
    Object.assign(new Error("connect EHOSTUNREACH"), { code: "EHOSTUNREACH" }),
    "mail.corp.local",
  );
  assert.match(netErr.message, /Нет ответа от сервера.*EHOSTUNREACH/);

  const tlsErr = formatEwsTransportError(
    Object.assign(new Error("Hostname mismatch"), { code: "ERR_TLS_CERT_ALTNAME_INVALID" }),
    "mail.corp.local",
  );
  assert.match(tlsErr.message, /Ошибка проверки SSL-сертификата.*ERR_TLS_CERT_ALTNAME_INVALID/);
  assert.match(tlsErr.message, /Доверять самоподписанному/);
});
