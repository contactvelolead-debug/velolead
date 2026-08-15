"use client";

import { CopyField } from "@/components/ui";

export function CopyLink({ url }: { url: string }) {
  return <CopyField value={url} mono={false} />;
}
