import Link from "next/link";
import { Card } from "@/components/ui";
import { getClientSetupChecklist } from "@/core/org/clientSetupChecklist";

/**
 * "Here is what this client still needs" — shown on every client tab until the
 * list is done, so an agency is never left looking at an empty Leads page
 * wondering what it was supposed to do next.
 */
export async function ClientSetupCard({ orgId, name }: { orgId: string; name: string }) {
  const { items, missing } = await getClientSetupChecklist(orgId);
  if (missing === 0) return null;

  return (
    <Card className="space-y-3 border-amber-200 bg-amber-50">
      <div>
        <p className="text-sm font-bold text-amber-900">
          {name} needs {missing} more {missing === 1 ? "thing" : "things"} before leads can be answered
        </p>
        <p className="text-xs text-amber-800 mt-0.5">
          All of it is on this client&apos;s Settings tab. Ask them for it once and it takes a few minutes.
        </p>
      </div>

      <ul className="space-y-1.5">
        {items.map((i) => (
          <li key={i.key} className="flex gap-2 text-xs leading-relaxed">
            <span className={i.done ? "text-valid" : "text-amber-500"} aria-hidden>
              {i.done ? "✓" : "○"}
            </span>
            <span className={i.done ? "text-gray-400 line-through" : "text-amber-900"}>
              <span className="font-semibold">{i.label}</span>
              {!i.done && <span className="text-amber-800"> — {i.why}</span>}
            </span>
          </li>
        ))}
      </ul>

      <Link
        href={`/agency/client/${orgId}/settings`}
        className="inline-flex items-center justify-center px-4 min-h-[40px] rounded-lg bg-brand text-white text-sm font-bold hover:bg-brand-dark"
      >
        Finish setup →
      </Link>
    </Card>
  );
}
