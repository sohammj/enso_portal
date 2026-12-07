const liveCredentials = [
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
  "THERAPIST_USER_ID",
  "CLINICAL_ENCRYPTION_KEY",
  "GOOGLE_REFRESH_TOKEN",
  "INTEGRATION_SERVICE_ROLE_KEY",
  "BACKUP_SERVICE_ROLE_KEY",
] as const;

type AppEnvironment = Readonly<Record<string, string | undefined>>;

export function canShowDemo(env: AppEnvironment = process.env) {
  if (liveCredentials.some((name) => Boolean(env[name]))) return false;
  if (env.VERCEL === "1") {
    return !env.APP_MODE || env.APP_MODE === "hosted-demo";
  }
  return env.APP_MODE === "demo" && env.NODE_ENV === "development";
}
