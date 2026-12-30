"use client";

// Admin → Insights → Leads (SPA-610): the people who came in through the
// marketing site in the date range, how far each got (assessment, call,
// proposal, signed, portal account) and when. Data and rules:
// lib/admin-leads.ts. Not filtered by customer: a lead has no portal client
// until it signs up.
//
// Where a lead came from (UTM tags, Meta ads) isn't recorded yet; "Via" says
// only whether it took the assessment.
import { Fragment, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, ClipboardCheck, Filter, Handshake, Mail, Search, UserPlus, Users, X } from "lucide-react";
import { toast } from "sonner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { LoadingDataPanel } from "@/components/loader";
import { CARD, CARD_TITLE, DARK_BUTTON, ROW_HOVER, Empty, Kpi, InvalidRangeMessage, ShareRow } from "@/components/admin/dashboard-parts";
import {
  STEPS,
  buildLeads,
  fetchAdminLeads,
  funnel,
  setLeadCadence,
  type CadenceStatus,
  type Lead,
  type StepId,
} from "@/lib/admin-leads";
import { supabase } from "@/lib/supabase-client";
import { cn } from "@/lib/utils";

const LEADS_PAGE = 25;
const STEP_COLOR = "hsl(var(--primary))";
const STEP_LABEL = new Map(STEPS.map((s) => [s.id, s.label]));

const day = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "—";
// A timeline date: with the time when it's a timestamp; as saved otherwise
// (a call's picked date and time are free text).
const when = (at: string | null) => {
  if (!at) return "No date";
  const t = Date.parse(at);
  return Number.isNaN(t)
    ? at
    : new Date(t).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
};
const pct = (share: number) => `${Math.round(share * 100)}%`;

export function LeadsPanel({ from, to, valid }: Readonly<{ from: string; to: string; valid: boolean }>) {
  const { data, isLoading, error } = useQuery({
    queryKey: ["admin-leads", from, to],
    queryFn: async () => {
      const { data: auth } = await supabase.auth.getSession();
      return fetchAdminLeads(from, to, auth.session?.access_token ?? "");
    },
    enabled: valid,
  });

  const leads = useMemo(() => (data ? buildLeads(data) : []), [data]);
  const steps = useMemo(() => funnel(leads), [leads]);
  // Picked from the funnel: only the leads that reached that step.
  const [step, setStep] = useState<StepId | null>(null);
  const shown = step ? leads.filter((l) => l.steps[step]) : leads;
  const count = (id: StepId) => steps.find((s) => s.id === id)!;

  if (!valid) return <InvalidRangeMessage />;
  if (isLoading) return <LoadingDataPanel />;
  if (error) return <p className="smalltext text-destructive px-4 sm:px-0">{(error as Error).message}</p>;

  return (
    <>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Kpi icon={Users} label="Leads" value={String(leads.length)} hint="Created in the range" />
        <Kpi
          icon={ClipboardCheck}
          label="Took the assessment"
          value={String(count("assessed").count)}
          hint={`${pct(count("assessed").share)} of the leads`}
        />
        <Kpi
          icon={Handshake}
          label="Got a proposal"
          value={String(count("proposal").count)}
          hint={`${count("signed").count} signed`}
        />
        <Kpi
          icon={UserPlus}
          label="Became clients"
          value={String(count("account").count)}
          hint={`${pct(count("account").share)} of the leads`}
        />
      </div>

      {data?.truncated && (
        <p className="smalltext text-amber-400 px-4 sm:px-0">Only the most recent leads are shown: narrow the dates to see them all.</p>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <Card className={CARD}>
          <CardHeader>
            <CardTitle className={CARD_TITLE}>
              <Filter className="h-4 w-4 text-primary" />
              Funnel
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {leads.length === 0 ? (
              <Empty>No leads in this range</Empty>
            ) : (
              <>
                {steps.map((s) => (
                  <ShareRow
                    key={s.id}
                    color={STEP_COLOR}
                    name={s.label}
                    value={String(s.count)}
                    share={s.share}
                    active={step === s.id}
                    onClick={s.id === "lead" ? undefined : () => setStep(step === s.id ? null : s.id)}
                  />
                ))}
                <p className="pt-2 text-xs text-muted-foreground">
                  Each step as a share of all the leads. Pick one to list only the leads that reached it. Where leads came
                  from (UTM tags, Meta ads) isn&apos;t recorded yet.
                </p>
              </>
            )}
          </CardContent>
        </Card>

        <LeadsCard leads={shown} step={step} onClearStep={() => setStep(null)} />
      </div>
    </>
  );
}

function LeadsCard({
  leads,
  step,
  onClearStep,
}: Readonly<{ leads: Lead[]; step: StepId | null; onClearStep: () => void }>) {
  const [shownCount, setShownCount] = useState(LEADS_PAGE);
  const [open, setOpen] = useState<string | null>(null);
  // Matches the name, email or company, case ignored.
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const matching = q
    ? leads.filter((l) => [l.name, l.email, l.company].some((v) => v?.toLowerCase().includes(q)))
    : leads;

  return (
    <Card className={cn(CARD, "lg:col-span-2")}>
      <CardHeader>
        <CardTitle className={cn(CARD_TITLE, "flex-wrap")}>
          <Users className="h-4 w-4 text-primary" />
          Leads
          <span className="smalltext font-normal text-muted-foreground">
            ({q ? `${matching.length} of ${leads.length}` : leads.length})
          </span>
          {step && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="smalltext h-7 font-normal text-muted-foreground hover:text-foreground"
              onClick={onClearStep}
            >
              <X className="h-3.5 w-3.5 mr-1" /> {STEP_LABEL.get(step)}
            </Button>
          )}
          {leads.length > 0 && (
            <div className="relative ml-auto w-full sm:w-56">
              <Search className="absolute left-2.5 top-1/2 z-10 -translate-y-1/2 h-3.5 w-3.5 text-field-placeholder pointer-events-none" />
              <Input
                type="text"
                aria-label="Search leads by name, email or company"
                placeholder="Search by name, email..."
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setShownCount(LEADS_PAGE);
                }}
                className="h-7 pl-8 border-surface-raised smalltext font-normal shadow-none"
              />
            </div>
          )}
        </CardTitle>
      </CardHeader>
      <CardContent>
        {leads.length === 0 ? (
          <Empty>No leads in this range</Empty>
        ) : matching.length === 0 ? (
          <Empty>No leads match "{query.trim()}"</Empty>
        ) : (
          <>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-8" />
                    <TableHead>Lead</TableHead>
                    <TableHead>Company</TableHead>
                    <TableHead>Via</TableHead>
                    <TableHead>Budget</TableHead>
                    <TableHead>Furthest step</TableHead>
                    <TableHead>Emails</TableHead>
                    <TableHead>Created</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {matching.slice(0, shownCount).map((l) => {
                    const isOpen = open === l.id;
                    const toggle = () => setOpen(isOpen ? null : l.id);
                    return (
                      <Fragment key={l.id}>
                        <TableRow
                          className={cn("smalltext cursor-pointer", ROW_HOVER)}
                          onClick={toggle}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              toggle();
                            }
                          }}
                          tabIndex={0}
                          aria-expanded={isOpen}
                        >
                          <TableCell className="text-muted-foreground">
                            {isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                          </TableCell>
                          <TableCell className="max-w-[16rem]">
                            <p className="truncate text-foreground">{l.name}</p>
                            {l.email && l.email !== l.name && (
                              <p className="truncate text-xs text-muted-foreground">{l.email}</p>
                            )}
                          </TableCell>
                          <TableCell className="text-muted-foreground max-w-[10rem] truncate">{l.company || "—"}</TableCell>
                          <TableCell className="whitespace-nowrap text-muted-foreground">{l.via}</TableCell>
                          <TableCell className="whitespace-nowrap text-muted-foreground tabular-nums">{l.budget ?? "—"}</TableCell>
                          <TableCell className="whitespace-nowrap">
                            {STEP_LABEL.get(l.furthest)}
                            {l.account && <span className="text-muted-foreground"> · {l.account}</span>}
                          </TableCell>
                          <TableCell className="whitespace-nowrap text-muted-foreground">{cadenceSummary(l)}</TableCell>
                          <TableCell className="whitespace-nowrap text-muted-foreground">{day(l.createdAt)}</TableCell>
                        </TableRow>
                        {isOpen && (
                          <TableRow className="hover:bg-transparent">
                            <TableCell />
                            <TableCell colSpan={7}>
                              <div className="grid gap-6 md:grid-cols-2">
                                <Timeline lead={l} />
                                <CadencePanel lead={l} />
                              </div>
                            </TableCell>
                          </TableRow>
                        )}
                      </Fragment>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
            {matching.length > shownCount && (
              <div className="flex justify-center mt-3">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className={cn("smalltext", DARK_BUTTON)}
                  onClick={() => setShownCount((n) => n + LEADS_PAGE)}
                >
                  Show more
                </Button>
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

// One lead's steps, oldest first.
function Timeline({ lead }: Readonly<{ lead: Lead }>) {
  return (
    <ol className="relative ml-1 space-y-3 border-l border-surface-line py-1 pl-4">
      {lead.events.map((e) => (
        <li key={`${e.label}-${e.at ?? ""}`} className="smalltext">
          <span className="absolute -left-[5px] mt-1.5 h-2.5 w-2.5 rounded-full bg-primary" aria-hidden="true" />
          <p className="text-foreground">
            {e.label}
            {e.detail && <span className="text-muted-foreground"> · {e.detail}</span>}
          </p>
          <p className="text-xs text-muted-foreground">{when(e.at)}</p>
        </li>
      ))}
    </ol>
  );
}

// SPA-783: the follow-up emails, in the leads table ("2 of 5", "Stopped").
const CADENCE_LABEL: Record<CadenceStatus, string> = {
  active: "Active",
  stopped: "Stopped",
  booked: "Booked a call",
  off: "Not in the cadence",
  done: "All sent",
};

function cadenceSummary(l: Lead): string {
  const { status, sentCount, steps } = l.cadence;
  if (status === "off") return "—";
  if (status === "active") return `${sentCount} of ${steps.length}`;
  return `${CADENCE_LABEL[status]}${sentCount ? ` · ${sentCount} sent` : ""}`;
}

// Where one email is. An unsent one only goes out while the cadence is active.
function emailState({ status, at }: Lead["cadence"]["steps"][number], active: boolean): string {
  if (status === "sent") return when(at);
  if (!status || !active) return "Not sent";
  return `${status === "approved" ? "Approved" : "Needs approval"} · ${when(at)}`;
}

// The lead's follow-up emails, which went out and when, and the button to stop
// them (or start again). Stopping applies to every lead with the same email.
// They're reviewed in the card above (followups-card.tsx).
function CadencePanel({ lead }: Readonly<{ lead: Lead }>) {
  const queryClient = useQueryClient();
  const { status, steps, stoppedAt, stoppedBy } = lead.cadence;
  const mutation = useMutation({
    mutationFn: async (stop: boolean) => {
      const { data: auth } = await supabase.auth.getSession();
      await setLeadCadence(lead.id, stop, auth.session?.access_token ?? "");
    },
    onSuccess: (_data, stop) => {
      toast.success(stop ? "Email cadence stopped" : "Email cadence resumed");
      void queryClient.invalidateQueries({ queryKey: ["admin-leads"] });
      void queryClient.invalidateQueries({ queryKey: ["admin-followups"] });
    },
    onError: (err) => toast.error((err as Error).message),
  });
  let stoppedNote: string | null = null;
  if (status === "stopped") {
    const by = stoppedBy === "unsubscribed" ? "Unsubscribed" : `Stopped by ${stoppedBy ?? "an admin"}`;
    stoppedNote = `${by} · ${when(stoppedAt)}`;
  }

  return (
    <section aria-label="Email cadence" className="smalltext space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Mail className="h-4 w-4 text-primary" aria-hidden="true" />
        <span className="font-medium text-foreground">Email cadence</span>
        <span className="text-muted-foreground">· {CADENCE_LABEL[status]}</span>
        {/* Unsubscribed by the lead: never resumed (CAN-SPAM, CASL). */}
        {(status === "active" || (status === "stopped" && stoppedBy !== "unsubscribed")) && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className={cn("smalltext ml-auto h-7", DARK_BUTTON)}
            disabled={mutation.isPending}
            onClick={(e) => {
              e.stopPropagation();
              mutation.mutate(status === "active");
            }}
          >
            {status === "active" ? "Stop emails" : "Resume emails"}
          </Button>
        )}
      </div>
      {stoppedNote && <p className="text-xs text-muted-foreground">{stoppedNote}</p>}
      {status === "off" ? (
        <p className="text-xs text-muted-foreground">This lead came in before the cadence started.</p>
      ) : (
        <ul className="space-y-1">
          {steps.map((s) => (
            <li key={s.step} className="flex items-baseline gap-2">
              <span className="w-4 shrink-0 text-muted-foreground">{s.step}</span>
              <span className={s.status === "sent" ? "text-foreground" : "text-muted-foreground"}>{s.label}</span>
              <span className="ml-auto whitespace-nowrap text-xs text-muted-foreground">{emailState(s, status === "active")}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
