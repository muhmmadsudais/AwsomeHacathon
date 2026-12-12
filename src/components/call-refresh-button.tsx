"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui";

export function CallRefreshButton({
  callId,
  labels,
}: {
  callId: string;
  labels: {
    refresh: string;
    refreshing: string;
    done: string;
    failed: string;
  };
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState(false);

  async function refresh() {
    setBusy(true);
    setMessage(null);
    setError(false);
    try {
      const res = await fetch(`/api/calls/${callId}/sync`, { method: "POST" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(true);
        setMessage(
          typeof body.error === "string" ? body.error : labels.failed,
        );
      } else {
        setMessage(labels.done);
        router.refresh();
      }
    } catch {
      setError(true);
      setMessage(labels.failed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2">
      <Button
        type="button"
        variant="secondary"
        disabled={busy}
        onClick={refresh}
      >
        {busy ? labels.refreshing : labels.refresh}
      </Button>
      {message && (
        <p
          className={`rounded-xl px-3 py-2 text-sm ${
            error ? "bg-red-50 text-red-700" : "bg-brand-50 text-brand-900"
          }`}
        >
          {message}
        </p>
      )}
    </div>
  );
}
