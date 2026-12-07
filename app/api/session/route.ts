import { authorize, sameOrigin, safeError, touchSession } from "@/lib/server";
export async function POST() {
  try {
    await sameOrigin();
    const { user } = await authorize();
    await touchSession(user.id);
    return new Response(null, { status: 204 });
  } catch {
    return safeError();
  }
}
