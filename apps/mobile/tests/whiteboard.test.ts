import assert from "node:assert/strict";
import { type ModuleHooks, registerHooks } from "node:module";
import test, { after, before } from "node:test";
import {
  buildWhiteboardEmbedUrl,
  parseWhiteboardEmbedMessage,
  serializeWhiteboardEmbedMessage,
} from "../src/components/whiteboard/mobileWhiteboardBridge.ts";

let hooks: ModuleHooks | null = null;
let deepLinks!: typeof import("../src/deep-links.ts");

function parseMockExpoUrl(rawUrl: string): {
  hostname: string | null;
  path: string | null;
  queryParams: Record<string, string | string[]>;
} {
  const u = new URL(rawUrl);
  const queryParams: Record<string, string | string[]> = {};
  for (const [k, v] of u.searchParams.entries()) {
    queryParams[k] = v;
  }
  const cleanPath = u.pathname.replace(/^\/+/, "");
  return {
    hostname: u.hostname || null,
    path: cleanPath || null,
    queryParams,
  };
}

before(async () => {
  const parserSrc = parseMockExpoUrl.toString();
  hooks = registerHooks({
    resolve(specifier, _context, nextResolve) {
      if (specifier === "expo-linking") return { url: "mock:wb-linking", shortCircuit: true };
      return nextResolve(specifier, _context);
    },
    load(url, context, nextLoad) {
      if (url === "mock:wb-linking") {
        return {
          format: "commonjs",
          shortCircuit: true,
          source: `${parserSrc}\nmodule.exports = { parse: parseMockExpoUrl };`,
        };
      }
      return nextLoad(url, context);
    },
  });
  deepLinks = await import("../src/deep-links.ts");
});

after(() => {
  hooks?.deregister();
});

test("mobile/whiteboard-bridge: builds embed URL and parses/validates postMessage bridge payloads", () => {
  assert.equal(
    buildWhiteboardEmbedUrl("https://comms.company.ru///"),
    "https://comms.company.ru/whiteboard-embed",
  );

  const authJson = serializeWhiteboardEmbedMessage({
    type: "AUTH",
    payload: { token: "jwt-123", boardId: "b-1", theme: "dark", readonly: false },
  });
  assert.equal(JSON.parse(authJson).payload.boardId, "b-1");

  assert.deepEqual(parseWhiteboardEmbedMessage('{"type":"READY"}'), { type: "READY" });
  assert.deepEqual(parseWhiteboardEmbedMessage('{"type":"CLOSE_REQUESTED"}'), {
    type: "CLOSE_REQUESTED",
  });
  assert.deepEqual(
    parseWhiteboardEmbedMessage(
      '{"type":"BOARD_CHANGED","payload":{"boardId":"b-2","title":"Доска"}}',
    ),
    { type: "BOARD_CHANGED", payload: { boardId: "b-2", title: "Доска" } },
  );
  assert.deepEqual(
    parseWhiteboardEmbedMessage(
      '{"type":"EXPORT_FILE","payload":{"filename":"board.png","mimeType":"image/png","base64Data":"AAAA"}}',
    ),
    {
      type: "EXPORT_FILE",
      payload: { filename: "board.png", mimeType: "image/png", base64Data: "AAAA" },
    },
  );
  assert.deepEqual(
    parseWhiteboardEmbedMessage('{"type":"TOAST","payload":{"tone":"success","message":"Готово"}}'),
    { type: "TOAST", payload: { tone: "success", message: "Готово" } },
  );

  assert.equal(parseWhiteboardEmbedMessage("not-json"), null);
  assert.equal(parseWhiteboardEmbedMessage('{"type":"UNKNOWN"}'), null);
  assert.equal(parseWhiteboardEmbedMessage('{"type":"EXPORT_FILE","payload":{}}'), null);
  assert.equal(
    parseWhiteboardEmbedMessage('{"type":"TOAST","payload":{"tone":"warn","message":"x"}}'),
    null,
  );
});

test("mobile/deep-links: extracts whiteboard slug and whiteboards section", () => {
  assert.equal(
    deepLinks.extractWhiteboardSlugFromUrl("https://comms.local/b/sprint-board"),
    "sprint-board",
  );
  assert.equal(deepLinks.extractWhiteboardSlugFromUrl("lsmcomms://b/team-retro"), "team-retro");
  assert.equal(deepLinks.extractWhiteboardSlugFromUrl("https://comms.local/m/meeting-1"), null);

  assert.deepEqual(deepLinks.extractWorkspaceDeepLink("https://comms.local/b/sprint-board"), {
    kind: "whiteboard",
    slug: "sprint-board",
  });
  assert.deepEqual(deepLinks.extractWorkspaceDeepLink("lsmcomms://openSection/whiteboards"), {
    kind: "section",
    section: "whiteboards",
  });
});
