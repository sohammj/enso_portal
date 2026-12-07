import Portal from "./portal";
export const dynamic = "force-dynamic";
import Brand from "./brand";
export default function Page() {
  const demo =
    process.env.APP_MODE === "demo" &&
    !process.env.VERCEL &&
    process.env.NODE_ENV !== "production";
  return demo ? (
    <Portal />
  ) : (
    <main className="gate">
      <Brand />
      <h1>Private therapist workspace</h1>
      <p>
        Production access is locked pending configuration and verification. Demo
        mode runs only on a local development server.
      </p>
      <a href="/login">Therapist sign in →</a>
    </main>
  );
}
