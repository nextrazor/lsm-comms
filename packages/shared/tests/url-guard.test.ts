import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import {
  createPinnedDnsLookup,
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
  for (const ip of [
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
    assert.equal(isPrivateOrReservedIpv4(ip), true, ip);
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
  for (const ip of [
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
    assert.equal(isPrivateOrReservedIp(ip), true, ip);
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
  const blocked: Array<[string, Parameters<typeof validateOutboundUrl>[1]]> = [
    ["ftp://example.com/a", { requireHttps: false, allowPrivateNetwork: true }],
    ["http://8.8.8.8/hook", { requireHttps: true, allowPrivateNetwork: false }],
    [
      "https://metadata.google.internal/computeMetadata/v1/",
      { requireHttps: true, allowPrivateNetwork: true },
    ],
    ["http://169.254.169.254/latest/meta-data", { requireHttps: false, allowPrivateNetwork: true }],
    ["http://localhost:3000/api", { requireHttps: false, allowPrivateNetwork: false }],
    [
      "https://intranet/path",
      { requireHttps: false, allowPrivateNetwork: false, rejectSingleLabelHost: true },
    ],
    ["https://user:pass@example.com/hook", { requireHttps: true, allowPrivateNetwork: false }],
    ["https://token@example.com/hook", { requireHttps: true, allowPrivateNetwork: false }],
  ];
  for (const [u, opts] of blocked) assert.equal((await validateOutboundUrl(u, opts)).ok, false, u);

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
    } else if (req.url === "/redirect-ok") {
      res.writeHead(302, { location: "/ok" });
      res.end();
    } else if (req.url === "/redirect-cross-origin") {
      res.writeHead(302, {
        location: `http://other.example.invalid:${(server.address() as { port: number }).port}/echo-headers`,
      });
      res.end();
    } else if (req.url === "/echo-headers") {
      let body = "";
      req.on("data", (c) => {
        body += String(c);
      });
      req.on("end", () => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ method: req.method, headers: req.headers, body }));
      });
      return;
    } else if (req.url === "/redirect-metadata") {
      res.writeHead(302, { location: "http://169.254.169.254/latest/meta-data" });
      res.end();
    } else if (req.url === "/bin") {
      res.writeHead(200, { "content-type": "application/octet-stream" });
      res.end("binary");
    } else if (req.url === "/large") {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("A".repeat(1024));
    } else {
      res.writeHead(404);
      res.end("not found");
    }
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

    const strippedRedirect = await pinnedOutboundRequest(`${baseUrl}/redirect-cross-origin`, {
      method: "POST",
      headers: {
        Authorization: "Bearer secret",
        Cookie: "sid=1",
        "X-Lsm-Bot-Signature": "sig",
        "Content-Type": "application/json",
        "X-Keep": "ok",
      },
      body: '{"secret":1}',
      requireHttps: false,
      allowPrivateNetwork: true,
      timeoutMs: 3000,
      maxRedirects: 2,
      maxBytes: 4096,
      allowedContentTypes: ["application/json"],
      lookupImpl: async () => [{ address: "127.0.0.1", family: 4 }],
    });
    assert.equal(strippedRedirect.ok, true, strippedRedirect.ok ? "" : strippedRedirect.error);
    if (strippedRedirect.ok) {
      const echoed = JSON.parse(strippedRedirect.bodyText) as {
        method: string;
        headers: Record<string, string>;
        body: string;
      };
      assert.equal(echoed.method, "GET");
      assert.equal(echoed.body, "");
      assert.equal(echoed.headers.authorization, undefined);
      assert.equal(echoed.headers.cookie, undefined);
      assert.equal(echoed.headers["x-lsm-bot-signature"], undefined);
      assert.equal(echoed.headers["content-type"], undefined);
      assert.equal(echoed.headers["x-keep"], "ok");
    }

    assert.equal(
      (
        await fetchPinnedUrlOnce({
          url: new URL(`${baseUrl}/bin`),
          ip: "127.0.0.1",
          family: 4,
          timeoutMs: 3000,
          maxBytes: 4096,
        })
      ).kind,
      "unsupported_type",
    );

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

test("validateOutboundUrl deduplicates concurrent DNS lookups, caches results, and re-checks network policy", async () => {
  let lookupCalls = 0;
  const host = "ews-cache-test.example.invalid";
  const lookupImpl = async () => {
    lookupCalls += 1;
    await new Promise((resolve) => setTimeout(resolve, 15));
    return [{ address: "10.20.30.40", family: 4 }];
  };

  const concurrent = await Promise.all(
    Array.from({ length: 10 }, () =>
      validateOutboundUrl(`https://${host}/EWS/Exchange.asmx`, {
        requireHttps: true,
        allowPrivateNetwork: true,
        lookupImpl,
      }),
    ),
  );
  assert.equal(lookupCalls, 1);
  for (const res of concurrent) {
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.resolvedIp, "10.20.30.40");
      assert.equal(res.resolvedFamily, 4);
    }
  }

  // Cached private IP must still be blocked when allowPrivateNetwork is false
  const blockedPublicCheck = await validateOutboundUrl(`https://${host}/EWS/Exchange.asmx`, {
    requireHttps: true,
    allowPrivateNetwork: false,
    lookupImpl,
  });
  assert.equal(lookupCalls, 1);
  assert.equal(blockedPublicCheck.ok, false);
});

test("createPinnedDnsLookup returns pinned IP for matching host and rejects mismatched host", async () => {
  const lookup = createPinnedDnsLookup("mail.example.invalid", "198.51.100.10", 4);

  const single = await new Promise<{ address: string; family: number | undefined }>(
    (resolve, reject) => {
      lookup("mail.example.invalid", {}, (err, address, family) => {
        if (err) reject(err);
        else resolve({ address: String(address), family });
      });
    },
  );
  assert.deepEqual(single, { address: "198.51.100.10", family: 4 });

  const all = await new Promise<Array<{ address: string; family: number }>>((resolve, reject) => {
    lookup("mail.example.invalid", { all: true }, (err, addresses) => {
      if (err) reject(err);
      else resolve(addresses as Array<{ address: string; family: number }>);
    });
  });
  assert.deepEqual(all, [{ address: "198.51.100.10", family: 4 }]);

  await assert.rejects(
    () =>
      new Promise<void>((resolve, reject) => {
        lookup("other.example.invalid", {}, (err) => {
          if (err) reject(err);
          else resolve();
        });
      }),
    /Unexpected DNS lookup/,
  );
});
