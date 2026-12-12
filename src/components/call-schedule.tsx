"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Button, Input, Label } from "@/components/ui";
import { AUTO_CALL_PRESETS } from "@/lib/scheduling-constants";

export function CallSchedulePanel({
  borrowerId,
  enabled,
  frequencyDays,
  nextScheduledCallAt,
  nextScheduledLabel,
  labels,
}: {
  borrowerId: string;
  enabled: boolean;
  frequencyDays: number | null;
  nextScheduledCallAt: string | null;
  nextScheduledLabel: string;
  labels: {
    title: string;
    subtitle: string;
    enable: string;
    disable: string;
    frequency: string;
    customDays: string;
    daysUnit: string;
    nextCall: string;
    notScheduled: string;
    save: string;
    saving: string;
    saved: string;
    saveFailed: string;
    paused: string;
    everyNDays: string;
    presetsHint: string;
  };
}) {
  const router = useRouter();
  const initialFrequency = frequencyDays && frequencyDays > 0 ? frequencyDays : 7;
  const [isEnabled, setIsEnabled] = useState(enabled);
  const [frequency, setFrequency] = useState(initialFrequency);
  const [customMode, setCustomMode] = useState(
    !AUTO_CALL_PRESETS.includes(initialFrequency as (typeof AUTO_CALL_PRESETS)[number]),
  );
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const presetSelected = useMemo(
    () =>
      !customMode &&
      AUTO_CALL_PRESETS.includes(frequency as (typeof AUTO_CALL_PRESETS)[number]),
    [customMode, frequency],
  );

  async function save() {
    setBusy(true);
    setMessage(null);
    setError(null);
    try {
      const res = await fetch(`/api/borrowers/${borrowerId}/schedule`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          enabled: isEnabled,
          frequencyDays: isEnabled ? frequency : frequencyDays ?? frequency,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(
          typeof body.error === "string" ? body.error : labels.saveFailed,
        );
      } else {
        setMessage(isEnabled ? labels.saved : labels.paused);
        router.refresh();
      }
    } catch {
      setError(labels.saveFailed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div>
        <h2 className="font-display text-xl font-semibold text-ink-950">
          {labels.title}
        </h2>
        <p className="mt-1 text-sm text-ink-600">{labels.subtitle}</p>
      </div>

      <label className="flex cursor-pointer items-center gap-3 rounded-xl bg-ink-50 px-3 py-3">
        <input
          type="checkbox"
          className="h-4 w-4 accent-brand-700"
          checked={isEnabled}
          onChange={(e) => setIsEnabled(e.target.checked)}
        />
        <span className="text-sm font-semibold text-ink-900">
          {isEnabled ? labels.enable : labels.disable}
        </span>
      </label>

      <div className={isEnabled ? "space-y-3" : "space-y-3 opacity-60"}>
        <div>
          <Label>{labels.frequency}</Label>
          <p className="mb-2 text-xs text-ink-500">{labels.presetsHint}</p>
          <div className="flex flex-wrap gap-2">
            {AUTO_CALL_PRESETS.map((days) => {
              const active = presetSelected && frequency === days;
              return (
                <button
                  key={days}
                  type="button"
                  disabled={!isEnabled || busy}
                  onClick={() => {
                    setCustomMode(false);
                    setFrequency(days);
                  }}
                  className={`rounded-xl border px-3 py-1.5 text-sm font-semibold transition ${
                    active
                      ? "border-brand-600 bg-brand-50 text-brand-900"
                      : "border-ink-200 bg-white text-ink-700 hover:bg-ink-50"
                  }`}
                >
                  {labels.everyNDays.replace("{n}", String(days))}
                </button>
              );
            })}
            <button
              type="button"
              disabled={!isEnabled || busy}
              onClick={() => setCustomMode(true)}
              className={`rounded-xl border px-3 py-1.5 text-sm font-semibold transition ${
                customMode
                  ? "border-brand-600 bg-brand-50 text-brand-900"
                  : "border-ink-200 bg-white text-ink-700 hover:bg-ink-50"
              }`}
            >
              {labels.customDays}
            </button>
          </div>
        </div>

        {customMode && (
          <div className="max-w-[12rem]">
            <Label htmlFor="customFreq">{labels.customDays}</Label>
            <div className="mt-1 flex items-center gap-2">
              <Input
                id="customFreq"
                type="number"
                min={1}
                max={90}
                dir="ltr"
                disabled={!isEnabled || busy}
                value={frequency}
                onChange={(e) => setFrequency(Number(e.target.value) || 1)}
              />
              <span className="text-sm text-ink-600">{labels.daysUnit}</span>
            </div>
          </div>
        )}
      </div>

      <div className="rounded-xl bg-ink-50 px-3 py-2.5">
        <p className="text-xs text-ink-500">{labels.nextCall}</p>
        <p className="mt-1 font-semibold text-ink-900">
          {enabled && nextScheduledCallAt
            ? nextScheduledLabel
            : labels.notScheduled}
        </p>
      </div>

      <Button type="button" disabled={busy} onClick={save}>
        {busy ? labels.saving : labels.save}
      </Button>

      {message && (
        <p className="rounded-xl bg-brand-50 px-3 py-2 text-sm text-brand-900">
          {message}
        </p>
      )}
      {error && (
        <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}
