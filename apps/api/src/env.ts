import { existsSync } from "node:fs";
import path from "node:path";
import { config } from "dotenv";
import { z } from "zod";

const envPath = [
  path.resolve(import.meta.dirname, "../../../.env"),
  path.resolve(import.meta.dirname, "../../.env"),
  path.resolve(process.cwd(), ".env"),
].find((p) => existsSync(p));
if (envPath) config({ path: envPath });

const DEV_DEFAULTS = {
  JWT_SECRET: "dev-only-change-me-jwt-secret-min-32-chars",
  S3_ACCESS_KEY: "lsms3access",
  S3_SECRET_KEY: "lsms3secret_dev_change_me",
  LIVEKIT_API_KEY: "devkey",
  LIVEKIT_API_SECRET: "devsecret_change_me_in_production_32chars",
} as const;

const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(4000),
  WEB_URL: z.string().url().default("http://localhost:5173"),
  API_PUBLIC_URL: z.string().url().default("http://localhost:4000"),
  JWT_SECRET: z.string().min(16).default(DEV_DEFAULTS.JWT_SECRET),

  DATABASE_URL: z
    .string()
    .min(1)
    .default("postgresql://lsm:lsm_dev_password@localhost:5432/lsm_comms"),
  REDIS_URL: z.string().min(1).default("redis://localhost:6379"),

  S3_ENDPOINT: z.string().url().default("http://localhost:8333"),
  S3_PUBLIC_ENDPOINT: z.string().url().default("http://localhost:8333"),
  S3_REGION: z.string().default("us-east-1"),
  S3_BUCKET: z.string().default("lsm-comms"),
  S3_ACCESS_KEY: z.string().default(DEV_DEFAULTS.S3_ACCESS_KEY),
  S3_SECRET_KEY: z.string().default(DEV_DEFAULTS.S3_SECRET_KEY),

  LIVEKIT_API_KEY: z.string().default(DEV_DEFAULTS.LIVEKIT_API_KEY),
  LIVEKIT_API_SECRET: z.string().default(DEV_DEFAULTS.LIVEKIT_API_SECRET),
  LIVEKIT_HOST: z.string().url().default("http://localhost:7880"),
  LIVEKIT_PUBLIC_URL: z.string().default("ws://localhost:7880"),
  EGRESS_TEMPLATE_URL: z.string().url().optional(),
  EGRESS_VIDEO_PRESET: z.enum(["720p", "1080p"]).default("720p"),

  OIDC_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  OIDC_LOCAL_AUTH_ENABLED: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),
  OIDC_PROVIDER_LABEL: z.string().default("Корпоративный SSO"),
  OIDC_ISSUER_URL: z.string().optional(),
  OIDC_CLIENT_ID: z.string().optional(),
  OIDC_CLIENT_SECRET: z.string().optional(),
  OIDC_REDIRECT_URI: z.string().optional(),
  OIDC_SCOPES: z.string().default("openid profile email"),
  OIDC_ADMIN_ROLES: z.string().default("admin,lsm-admin,comms-admin"),
  OIDC_ADMIN_EMAILS: z.string().default(""),
  OIDC_SYNC_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  OIDC_SYNC_INTERVAL_MIN: z.coerce.number().int().min(5).max(1440).default(30),
  OIDC_SYNC_CLIENT_ID: z.string().optional(),
  OIDC_SYNC_CLIENT_SECRET: z.string().optional(),
  OIDC_SYNC_ADMIN_URL: z.string().optional(),

  MOCK_AI_AGENT_WEBHOOK_URL: z.string().url().optional(),
  MOCK_AI_AGENT_WEBHOOK_SECRET: z.string().min(16).optional(),

  PLUSHKIN_WEBHOOK_URL: z.string().url().optional(),
  PLUSHKIN_WEBHOOK_SECRET: z.string().min(16).optional(),
  AI_CONFIG_ENCRYPTION_KEY: z.string().min(16).optional(),

  EXCHANGE_ENCRYPTION_KEY: z.string().min(16).optional(),

  VAPID_PUBLIC_KEY: z.string().min(20).optional(),
  VAPID_PRIVATE_KEY: z.string().min(20).optional(),
  VAPID_SUBJECT: z.string().default("mailto:admin@lsm-comms.local"),
  FCM_SERVICE_ACCOUNT_JSON: z.string().optional(),
  FCM_SERVICE_ACCOUNT_PATH: z.string().optional(),

  METRICS_HOST_PROC_PATH: z.string().optional(),
  METRICS_HOST_SYS_PATH: z.string().optional(),
  METRICS_DISK_PATH: z.string().optional(),
  METRICS_SAMPLE_INTERVAL_SEC: z.coerce.number().int().min(10).max(300).default(60),
  METRICS_RAW_RETENTION_DAYS: z.coerce.number().int().min(1).max(365).default(30),

  FEEDBACK_LSM_AI_API_TOKEN: z.string().min(16).optional(),
  FEEDBACK_COMMS_API_TOKEN: z.string().min(16).optional(),
  FEEDBACK_PROVIDER_POLL_ENABLED: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),
  FEEDBACK_PROVIDER_POLL_INTERVAL_SEC: z.coerce.number().int().min(30).max(3600).default(180),
});

export const env = envSchema.parse(process.env);

if (process.env.NODE_ENV === "production") {
  const insecureKeys: string[] = [];
  if (env.JWT_SECRET === DEV_DEFAULTS.JWT_SECRET) insecureKeys.push("JWT_SECRET");
  if (env.S3_ACCESS_KEY === DEV_DEFAULTS.S3_ACCESS_KEY) insecureKeys.push("S3_ACCESS_KEY");
  if (env.S3_SECRET_KEY === DEV_DEFAULTS.S3_SECRET_KEY) insecureKeys.push("S3_SECRET_KEY");
  if (env.LIVEKIT_API_KEY === DEV_DEFAULTS.LIVEKIT_API_KEY) insecureKeys.push("LIVEKIT_API_KEY");
  if (env.LIVEKIT_API_SECRET === DEV_DEFAULTS.LIVEKIT_API_SECRET) {
    insecureKeys.push("LIVEKIT_API_SECRET");
  }
  if (insecureKeys.length > 0) {
    throw new Error(
      `Refusing to start in production with default dev secrets: ${insecureKeys.join(", ")}`,
    );
  }
}
