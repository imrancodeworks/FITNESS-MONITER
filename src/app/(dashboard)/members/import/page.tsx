import { requirePageCapability } from "@/backend/auth-guard";
import { getCurrentGym } from "@/backend/gym";
import MemberImport from "@/frontend/components/members/MemberImport";

export default async function MemberImportPage() {
  await requirePageCapability("finance.view");
  const gym = await getCurrentGym();
  return <main className="mx-auto max-w-6xl space-y-5">
    <div><h1 className="text-3xl font-bold tracking-tight">Import members</h1><p className="mt-2 text-sm text-muted-foreground">Preview and validate your member list before adding it to {gym.name}.</p></div>
    <MemberImport />
  </main>;
}
