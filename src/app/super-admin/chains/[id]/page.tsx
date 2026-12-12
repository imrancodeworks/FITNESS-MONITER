import { notFound } from "next/navigation";
import { requirePlatformAdminPage } from "@/backend/platform-auth";
import { getChainDetail } from "@/backend/platform-chains";
import { Panel } from "../../components";
import { ChainControls } from "../chain-forms";

export default async function PlatformChainDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const admin = await requirePlatformAdminPage();
  const { id } = await params;
  const chain = await getChainDetail(id);
  if (!chain) notFound();
  return <Panel name={admin.name} email={admin.email}>
    <p className="text-sm font-semibold tracking-wide text-[#DAF7A6]">CHAIN</p>
    <h1 className="mt-2 text-3xl font-bold sm:text-4xl">{chain.name}</h1>
    <p className="mt-2 text-white/50">{chain.gyms.length} branch{chain.gyms.length === 1 ? "" : "es"} · limit {chain.branchLimit === null ? "unlimited" : chain.branchLimit}{chain.maxBranches === null ? " (plan default)" : " (custom)"}</p>
    <ChainControls
      chainId={chain.id}
      name={chain.name}
      maxBranches={chain.maxBranches}
      branchLimit={chain.branchLimit}
      branches={chain.gyms}
      owners={chain.users}
      unlinkedGyms={chain.unlinkedGyms}
    />
  </Panel>;
}
