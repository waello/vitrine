"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { submitJson } from "./vitrine-forms";

type Command = { action: "access"; accountId: string; enabled: boolean } | { action: "unpublish"; slug: string };

export function AdminAction({ command, label, confirmation }: { command: Command; label: string; confirmation?: string }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  return <div className="admin-row-action">
    <button type="button" className="button button-neutral" disabled={pending} onClick={async () => {
      if (confirmation && !window.confirm(confirmation)) return;
      setPending(true);
      setError("");
      try {
        await submitJson("/api/admin", command);
        router.refresh();
      } catch (problem) { setError((problem as Error).message); }
      finally { setPending(false); }
    }}>{pending ? "Saving…" : label}</button>
    {error && <span className="form-error" role="alert">{error}</span>}
  </div>;
}
