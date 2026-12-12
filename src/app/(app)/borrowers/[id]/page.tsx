import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { BorrowerActions } from "@/components/borrower-actions";
import { CallRefreshButton } from "@/components/call-refresh-button";
import { CallSchedulePanel } from "@/components/call-schedule";
import { Badge, Card } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { presentDemoCall } from "@/lib/demo-call-copy";
import { getI18n } from "@/lib/locale";
import {
  borrowerStatusLabels,
  callOutcomeLabels,
  callStatusLabels,
} from "@/lib/status";
import { presentCallForLocale } from "@/lib/translate";
import { formatDate, formatDuration, formatPkr } from "@/lib/utils";

type Params = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ updated?: string }>;
};

export default async function BorrowerProfilePage({
  params,
  searchParams,
}: Params) {
  const user = await requireUser();
  if (!user) redirect("/login");
  const { id } = await params;
  const { updated } = await searchParams;
  const { locale, t } = await getI18n();

  const borrower = await prisma.borrower.findFirst({
    where: { id, userId: user.id, deletedAt: null },
    include: { calls: { orderBy: { createdAt: "desc" } } },
  });
  if (!borrower) notFound();

  const callPresentations = await Promise.all(
    borrower.calls.map(async (call) => {
      if (call.isDemo) {
        const demo = presentDemoCall({
          locale,
          borrowerName: borrower.name,
          outstandingAmount: String(borrower.outstandingAmount),
          promisedPaymentDate: call.promisedPaymentDate,
          outcome: call.outcome,
          fallbackSummary: call.summary,
          fallbackHeadline: call.summaryHeadline,
          fallbackResponse: call.borrowerResponse,
        });
        let transcript: Array<{ speaker: string; text: string }> = [];
        try {
          transcript = call.transcript ? JSON.parse(call.transcript) : [];
        } catch {
          transcript = [];
        }
        return {
          call,
          summaryHeadline: demo.summaryHeadline,
          summary: demo.summary,
          borrowerResponse: demo.borrowerResponse,
          transcript,
          translationNote: null as string | null,
        };
      }

      const presented = await presentCallForLocale(call, locale);
      let translationNote: string | null = null;
      if (locale === "ur") {
        if (presented.translationPending) {
          translationNote = t.profile.translationNotConfigured;
        } else if (presented.translationFailed) {
          translationNote = t.profile.translationFailed;
        }
      }

      return {
        call,
        summaryHeadline: presented.summaryHeadline,
        summary: presented.summary,
        borrowerResponse: presented.borrowerResponse,
        transcript: presented.transcript,
        translationNote,
      };
    }),
  );

  return (
    <div className="space-y-6 animate-fade-up">
      {updated === "1" && (
        <p className="rounded-xl bg-brand-50 px-3 py-2 text-sm font-medium text-brand-900">
          {t.borrowers.updateSuccess}
        </p>
      )}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link
            href="/borrowers"
            className="inline-flex items-center gap-1 text-sm font-semibold text-brand-700"
          >
            <span aria-hidden="true" className="rtl:rotate-180">
              ←
            </span>
            {t.common.back}
          </Link>
          <h1 className="mt-2 font-display text-3xl font-semibold text-ink-950">
            {borrower.name}
          </h1>
          <p className="mt-1 font-mono text-sm text-ink-600" dir="ltr">
            {borrower.phoneNumber}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={`/borrowers/${borrower.id}/edit`}
            className="inline-flex items-center justify-center rounded-xl border border-ink-200 bg-white px-4 py-2.5 text-sm font-semibold text-ink-800 hover:bg-ink-50"
          >
            {t.borrowers.edit}
          </Link>
          <Badge tone="info">
            {borrowerStatusLabels[borrower.currentStatus][locale]}
          </Badge>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.1fr_0.9fr]">
        <Card className="space-y-4">
          <h2 className="font-display text-xl font-semibold text-ink-950">
            {t.profile.personal}
          </h2>
          <dl className="grid gap-3 sm:grid-cols-2">
            <Item
              label={t.profile.amountBorrowed}
              value={formatPkr(Number(borrower.amountBorrowed), locale)}
              ltr
            />
            <Item
              label={t.profile.outstanding}
              value={formatPkr(Number(borrower.outstandingAmount), locale)}
              ltr
            />
            <Item
              label={t.profile.expected}
              value={formatDate(borrower.expectedRepaymentDate, locale)}
            />
            <Item label={t.profile.added} value={formatDate(borrower.createdAt, locale)} />
            <Item
              label={t.profile.currentStatus}
              value={borrowerStatusLabels[borrower.currentStatus][locale]}
            />
            <Item
              label={t.profile.followUp}
              value={formatDate(borrower.nextFollowUpAt, locale)}
            />
          </dl>
        </Card>

        <Card>
          <h2 className="mb-4 font-display text-xl font-semibold text-ink-950">
            {t.profile.callNow}
          </h2>
          <BorrowerActions
            borrowerId={borrower.id}
            nextFollowUpAt={borrower.nextFollowUpAt?.toISOString() || null}
            labels={{
              callNow: t.profile.callNow,
              calling: t.profile.calling,
              followUp: t.profile.setFollowUp,
              saveFollowUp: t.profile.saveFollowUp,
              markPaid: t.profile.markPaid,
              delete: t.borrowers.delete,
              confirmDelete: t.borrowers.confirmDelete,
              callFailed: t.profile.callFailed,
              demoCallDone: t.profile.demoCallDone,
              callDispatched: t.profile.callDispatched,
            }}
          />
        </Card>
      </div>

      <Card>
        <CallSchedulePanel
          borrowerId={borrower.id}
          enabled={borrower.autoCallEnabled}
          frequencyDays={borrower.autoCallFrequencyDays}
          nextScheduledCallAt={
            borrower.nextScheduledCallAt?.toISOString() || null
          }
          nextScheduledLabel={formatDate(
            borrower.nextScheduledCallAt,
            locale,
            true,
          )}
          labels={{
            title: t.profile.scheduleTitle,
            subtitle: t.profile.scheduleSubtitle,
            enable: t.profile.scheduleEnable,
            disable: t.profile.scheduleDisable,
            frequency: t.profile.scheduleFrequency,
            customDays: t.profile.scheduleCustomDays,
            daysUnit: t.profile.scheduleDaysUnit,
            nextCall: t.profile.scheduleNextCall,
            notScheduled: t.profile.scheduleNotScheduled,
            save: t.profile.scheduleSave,
            saving: t.profile.scheduleSaving,
            saved: t.profile.scheduleSaved,
            saveFailed: t.profile.scheduleSaveFailed,
            paused: t.profile.schedulePaused,
            everyNDays: t.profile.scheduleEveryNDays,
            presetsHint: t.profile.schedulePresetsHint,
          }}
        />
      </Card>

      <Card className="space-y-3">
        <h2 className="font-display text-xl font-semibold text-ink-950">
          {t.profile.context}
        </h2>
        {borrower.initialContextAudioUrl && (
          <div>
            <p className="mb-1 text-sm font-medium text-ink-600">
              {t.profile.playContext}
            </p>
            <audio controls src={borrower.initialContextAudioUrl} className="w-full" />
          </div>
        )}
        <div>
          <p className="mb-1 text-sm font-medium text-ink-600">
            {t.profile.transcription}
          </p>
          <p className="whitespace-pre-wrap rounded-xl bg-ink-50 p-3 text-sm leading-7 text-ink-800">
            {borrower.initialContextText || t.profile.noContext}
          </p>
        </div>
      </Card>

      <section className="space-y-3">
        <h2 className="font-display text-xl font-semibold text-ink-950">
          {t.profile.callHistory}
        </h2>
        {borrower.calls.length === 0 && (
          <Card>
            <p className="text-sm text-ink-500">{t.profile.noCalls}</p>
          </Card>
        )}
        {callPresentations.map(
          ({
            call,
            summaryHeadline,
            summary,
            borrowerResponse,
            transcript,
            translationNote,
          }) => (
            <Card key={call.id} className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-semibold">
                    {formatDate(call.startedAt, locale, true)}
                  </p>
                  <p className="text-xs text-ink-500">
                    {t.profile.duration}: {formatDuration(call.duration)}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Badge tone={call.isDemo ? "warn" : "info"}>
                    {call.isDemo ? t.profile.demoCall : t.profile.realCall}
                  </Badge>
                  <Badge>{callStatusLabels[call.status][locale]}</Badge>
                  {call.outcome && (
                    <Badge tone="success">
                      {callOutcomeLabels[call.outcome][locale]}
                    </Badge>
                  )}
                </div>
              </div>

              {summaryHeadline && (
                <Field label={t.profile.summaryHeadline} value={summaryHeadline} />
              )}
              <Field
                label={t.profile.summary}
                value={summary || t.profile.unavailable}
              />
              {translationNote && (
                <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  {translationNote}
                </p>
              )}
              <Field
                label={t.profile.response}
                value={borrowerResponse || t.profile.unavailable}
              />
              <Field
                label={t.profile.promise}
                value={
                  call.promisedPaymentDate
                    ? formatDate(call.promisedPaymentDate, locale)
                    : t.profile.unavailable
                }
              />

              {call.recordingUrl && (
                <div>
                  <p className="mb-1 text-sm font-medium text-ink-600">
                    {t.profile.recording}
                  </p>
                  <audio controls src={call.recordingUrl} className="w-full" />
                </div>
              )}

              {transcript.length > 0 && (
                <div>
                  <p className="mb-1 text-sm font-medium text-ink-600">
                    {t.profile.transcript}
                  </p>
                  <div className="space-y-2 rounded-xl bg-ink-50 p-3 text-sm leading-7">
                    {transcript.map((turn, idx) => {
                      const speaker =
                        turn.speaker === "agent" || turn.speaker === "assistant"
                          ? t.profile.agent
                          : turn.speaker === "caller" ||
                              turn.speaker === "borrower"
                            ? t.profile.caller
                            : turn.speaker;
                      return (
                        <p key={idx}>
                          <span className="font-semibold text-brand-800">
                            {speaker}:
                          </span>{" "}
                          {turn.text}
                        </p>
                      );
                    })}
                  </div>
                </div>
              )}

              {call.failureReason && (
                <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">
                  {call.failureReason}
                </p>
              )}

              {!call.isDemo &&
                call.providerCallId &&
                (!call.summary ||
                  !call.recordingUrl ||
                  call.status === "DISPATCHED" ||
                  call.status === "DIALING" ||
                  call.status === "RINGING" ||
                  call.status === "ANSWERED") && (
                  <CallRefreshButton
                    callId={call.id}
                    labels={{
                      refresh: t.profile.refreshCall,
                      refreshing: t.profile.refreshingCall,
                      done: t.profile.refreshCallDone,
                      failed: t.profile.refreshCallFailed,
                    }}
                  />
                )}
            </Card>
          ),
        )}
      </section>
    </div>
  );
}

function Item({
  label,
  value,
  ltr,
}: {
  label: string;
  value: string;
  ltr?: boolean;
}) {
  return (
    <div className="rounded-xl bg-ink-50 px-3 py-2.5">
      <dt className="text-xs text-ink-500">{label}</dt>
      <dd
        className="mt-1 font-semibold text-ink-900"
        dir={ltr ? "ltr" : undefined}
      >
        {value}
      </dd>
    </div>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="mb-1 text-sm font-medium text-ink-600">{label}</p>
      <p className="whitespace-pre-wrap text-sm leading-7 text-ink-800">{value}</p>
    </div>
  );
}
