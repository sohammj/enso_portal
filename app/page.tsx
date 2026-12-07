import { canShowDemo } from "@/lib/app-mode";
import Brand from "./brand";
import Portal from "./portal";

export const dynamic = "force-dynamic";
export default function Page() {
  return canShowDemo() ? (
    <Portal />
  ) : (
    <main className="gate">
      <Brand />
      <h1>Private therapist workspace</h1>
      <p>Production access requires a configured therapist account.</p>
      <a href="/login">Therapist sign in →</a>
    </main>
  );
}
