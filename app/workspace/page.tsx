import { redirect } from "next/navigation";
import { authorize } from "@/lib/server";
import { loadWorkspace } from "@/lib/repository";
import Portal from "../portal";
export const dynamic = "force-dynamic";
export default async function Workspace() {
  let result;
  let profileName;
  try {
    const { db } = await authorize();
    result = await loadWorkspace(db);
    const settings = await db
      .from("practice_settings")
      .select("settings")
      .eq("id", true)
      .single();
    if (settings.error) throw settings.error;
    profileName = String(settings.data.settings.profileName);
    await db.rpc("record_access", {
      access_action: "workspace_read",
      entity: "workspace",
    });
  } catch {
    redirect("/login");
  }
  return (
    <Portal
      initial={result.state}
      initialRevision={result.revision}
      production
      profileName={profileName}
    />
  );
}
