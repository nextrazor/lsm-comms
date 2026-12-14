const TLS_ERROR_CODES = new Set([
  "SELF_SIGNED_CERT_IN_CHAIN",
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
  "CERT_HAS_EXPIRED",
  "CERT_UNTRUSTED",
  "ERR_TLS_CERT_ALTNAME_INVALID",
]);

export function formatEwsTransportError(err: unknown, hostname: string): Error {
  const { code = "", message = String(err) } = (err as { code?: string; message?: string }) ?? {};
  if (code === "ENOTFOUND" || code === "EAI_AGAIN")
    return new Error(
      `Сервер «${hostname}» не найден в DNS (${code}). Проверьте адрес сервера и подключение к корпоративному VPN.`,
    );
  if (code === "ECONNREFUSED")
    return new Error(
      `Сервер «${hostname}» отклонил подключение. Проверьте адрес, порт и корпоративный VPN.`,
    );
  if (
    code === "ETIMEDOUT" ||
    code === "ECONNRESET" ||
    code === "EHOSTUNREACH" ||
    code === "ENETUNREACH" ||
    code === "EPIPE"
  )
    return new Error(
      `Нет ответа от сервера «${hostname}» (${code}). Возможно, требуется корпоративный VPN или доступ к EWS закрыт фаерволом.`,
    );
  if (TLS_ERROR_CODES.has(code) || /certificate|self[- ]signed|unable to verify/i.test(message)) {
    return new Error(
      `Ошибка проверки SSL-сертификата (${code || message}). Включите опцию «Доверять самоподписанному корпоративному SSL-сертификату».`,
    );
  }
  return err instanceof Error ? err : new Error(message);
}

export function assertEwsSoapResponseBody(body: string, hostname: string): void {
  if (/(?:Envelope|ResponseMessage)\b/i.test(body)) return;
  const isHtml = /<!doctype\s+html|<html[\s>]/i.test(body);
  throw new Error(
    isHtml
      ? `Сервер «${hostname}» вернул HTML-страницу вместо ответа Exchange EWS. Проверьте адрес сервера или политику веб-входа / SSO.`
      : `Сервер «${hostname}» вернул некорректный ответ (не EWS SOAP XML). Проверьте адрес сервера Exchange.`,
  );
}

export function formatEwsHttpFault(
  statusCode: number,
  faultCode: string | null,
  faultText: string | null,
): Error {
  const codePart = faultCode ? `, ${faultCode}` : "";
  const detail = faultText ? `: ${faultText}` : "";
  return new Error(`Ошибка Exchange EWS (HTTP ${statusCode}${codePart})${detail}`);
}
