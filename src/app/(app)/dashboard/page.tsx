import Link from "next/link";
import {
  Users,
  Wallet,
  AlertTriangle,
  Phone,
  MessageCircle,
  CalendarClock,
} from "lucide-react";
import { Badge, Card } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { presentDemoCall } from "@/lib/demo-call-copy";
import { getI18n } from "@/lib/locale";
import { borrowerStatusLabels, callStatusLabels } from "@/lib/status";
import { presentCallForLocale } from "@/lib/translate";
import { formatDate, formatPkr } from "@/lib/utils";
import { redirect } from "next/navigation";

export default async function DashboardPage() {
  const user = await requireUser();
  if (!user) redirect("/login");
  const { locale, t } = await getI18n();

  const now = new Date();
  const borrowers = await prisma.borrower.findMany({
    where: { userId: user.id, deletedAt: null },
  });
  const calls = await prisma.call.findMany({
    where: { borrower: { userId: user.id } },
    orderBy: { createdAt: "desc" },
    take: 8,
    include: { borrower: true },
  });

  const outstanding = borrowers.reduce((s, b) => s + Number(b.outstandingAmount), 0);
  const overdue = borrowers.filter(
    (b) =>
      b.expectedRepaymentDate &&
      b.expectedRepaymentDate < now &&
      b.currentStatus !== "REPAYMENT_COMPLETED" &&
      Number(b.outstandingAmount) > 0,
  ).length;
  const successful = await prisma.call.count({
    where: {
      borrower: { userId: user.id },
      status: { in: ["COMPLETED", "DEMO_COMPLETED"] },
    },
  });
  const upcoming = borrowers
    .filter((b) => b.nextFollowUpAt && b.currentStatus !== "REPAYMENT_COMPLETED")
    .sort(
      (a, b) =>
        (a.nextFollowUpAt?.getTime() || 0) - (b.nextFollowUpAt?.getTime() || 0),
    )
    .slice(0, 5);

  const stats = [
    {
      label: t.dashboard.totalBorrowers,
      value: String(borrowers.length),
      icon: Users,
      tone: "info" as const,
    },
    {
      label: t.dashboard.outstanding,
      value: formatPkr(outstanding, locale),
      icon: Wallet,
      tone: "neutral" as const,
    },
    {
      label: t.dashboard.overdue,
      value: String(overdue),
      icon: AlertTriangle,
      tone: "warn" as const,
    },
    {
      label: t.dashboard.callsMade,
      value: String(calls.length ? await prisma.call.count({ where: { borrower: { userId: user.id } } }) : 0),
      icon: Phone,
      tone: "info" as const,
    },
    {
      label: t.dashboard.successful,
      value: String(successful),
      icon: MessageCircle,
      tone: "success" as const,
    },
    {
      label: t.dashboard.upcoming,
      value: String(upcoming.length),
      icon: CalendarClock,
      tone: "neutral" as const,
    },
  ];

  return (
    <div className="space-y-6 animate-fade-up">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl font-semibold text-ink-950">
            {t.dashboard.title}
          </h1>
          <p className="mt-1 text-ink-600">{t.dashboard.subtitle}</p>
        </div>
        <Link
          href="/borrowers"
          className="rounded-xl bg-brand-700 px-4 py-2.5 text-sm font-semibold text-white shadow-soft"
        >
          {t.dashboard.viewAll}
        </Link>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {stats.map((stat) => {
          const Icon = stat.icon;
          return (
            <Card key={stat.label} className="flex items-start gap-4 !p-4 md:!p-5">
              <div className="rounded-2xl bg-brand-100 p-3 text-brand-800">
                <Icon className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <p className="text-sm text-ink-500">{stat.label}</p>
                <p
                  className="mt-1 break-words font-display text-2xl font-semibold text-ink-950"
                  dir={stat.label === t.dashboard.outstanding ? "ltr" : undefined}
                >
                  {stat.value}
                </p>
              </div>
            </Card>
          );
        })}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <h2 className="font-display text-xl font-semibold text-ink-950">
            {t.dashboard.recentActivity}
          </h2>
          <div className="mt-4 space-y-3">
            {calls.length === 0 && (
              <p className="text-sm text-ink-500">{t.dashboard.noActivity}</p>
            )}
            {(
              await Promise.all(
                calls.map(async (call) => {
                  let summaryText = call.summary || call.failureReason || "—";
                  if (call.isDemo) {
                    const demo = presentDemoCall({
                      locale,
                      borrowerName: call.borrower.name,
                      outstandingAmount: String(call.borrower.outstandingAmount),
                      promisedPaymentDate: call.promisedPaymentDate,
                      outcome: call.outcome,
                      fallbackSummary: call.summary,
                      fallbackHeadline: call.summaryHeadline,
                      fallbackResponse: call.borrowerResponse,
                    });
                    summaryText = demo.summary || summaryText;
                  } else {
                    const presented = await presentCallForLocale(call, locale);
                    summaryText =
                      presented.summary || call.failureReason || "—";
                  }
                  return { call, summaryText };
                }),
              )
            ).map(({ call, summaryText }) => (
              <Link
                key={call.id}
                href={`/borrowers/${call.borrowerId}`}
                className="block rounded-xl border border-ink-100 bg-white/70 p-3 transition hover:border-brand-200"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-semibold text-ink-900">{call.borrower.name}</p>
                  <Badge tone={call.isDemo ? "warn" : "info"}>
                    {callStatusLabels[call.status][locale]}
                  </Badge>
                </div>
                <p className="mt-1 line-clamp-2 text-sm text-ink-600">
                  {summaryText}
                </p>
                <p className="mt-2 text-xs text-ink-400">
                  {formatDate(call.createdAt, locale, true)}
                </p>
              </Link>
            ))}
          </div>
        </Card>

        <Card>
          <h2 className="font-display text-xl font-semibold text-ink-950">
            {t.dashboard.upcoming}
          </h2>
          <div className="mt-4 space-y-3">
            {upcoming.length === 0 && (
              <p className="text-sm text-ink-500">{t.dashboard.noUpcoming}</p>
            )}
            {upcoming.map((b) => (
              <Link
                key={b.id}
                href={`/borrowers/${b.id}`}
                className="flex items-center justify-between gap-3 rounded-xl border border-ink-100 bg-white/70 p-3"
              >
                <div>
                  <p className="font-semibold">{b.name}</p>
                  <p className="text-sm text-ink-500">
                    {borrowerStatusLabels[b.currentStatus][locale]}
                  </p>
                </div>
                <div className="text-end">
                  <p className="text-sm font-semibold">
                    {formatPkr(Number(b.outstandingAmount), locale)}
                  </p>
                  <p className="text-xs text-ink-500">
                    {formatDate(b.nextFollowUpAt, locale)}
                  </p>
                </div>
              </Link>
            ))}
          </div>
        </Card>
      </div>
    </div>
  );
}
