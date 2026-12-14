export function buildReviewerPreviewApiResponse(urlPath: string): unknown | null {
  const clean = urlPath.split("?")[0] || "/";
  const nowIso = new Date().toISOString();
  const today = nowIso.slice(0, 10);

  if (clean === "/api/auth/status") {
    return { authRequired: false, authenticated: true };
  }
  if (clean === "/api/status") {
    return {
      worker: {
        runningCount: 0,
        queuedCount: 0,
        concurrency: 2,
        dryRun: false,
        docsMirrorReady: true,
        docsMirrorLastSyncAt: nowIso,
        activeRuns: [],
      },
      configured: { gitlab: true, modelProxy: true, confluence: true },
    };
  }
  if (clean === "/api/runs") {
    return {
      total: 2,
      runs: [
        {
          id: "preview-run-1",
          projectId: 101,
          projectPath: "lsm.backend/core-service",
          projectRole: "backend",
          mrIid: 412,
          mrTitle: "feat(review): incremental diff and delta tracking across review rounds",
          mrUrl: "https://glab.lsm-platform.ru/lsm.backend/core-service/-/merge_requests/412",
          authorUsername: "dev-team",
          sourceBranch: "feat/incremental-delta",
          targetBranch: "main",
          headSha: "1e8605d",
          action: "review",
          trigger: "webhook:update",
          roundNumber: 2,
          status: "completed",
          verdict: "comment",
          summary: "Раунд #2: 3 прошлых замечания исправлены и закрыты, найдено 1 новое замечание.",
          model: "claude-sonnet-4-6",
          dryRun: false,
          postedInlineCount: 1,
          resolvedDiscussionIds: ["disc-1", "disc-2", "disc-3"],
          totalFindingsCount: 1,
          criticalCount: 0,
          highCount: 0,
          mediumCount: 1,
          lowCount: 0,
          descriptionUpdated: true,
          confluenceUpdated: false,
          inputTokens: 48_200,
          cachedInputTokens: 31_400,
          outputTokens: 2_650,
          costUsd: 0.042,
          durationMs: 18_400,
          trace: [],
          createdAt: nowIso,
          startedAt: nowIso,
          finishedAt: nowIso,
        },
        {
          id: "preview-run-2",
          projectId: 102,
          projectPath: "lsm.frontend/web-shell",
          projectRole: "frontend",
          mrIid: 289,
          mrTitle: "feat(changelog): delivery channels, cuts and Confluence sync",
          mrUrl: "https://glab.lsm-platform.ru/lsm.frontend/web-shell/-/merge_requests/289",
          authorUsername: "dev-team",
          sourceBranch: "feat/delivery-channels",
          targetBranch: "main",
          headSha: "7e471b2",
          action: "full",
          trigger: "webhook:merge",
          roundNumber: 1,
          status: "completed",
          verdict: "approve",
          summary: "Замечаний не найдено, описание MR и чейнджлог в Confluence обновлены.",
          model: "gpt-5.6-luna",
          dryRun: false,
          postedInlineCount: 0,
          resolvedDiscussionIds: [],
          totalFindingsCount: 0,
          criticalCount: 0,
          highCount: 0,
          mediumCount: 0,
          lowCount: 0,
          descriptionUpdated: true,
          confluenceUpdated: true,
          inputTokens: 22_100,
          cachedInputTokens: 12_000,
          outputTokens: 1_100,
          costUsd: 0.011,
          durationMs: 9_200,
          trace: [],
          createdAt: nowIso,
          startedAt: nowIso,
          finishedAt: nowIso,
        },
      ],
    };
  }
  if (clean === "/api/changelog") {
    const cut = {
      id: "cut-1",
      channel: "release",
      label: "v1.4.0",
      gitTag: "v1.4.0",
      createdBy: "ci-bot",
      source: "webhook:tag",
      notes: "Плановая отсечка релиза",
      cutoffAt: nowIso,
      createdAt: nowIso,
    };
    return {
      channel: "release",
      channelLabel: "Релиз (main)",
      targetBranches: ["main"],
      baselineCut: cut,
      since: nowIso,
      until: nowIso,
      totalCount: 1,
      syncedFromGitLabCount: 1,
      syncErrors: [],
      jiraKeys: ["LSM-1420"],
      entries: [
        {
          id: 1,
          channel: "release",
          projectId: 101,
          projectPath: "lsm.internaltools/lsm-reviewer",
          mrIid: 108,
          mrTitle: "Инкрементальный diff и трекинг дельты между раундами ревью",
          mrUrl: "https://glab.lsm-platform.ru/lsm.internaltools/lsm-reviewer/-/merge_requests/108",
          authorUsername: "dev-team",
          sourceBranch: "feat/delta",
          targetBranch: "main",
          mergeCommitSha: "1e8605d",
          mergedAt: nowIso,
          summary:
            "Сравнение инкрементального diff между раундами и автозакрытие исправленных тредов",
          jiraKeys: ["LSM-1420"],
          source: "webhook:merge",
          createdAt: nowIso,
        },
      ],
      recentCuts: [cut],
      markdown: "- LSM-1420: Инкрементальный diff и трекинг дельты между раундами",
    };
  }
  if (clean === "/api/cuts") {
    return { cuts: [] };
  }
  if (clean === "/api/analytics") {
    return {
      days: 30,
      monthlyBudgetUsd: 50,
      currentMonthCostUsd: 4.82,
      totals: {
        runs: 64,
        completedRuns: 62,
        failedRuns: 2,
        findings: 98,
        inputTokens: 1_240_000,
        cachedInputTokens: 680_000,
        outputTokens: 145_000,
        costUsd: 4.82,
        avgCostPerRunUsd: 0.075,
        avgDurationMs: 14_500,
      },
      daily: [
        {
          date: today,
          runs: 8,
          costUsd: 0.62,
          inputTokens: 180_000,
          outputTokens: 21_000,
        },
      ],
      byProject: [
        {
          projectPath: "lsm.backend/core-service",
          runs: 38,
          findings: 61,
          inputTokens: 820_000,
          outputTokens: 96_000,
          costUsd: 3.12,
          avgCostUsd: 0.082,
        },
      ],
      byModel: [
        {
          model: "claude-sonnet-4-6",
          calls: 52,
          inputTokens: 1_040_000,
          cachedInputTokens: 590_000,
          outputTokens: 121_000,
          costUsd: 4.18,
        },
      ],
      byOperation: [
        {
          operation: "review",
          calls: 48,
          inputTokens: 980_000,
          outputTokens: 112_000,
          costUsd: 3.95,
        },
      ],
    };
  }
  if (clean === "/api/settings") {
    return {
      gitlab: {
        baseUrl: "https://glab.lsm-platform.ru",
        tokenMasked: "glpat-••••••",
        hasToken: true,
        webhookSecretMasked: "••••••",
        hasWebhookSecret: true,
        skipDraftMrs: true,
        postCommentsEnabled: true,
        defaultTargetBranches: ["main", "develop"],
        docsRepoUrl: "",
        docsRepoBranch: "main",
        cloneReposForContext: true,
      },
      confluence: {
        enabled: true,
        baseUrl: "https://confluence.lsm-platform.ru",
        authType: "bearer",
        username: "",
        tokenMasked: "••••••",
        hasToken: true,
        changelogPageId: "123456",
      },
      modelProxy: {
        region: "global",
        customBaseUrl: "",
        resolvedBaseUrl: "https://api.modelproxy.org",
        keys: [{ id: "k1", label: "Primary", keyMasked: "mp-••••••", hasKey: true }],
        activeKeyId: "k1",
        wireApi: "auto",
        reviewModel: "claude-sonnet-4-6",
        describeModel: "gpt-5.6-luna",
        availableModels: ["claude-sonnet-4-6", "gpt-5.6-luna"],
        maxTokens: 4096,
        maxAgentSteps: 12,
        temperature: 0.1,
      },
      review: {
        language: "ru",
        minSeverity: "medium",
        maxInlineComments: 12,
        maxDiffChars: 120_000,
        workerConcurrency: 2,
        monthlyBudgetUsd: 50,
        customSystemPrompt: "",
      },
      projects: [],
      deliveryChannels: {
        release: { branches: ["main"], tagPatterns: ["v*"], confluencePageId: "" },
        testing: { branches: ["dev", "develop"], tagPatterns: ["dev-*"], confluencePageId: "" },
        urgent_iaz: {
          branches: ["iaz-rehub/current"],
          tagPatterns: ["iaz-*"],
          confluencePageId: "",
        },
      },
      access: {
        reviewApiTokenMasked: "lsmrev_••••••",
        hasReviewApiToken: true,
      },
      pricing: {},
    };
  }
  return null;
}
