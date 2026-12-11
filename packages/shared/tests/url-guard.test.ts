import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import {
  fetchPinnedUrlOnce,
  isMetadataOrLinkLocalIp,
  isMetadataOrLinkLocalIpv4,
  isMetadataOrLinkLocalIpv6,
  isPrivateOrReservedIp,
  isPrivateOrReservedIpv4,
  isPrivateOrReservedIpv6,
  pinnedOutboundRequest,
  validateOutboundUrl,
  validatePublicWebUrl,
} from "../src/url-guard.js";

test("IPv4 SSRF predicates classify RFC1918, loopback, CGNAT, link-local and public IPs", () => {
  for (const blocked of [
    "0.0.0.0",
    "10.0.0.1",
    "127.0.0.1",
    "169.254.169.254",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.10",
    "100.64.0.1",
    "100.127.255.254",
    "224.0.0.1",
    "not-an-ip",
  ]) {
    assert.equal(isPrivateOrReservedIpv4(blocked), true, blocked);
  }
  for (const pub of ["8.8.8.8", "1.1.1.1", "172.15.255.255", "172.32.0.1", "100.63.255.255"]) {
    assert.equal(isPrivateOrReservedIpv4(pub), false, pub);
  }

  assert.equal(isMetadataOrLinkLocalIpv4("169.254.169.254"), true);
  assert.equal(isMetadataOrLinkLocalIpv4("0.0.0.0"), true);
  assert.equal(isMetadataOrLinkLocalIpv4("10.0.0.1"), false);
  assert.equal(isMetadataOrLinkLocalIpv4("192.168.1.1"), false);
  assert.equal(isMetadataOrLinkLocalIpv4("8.8.8.8"), false);
});

test("IPv6 & unified IP predicates classify ULA, loopback, mapped IPv4, NAT64, IMDS and public IPs", () => {
  for (const blocked of [
    "::1",
    "::",
    "::ffff:127.0.0.1",
    "::ffff:10.0.0.1",
    "64:ff9b::10.0.0.1",
    "fe80::1",
    "fc00::1",
    "fd12:3456:789a::1",
    "ff02::1",
    "2001:db8::1",
    "2002:0a00:0001::",
    "[::1]",
    "invalid",
  ]) {
    assert.equal(isPrivateOrReservedIp(blocked), true, blocked);
  }
  assert.equal(isPrivateOrReservedIpv6("2606:4700:4700::1111"), false);
  assert.equal(isPrivateOrReservedIp("[2606:4700:4700::1111]"), false);

  assert.equal(isMetadataOrLinkLocalIpv6("fe80::1"), true);
  assert.equal(isMetadataOrLinkLocalIpv6("::ffff:169.254.169.254"), true);
  assert.equal(isMetadataOrLinkLocalIpv6("fd00:ec2::254"), true);
  assert.equal(isMetadataOrLinkLocalIp("fc00::1"), false);
  assert.equal(isMetadataOrLinkLocalIp("2606:4700:4700::1111"), false);
});

test("validateOutboundUrl enforces scheme, metadata hosts, private network policy and single-label host", async () => {
  assert.equal(
    (await validateOutboundUrl("ftp://example.com/a", { requireHttps: false, allowPrivateNetwork: true })).ok,
    false,
  );
  assert.equal(
    (await validateOutboundUrl("http://8.8.8.8/hook", { requireHttps: true, allowPrivateNetwork: false })).ok,
    false,
  );
  assert.equal(
    (await validateOutboundUrl("https://metadata.google.internal/computeMetadata/v1/", {
      requireHttps: true,
      allowPrivateNetwork: true,
    })).ok,
    false,
  );
  assert.equal(
    (await validateOutboundUrl("http://169.254.169.254/latest/meta-data", {
      requireHttps: false,
      allowPrivateNetwork: true,
    })).ok,
    false,
  );
  assert.equal(
    (await validateOutboundUrl("http://localhost:3000/api", {
      requireHttps: false,
      allowPrivateNetwork: false,
    })).ok,
    false,
  );
  assert.equal(
    (await validateOutboundUrl("https://intranet/path", {
      requireHttps: false,
      allowPrivateNetwork: false,
      rejectSingleLabelHost: true,
    })).ok,
    false,
  );

  const privAllowed = await validateOutboundUrl("http://10.0.0.5:8080/hook", {
    requireHttps: false,
    allowPrivateNetwork: true,
  });
  assert.equal(privAllowed.ok, true);
  if (privAllowed.ok) {
    assert.equal(privAllowed.resolvedIp, "10.0.0.5");
    assert.equal(privAllowed.resolvedFamily, 4);
  }

  const pubIpAllowed = await validatePublicWebUrl("https://1.1.1.1/dns-query");
  assert.equal(pubIpAllowed.ok, true);
  if (pubIpAllowed.ok) {
    assert.equal(pubIpAllowed.ip, "1.1.1.1");
    assert.equal(pubIpAllowed.family, 4);
  }
});

test("pinnedOutboundRequest and fetchPinnedUrlOnce handle redirects, content-type, and maxBytes against local server", async () => {
  const server = http.createServer((req, res) => {
    if (req.url === "/ok") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.write("<html><head><title>Hi</title></head>");
      setTimeout(() => {
        if (!res.destroyed) res.end("<body>World</body></html>");
      }, 20);
      return;
    }
    if (req.url === "/redirect-ok") {
      res.writeHead(302, { location: "/ok" });
      res.end();
      return;
    }
    if (req.url === "/redirect-metadata") {
      res.writeHead(302, { location: "http://169.254.169.254/latest/meta-data" });
      res.end();
      return;
    }
    if (req.url === "/bin") {
      res.writeHead(200, { "content-type": "application/octet-stream" });
      res.end("binary");
      return;
    }
    if (req.url === "/large") {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("A".repeat(1024));
      return;
    }
    res.writeHead(404);
    res.end("not found");
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert(address && typeof address === "object");
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const ok = await pinnedOutboundRequest(`${baseUrl}/redirect-ok`, {
      requireHttps: false,
      allowPrivateNetwork: true,
      timeoutMs: 3000,
      maxRedirects: 2,
      maxBytes: 4096,
      stopAtHeadClose: true,
    });
    assert.equal(ok.ok, true);
    if (ok.ok) {
      assert.equal(ok.status, 200);
      assert.match(ok.bodyText, /<title>Hi<\/title>/);
      assert.doesNotMatch(ok.bodyText, /World/);
    }

    const blockedRedirect = await pinnedOutboundRequest(`${baseUrl}/redirect-metadata`, {
      requireHttps: false,
      allowPrivateNetwork: true,
      timeoutMs: 3000,
      maxRedirects: 2,
      maxBytes: 4096,
    });
    assert.equal(blockedRedirect.ok, false);

    const unsupported = await fetchPinnedUrlOnce({
      url: new URL(`${baseUrl}/bin`),
      ip: "127.0.0.1",
      family: 4,
      timeoutMs: 3000,
      maxBytes: 4096,
    });
    assert.equal(unsupported.kind, "unsupported_type");

    const truncated = await fetchPinnedUrlOnce({
      url: new URL(`${baseUrl}/large`),
      ip: "127.0.0.1",
      family: 4,
      timeoutMs: 3000,
      maxBytes: 128,
    });
    assert.equal(truncated.kind, "ok");
    if (truncated.kind === "ok") {
      assert.equal(truncated.byteTruncated, true);
      assert.equal(truncated.body.length <= 128, true);
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
