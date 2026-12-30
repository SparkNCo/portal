"use client";

// Admin → Insights → Leads (SPA-783): the follow-up emails waiting to go out,
// one per lead, the next one first. The AI writes them; none is sent until an
// admin approves it here. The text and the time can change; the links are
// added when it's sent. Server: supabase/functions/lead/adminFollowups.ts.
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, Mail } from "lucide-react";
import { toast } from "sonner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { CARD, CARD_TITLE, DARK_BUTTON, Empty, ROW_HOVER } from "@/components/admin/dashboard-parts";
import { changeFollowup, fetchFollowups, leadName, type Followup, type FollowupAction } from "@/lib/admin-leads";
import { supabase } from "@/lib/supabase-client";
import { cn } from "@/lib/utils";

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

// A datetime-local input's value, in the browser's time zone.
const toLocalInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

const accessToken = async () => (await supabase.auth.getSession()).data.session?.access_token ?? "";

const DONE: Record<FollowupAction, string> = { save: "Changes saved", approve: "Email approved", send_now: "Email sent" };

export function FollowupsCard() {
  const [open, setOpen] = useState<string | null>(null);
  const { data, isLoading, error } = useQuery({
    queryKey: ["admin-followups"],
    queryFn: async () => fetchFollowups(await accessToken()),
  });
  const followups = data?.followups ?? [];
  const toReview = followups.filter((f) => f.status === "pending").length;

  return (
    <Card className={CARD}>
      <CardHeader>
        <CardTitle className={cn(CARD_TITLE, "flex-wrap")}>
          <Mail className="h-4 w-4 text-primary" />
          Follow-up emails
          {data && <span className="smalltext font-normal text-muted-foreground">({toReview} to approve)</span>}
        </CardTitle>
        {data?.testMode && (
          <p className="text-xs text-muted-foreground">Test mode: only leads with a team email get these.</p>
        )}
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <p className="smalltext text-muted-foreground">Loading…</p>
        ) : error ? (
          <p className="smalltext text-destructive">{(error as Error).message}</p>
        ) : followups.length === 0 ? (
          <Empty>No emails waiting</Empty>
        ) : (
          <ul className="divide-y divide-surface-line">
            {followups.map((f) => {
              const isOpen = open === f.id;
              return (
                <li key={f.id}>
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => setOpen(isOpen ? null : f.id)}
                    className={cn("flex w-full items-center gap-3 px-2 py-2.5 text-left smalltext", ROW_HOVER)}
                  >
                    {isOpen ? (
                      <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
                    ) : (
                      <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-foreground">
                        {leadName(f.lead)}
                        <span className="text-muted-foreground"> · Email {f.step}</span>
                      </span>
                      <span className="block truncate text-xs text-muted-foreground">{f.subject}</span>
                    </span>
                    <FollowupState followup={f} />
                  </button>
                  {/* A new key after each save: the form starts again from what was saved. */}
                  {isOpen && <FollowupForm key={f.updated_at} followup={f} />}
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function FollowupState({ followup: f }: Readonly<{ followup: Followup }>) {
  const late = f.status === "pending" && Date.parse(f.scheduled_at) <= Date.now();
  return (
    <span className="shrink-0 text-right">
      <span className={cn("block", f.status === "approved" ? "text-foreground" : "text-primary")}>
        {f.status === "approved" ? "Approved" : "Needs approval"}
      </span>
      <span className="block text-xs text-muted-foreground">
        {when(f.scheduled_at)}
        {late && " · not sent"}
      </span>
    </span>
  );
}

function FollowupForm({ followup: f }: Readonly<{ followup: Followup }>) {
  const queryClient = useQueryClient();
  const savedTime = toLocalInput(new Date(f.scheduled_at));
  const [subject, setSubject] = useState(f.subject);
  const [body, setBody] = useState(f.body);
  const [time, setTime] = useState(savedTime);
  const [confirming, setConfirming] = useState(false);

  const newTime = time !== savedTime;
  const changed = newTime || subject !== f.subject || body !== f.body;
  const inFuture = !!time && new Date(time).getTime() > Date.now();
  const empty = !subject.trim() || !body.trim();
  // An unchanged time may have passed; a new one can't be in the past.
  const badTime = newTime && !inFuture;

  const mutation = useMutation({
    mutationFn: async (action: FollowupAction) =>
      changeFollowup(
        {
          id: f.id,
          action,
          subject,
          body,
          ...(newTime && action !== "send_now" && { scheduled_at: new Date(time).toISOString() }),
        },
        await accessToken(),
      ),
    onSuccess: (_data, action) => toast.success(DONE[action]),
    onError: (err) => toast.error((err as Error).message),
    // Also after an error: a failed send changes the email's state.
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-followups"] });
      void queryClient.invalidateQueries({ queryKey: ["admin-leads"] });
    },
  });
  const busy = mutation.isPending;
  const isSource = f.resource?.kind === "benchmarks";

  return (
    <div className="space-y-4 px-2 pb-5 pt-2 sm:pl-9">
      <p className="text-xs text-muted-foreground">
        To {f.lead.email}
        {f.lead.company && ` · ${f.lead.company}`}
        {f.about && ` · ${f.about}`}
      </p>
      {f.send_error && <p className="smalltext text-destructive">Couldn&apos;t send it: {f.send_error}</p>}
      {f.note && <p className="smalltext text-amber-400">{f.note}</p>}

      <div className="space-y-1.5">
        <Label htmlFor={`subject-${f.id}`} className="smalltext">Subject</Label>
        <Input id={`subject-${f.id}`} value={subject} disabled={busy} onChange={(e) => setSubject(e.target.value)} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`body-${f.id}`} className="smalltext">Email</Label>
        <Textarea id={`body-${f.id}`} rows={12} value={body} disabled={busy} onChange={(e) => setBody(e.target.value)} />
        <p className="text-xs text-muted-foreground">
          Added after the text:{" "}
          {f.resource && !isSource && (
            <>
              link to{" "}
              <a href={f.resource.url} target="_blank" rel="noreferrer" className="text-foreground underline">
                {f.resource.title}
              </a>
              ,{" "}
            </>
          )}
          {f.booking_link && "“Book a call” button, "}
          Kabir&apos;s signature and the unsubscribe link.
        </p>
        {f.resource && isSource && (
          <p className="text-xs text-muted-foreground">
            Check the figure at its source (this link isn&apos;t in the email):{" "}
            <a href={f.resource.url} target="_blank" rel="noreferrer" className="text-foreground underline">
              {f.resource.title}
            </a>
          </p>
        )}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`time-${f.id}`} className="smalltext">Send on (your time)</Label>
        <Input
          id={`time-${f.id}`}
          type="datetime-local"
          className="sm:w-60"
          min={toLocalInput(new Date())}
          value={time}
          disabled={busy}
          onChange={(e) => setTime(e.target.value)}
        />
        {badTime ? (
          <p className="text-xs text-destructive">Pick a time in the future.</p>
        ) : (
          f.status === "pending" &&
          !inFuture && (
            <p className="text-xs text-amber-400">Its time passed without approval: pick a new one, or send it now.</p>
          )
        )}
      </div>

      <div className="flex flex-wrap gap-2">
        {f.status === "pending" && (
          <Button type="button" size="sm" className="smalltext" disabled={busy || empty || !inFuture} onClick={() => mutation.mutate("approve")}>
            Approve
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className={cn("smalltext", DARK_BUTTON)}
          disabled={busy || empty || badTime || !changed}
          onClick={() => mutation.mutate("save")}
        >
          Save changes
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className={cn("smalltext", DARK_BUTTON)}
          disabled={busy || empty}
          onClick={() => setConfirming(true)}
        >
          Send now
        </Button>
      </div>

      <ConfirmDialog
        open={confirming}
        title="Send this email now?"
        description={
          <>
            “{subject}” goes out to <span className="font-medium text-foreground">{f.lead.email}</span> right away. This
            can&apos;t be undone.
          </>
        }
        confirmLabel="Send now"
        onCancel={() => setConfirming(false)}
        onConfirm={() => {
          setConfirming(false);
          mutation.mutate("send_now");
        }}
      />
    </div>
  );
}
