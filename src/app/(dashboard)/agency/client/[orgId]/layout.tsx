/**
 * Client sub-layout — runs requireAgencyAccess on every nested route.
 * Single chokepoint enforcing tenant isolation for agency access.
 */
import Link from "next/link";
import { requireAgencyAccess } from "@/auth/requireAgencyAccess";
import { ClientSetupCard } from "./ClientSetupCard";

export default async function ClientLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params:   { orgId: string };
}) {
  const { clientOrg } = await requireAgencyAccess(params.orgId);

  return (
    <div className="space-y-4">
      {/* Client context banner */}
      <div className="flex items-center gap-3 flex-wrap px-4 py-2.5 bg-blue-50 border border-blue-200 rounded-xl text-sm">
        <Link href="/agency" className="text-gray-500 hover:text-ink transition-colors">← All clients</Link>
        <span className="text-gray-300">|</span>
        <span className="font-bold text-blue-800 truncate">Viewing: {clientOrg.name}</span>
        <div className="ml-auto flex items-center gap-1">
          <Link
            href={`/agency/client/${params.orgId}/leads`}
            className="px-2.5 py-1 rounded-md text-gray-600 hover:bg-white font-medium transition-colors"
          >Leads</Link>
          <Link
            href={`/agency/client/${params.orgId}/analytics`}
            className="px-2.5 py-1 rounded-md text-gray-600 hover:bg-white font-medium transition-colors"
          >Analytics</Link>
          <Link
            href={`/agency/client/${params.orgId}/settings`}
            className="px-2.5 py-1 rounded-md text-gray-600 hover:bg-white font-medium transition-colors"
          >Settings</Link>
        </div>
      </div>

      <ClientSetupCard orgId={params.orgId} name={clientOrg.name} />

      {children}
    </div>
  );
}
