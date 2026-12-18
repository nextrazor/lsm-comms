import assert from "node:assert/strict";
import test from "node:test";
import { createLsmApi } from "../src/api-client.js";
import {
  appendContactTagUnique,
  buildQuickTagPool,
  CONTACT_MAX_TAGS,
  type ContactFilterableUser,
  countContactActivityFilters,
  countContactTags,
  DEFAULT_CONTACT_QUICK_TAGS,
  filterContacts,
  findQuickSearchContacts,
  formatQuickSearchContactSubtitle,
  isContactActivityFilter,
  matchesContactTags,
  mergeContactTagLists,
  normalizeContactTag,
  normalizeSelectedContactTags,
  toggleContactTagSelection,
} from "../src/contacts.js";

const SAMPLE_CONTACTS: ContactFilterableUser[] = [
  {
    displayName: "Алиса Десктопная",
    fullName: "Алиса Иванова",
    email: "alice@company.test",
    jobTitle: "Tech Lead",
    phone: "+7 900 111-11-11",
    role: "admin",
    tags: ["Backend", "Архитектура"],
    hasLoggedIn: true,
    hasDesktopApp: true,
    hasMobileApp: false,
  },
  {
    displayName: "Борис Мобильный",
    fullName: "Борис Петров",
    email: "boris@company.test",
    jobTitle: "Product Manager",
    role: "employee",
    tags: ["Менеджмент", "Продажи"],
    hasLoggedIn: true,
    hasDesktopApp: false,
    hasMobileApp: true,
  },
  {
    displayName: "Вера Универсальная",
    fullName: "Вера Сидорова",
    email: "vera@company.test",
    role: "employee",
    tags: ["Backend", "DevOps"],
    hasLoggedIn: true,
    hasDesktopApp: true,
    hasMobileApp: true,
  },
  {
    displayName: "Глеб Браузерный",
    fullName: "Глеб Смирнов",
    email: "gleb@company.test",
    role: "employee",
    tags: ["QA"],
    hasLoggedIn: true,
    hasDesktopApp: false,
    hasMobileApp: false,
  },
  {
    displayName: "Дарья Незаходившая",
    fullName: "Дарья Волкова",
    email: "daria@company.test",
    role: "employee",
    tags: ["HR", "Backend"],
    hasLoggedIn: false,
    hasDesktopApp: false,
    hasMobileApp: false,
  },
  {
    displayName: "Плюшкин",
    email: null,
    role: "ai_agent",
    tags: ["AI"],
    hasLoggedIn: true,
    hasDesktopApp: false,
    hasMobileApp: false,
  },
];

test("normalizeContactTag and appendContactTagUnique sanitize, dedupe and respect max limit", () => {
  assert.equal(normalizeContactTag("  ###Маркетинг  "), "Маркетинг");
  assert.equal(normalizeContactTag("   "), "");

  const once = appendContactTagUnique(["DevOps"], "#devops");
  assert.deepEqual(once, ["DevOps"]);

  const added = appendContactTagUnique(["DevOps"], "  #Бухгалтерия ");
  assert.deepEqual(added, ["DevOps", "Бухгалтерия"]);

  const full = Array.from({ length: CONTACT_MAX_TAGS }, (_, i) => `Tag${i}`);
  assert.equal(appendContactTagUnique(full, "Overflow").length, CONTACT_MAX_TAGS);
});

test("buildQuickTagPool preserves presets and appends newly added custom tags without duplicates", () => {
  const pool = buildQuickTagPool({
    availableTags: ["Юристы", "devops"],
    customPoolTags: ["Бухгалтерия", "#Аналитика"],
    draftTags: ["Маркетинг", "юристы"],
  });

  assert.deepEqual(pool.slice(0, DEFAULT_CONTACT_QUICK_TAGS.length), [
    ...DEFAULT_CONTACT_QUICK_TAGS,
  ]);
  const extras = pool.slice(DEFAULT_CONTACT_QUICK_TAGS.length);
  assert.deepEqual(extras, ["Аналитика", "Бухгалтерия", "Маркетинг", "Юристы"]);
});

test("mergeContactTagLists deduplicates case-insensitively keeping first casing", () => {
  assert.deepEqual(mergeContactTagLists(["Маркетинг", "HR"], ["#маркетинг", "Юристы"], undefined), [
    "Маркетинг",
    "HR",
    "Юристы",
  ]);
});

test("filterContacts supports activation, app platform, tag and search combinations", () => {
  assert.equal(isContactActivityFilter("activated"), true);
  assert.equal(isContactActivityFilter("desktop_app"), true);
  assert.equal(isContactActivityFilter("mobile_app"), true);
  assert.equal(isContactActivityFilter("unknown"), false);

  const all = filterContacts(SAMPLE_CONTACTS, { activity: "all" });
  assert.equal(all.length, 5);
  assert.equal(
    all.some((u) => u.role === "ai_agent"),
    false,
  );

  assert.deepEqual(
    filterContacts(SAMPLE_CONTACTS, { activity: "activated" }).map((u) => u.displayName),
    ["Алиса Десктопная", "Борис Мобильный", "Вера Универсальная", "Глеб Браузерный"],
  );

  assert.deepEqual(
    filterContacts(SAMPLE_CONTACTS, { activity: "not_activated" }).map((u) => u.displayName),
    ["Дарья Незаходившая"],
  );

  assert.deepEqual(
    filterContacts(SAMPLE_CONTACTS, { activity: "has_app" }).map((u) => u.displayName),
    ["Алиса Десктопная", "Борис Мобильный", "Вера Универсальная"],
  );

  assert.deepEqual(
    filterContacts(SAMPLE_CONTACTS, { activity: "desktop_app" }).map((u) => u.displayName),
    ["Алиса Десктопная", "Вера Универсальная"],
  );

  assert.deepEqual(
    filterContacts(SAMPLE_CONTACTS, { activity: "mobile_app" }).map((u) => u.displayName),
    ["Борис Мобильный", "Вера Универсальная"],
  );

  assert.deepEqual(
    filterContacts(SAMPLE_CONTACTS, { activity: "has_app", tag: "backend" }).map(
      (u) => u.displayName,
    ),
    ["Алиса Десктопная", "Вера Универсальная"],
  );

  assert.deepEqual(
    filterContacts(SAMPLE_CONTACTS, { activity: "activated", query: "900 111" }).map(
      (u) => u.displayName,
    ),
    ["Алиса Десктопная"],
  );
});

test("countContactActivityFilters and countContactTags compute accurate scoped counts", () => {
  const allCounts = countContactActivityFilters(SAMPLE_CONTACTS);
  assert.deepEqual(allCounts, {
    all: 5,
    activated: 4,
    not_activated: 1,
    has_app: 3,
    desktop_app: 2,
    mobile_app: 2,
  });

  const backendCounts = countContactActivityFilters(SAMPLE_CONTACTS, { tag: "Backend" });
  assert.deepEqual(backendCounts, {
    all: 3,
    activated: 2,
    not_activated: 1,
    has_app: 2,
    desktop_app: 2,
    mobile_app: 1,
  });

  const appTagCounts = countContactTags(SAMPLE_CONTACTS, ["Backend", "HR", "QA"], {
    activity: "has_app",
  });
  assert.equal(appTagCounts.get("Backend"), 2);
  assert.equal(appTagCounts.get("HR"), 0);
  assert.equal(appTagCounts.get("QA"), 0);
  assert.equal(appTagCounts.get("DevOps"), 1);
});

test("api.listUsers forwards activity filter query param and parses quickTagPool", async () => {
  const originalFetch = globalThis.fetch;
  const calledUrls: string[] = [];
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    calledUrls.push(url);
    return new Response(
      JSON.stringify({
        users: [],
        availableTags: ["Backend"],
        quickTagPool: ["DevOps", "Backend", "Маркетинг"],
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }) as typeof fetch;

  try {
    const api = createLsmApi(() => "https://comms.example.com");
    const res = await api.listUsers("tok-1", {
      q: "алиса",
      tag: "Backend",
      activity: "has_app",
    });
    assert.deepEqual(res.quickTagPool, ["DevOps", "Backend", "Маркетинг"]);
    assert.equal(calledUrls.length, 1);
    const parsed = new URL(calledUrls[0]!);
    assert.equal(parsed.pathname, "/api/v1/users");
    assert.equal(parsed.searchParams.get("q"), "алиса");
    assert.equal(parsed.searchParams.get("tag"), "Backend");
    assert.equal(parsed.searchParams.get("activity"), "has_app");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("findQuickSearchContacts returns matching directory colleagues without existing shown DMs", () => {
  const users = [
    {
      id: "me",
      displayName: "Иван Свой",
      email: "me@company.test",
      role: "employee",
      tags: ["Backend"],
    },
    {
      id: "u-existing",
      displayName: "Иван Петров",
      email: "petrov@company.test",
      jobTitle: "Tech Lead",
      role: "employee",
      tags: ["Backend"],
    },
    {
      id: "u-new",
      displayName: "Иван Сидоров",
      fullName: "Сидоров Иван Олегович",
      email: "sidorov@company.test",
      jobTitle: "Инженер",
      role: "employee",
      tags: ["DevOps"],
    },
    {
      id: "u-name-exact",
      displayName: "Иван",
      email: "ivan@company.test",
      role: "employee",
      tags: [],
    },
    {
      id: "u-guest",
      displayName: "Иван Гость",
      email: "guest@external.test",
      role: "guest",
      tags: [],
    },
    {
      id: "u-ai",
      displayName: "Иван Бот",
      role: "ai_agent",
      tags: [],
    },
  ];

  // Empty query or disabled mode yields nothing.
  assert.deepEqual(
    findQuickSearchContacts({
      users,
      query: "   ",
      currentUserId: "me",
      matchedConversations: [],
    }),
    [],
  );
  assert.deepEqual(
    findQuickSearchContacts({
      users,
      query: "Иван",
      currentUserId: "me",
      matchedConversations: [],
      disabled: true,
    }),
    [],
  );

  // When a DM with u-existing is already in matchedConversations, exclude u-existing, self, guest, ai_agent.
  const matched = findQuickSearchContacts({
    users,
    query: "иван",
    currentUserId: "me",
    matchedConversations: [
      { type: "dm", peerUserId: "u-existing" },
      { type: "group", peerUserId: "u-new" },
    ],
  });
  assert.deepEqual(
    matched.map((u) => u.id),
    ["u-name-exact", "u-new"],
  );

  // Multi-word ФИО query matches regardless of word order, and email/tag queries match too.
  assert.deepEqual(
    findQuickSearchContacts({
      users,
      query: "Олегович Иван",
      currentUserId: "me",
      matchedConversations: [],
    }).map((u) => u.id),
    ["u-new"],
  );
  assert.deepEqual(
    findQuickSearchContacts({
      users,
      query: "devops",
      currentUserId: "me",
      matchedConversations: [],
    }).map((u) => u.id),
    ["u-new"],
  );

  // Respects limit parameter.
  assert.equal(
    findQuickSearchContacts({
      users,
      query: "иван",
      currentUserId: "me",
      matchedConversations: [],
      limit: 1,
    }).length,
    1,
  );
});

test("formatQuickSearchContactSubtitle falls back cleanly across contact fields", () => {
  assert.equal(
    formatQuickSearchContactSubtitle({
      displayName: "Анна",
      jobTitle: "Дизайнер",
      email: "anna@company.test",
    }),
    "Дизайнер · anna@company.test",
  );
  assert.equal(
    formatQuickSearchContactSubtitle({
      displayName: "Анна",
      phone: "+7 999 000-00-00",
    }),
    "+7 999 000-00-00",
  );
  assert.equal(
    formatQuickSearchContactSubtitle({
      displayName: "Анна",
      tags: ["Frontend", "Design", "Extra"],
    }),
    "#Frontend #Design",
  );
  assert.equal(formatQuickSearchContactSubtitle({ displayName: "Анна" }), "Контакт");
});

test("multi-tag contact filtering supports OR/AND modes, toggling, and scoped counts", () => {
  assert.deepEqual(normalizeSelectedContactTags([" #Backend ", "backend", "DevOps"]), [
    "Backend",
    "DevOps",
  ]);
  assert.deepEqual(toggleContactTagSelection(["Backend"], "DevOps"), ["Backend", "DevOps"]);
  assert.deepEqual(toggleContactTagSelection(["Backend", "DevOps"], "backend"), ["DevOps"]);

  // OR mode: matches any selected tag
  assert.deepEqual(
    filterContacts(SAMPLE_CONTACTS, {
      tags: ["DevOps", "QA"],
      tagMode: "or",
    }).map((u) => u.displayName),
    ["Вера Универсальная", "Глеб Браузерный"],
  );

  // AND mode: matches only contacts having every selected tag
  assert.deepEqual(
    filterContacts(SAMPLE_CONTACTS, {
      tags: ["Backend", "DevOps"],
      tagMode: "and",
    }).map((u) => u.displayName),
    ["Вера Универсальная"],
  );
  assert.deepEqual(
    filterContacts(SAMPLE_CONTACTS, {
      tags: ["Backend", "QA"],
      tagMode: "and",
    }),
    [],
  );

  // matchesContactTags directly handles case-insensitivity and empty selection
  assert.equal(matchesContactTags(SAMPLE_CONTACTS[0]!, [], "and"), true);
  assert.equal(matchesContactTags(SAMPLE_CONTACTS[0]!, ["backend", "архитектура"], "and"), true);
  assert.equal(matchesContactTags(SAMPLE_CONTACTS[0]!, ["backend", "qa"], "and"), false);
  assert.equal(matchesContactTags(SAMPLE_CONTACTS[0]!, ["backend", "qa"], "or"), true);

  // Activity counts respect multi-tag OR vs AND
  const orActivityCounts = countContactActivityFilters(SAMPLE_CONTACTS, {
    tags: ["DevOps", "QA"],
    tagMode: "or",
  });
  assert.equal(orActivityCounts.all, 2);
  assert.equal(orActivityCounts.has_app, 1);

  const andActivityCounts = countContactActivityFilters(SAMPLE_CONTACTS, {
    tags: ["Backend", "DevOps"],
    tagMode: "and",
  });
  assert.equal(andActivityCounts.all, 1);
  assert.equal(andActivityCounts.desktop_app, 1);

  // Tag counts in AND mode show intersection counts while retaining all available tags
  const andTagCounts = countContactTags(SAMPLE_CONTACTS, ["Backend", "DevOps", "QA", "HR"], {
    selectedTags: ["Backend"],
    tagMode: "and",
  });
  assert.equal(andTagCounts.get("Backend"), 3);
  assert.equal(andTagCounts.get("DevOps"), 1);
  assert.equal(andTagCounts.get("HR"), 1);
  assert.equal(andTagCounts.get("QA"), 0);
});
