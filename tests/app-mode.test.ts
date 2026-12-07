import { expect, it } from "vitest";
import { canShowDemo } from "../lib/app-mode";

it("shows fictional data on a clean Vercel deployment and in explicit local development", () => {
  expect(canShowDemo({ VERCEL: "1", NODE_ENV: "production" })).toBe(true);
  expect(canShowDemo({ VERCEL: "1", APP_MODE: "hosted-demo" })).toBe(true);
  expect(canShowDemo({ APP_MODE: "demo", NODE_ENV: "development" })).toBe(true);
});

it("preserves the production gate and the local-only demo restriction", () => {
  expect(canShowDemo({ VERCEL: "1", APP_MODE: "production" })).toBe(false);
  expect(canShowDemo({ VERCEL: "1", APP_MODE: "demo" })).toBe(false);
  expect(canShowDemo({ APP_MODE: "demo", NODE_ENV: "production" })).toBe(false);
  expect(canShowDemo({ APP_MODE: "hosted-demo" })).toBe(false);
});

it("keeps demo records out of a deployment with even partial live credentials", () => {
  expect(
    canShowDemo({
      VERCEL: "1",
      NEXT_PUBLIC_SUPABASE_URL: "https://placeholder.example",
    }),
  ).toBe(false);
  expect(
    canShowDemo({
      VERCEL: "1",
      APP_MODE: "hosted-demo",
      GOOGLE_REFRESH_TOKEN: "fictional-placeholder",
    }),
  ).toBe(false);
});
