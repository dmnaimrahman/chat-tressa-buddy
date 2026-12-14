import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Slider } from "@/components/ui/slider";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import {
  EXCLUDED_FOLLOWUP_STATUSES,
  IDLE_DAY_CHIPS,
  LEAD_LABELS,
  LEAD_STATUSES,
  fmtDhaka,
  getIdleDayBounds,
  type IdleDayBucket,
  type LeadStatus,
} from "@/lib/msgflow";
import { toast } from "sonner";
import { AlertTriangle, CheckCircle2, ShieldOff, XCircle } from "lucide-react";
import { BarChart, Bar, XAxis, YAxis, ResponsiveContainer, Tooltip, Cell } from "recharts";

const MSG_TYPES = [
  { v: "24h_window", l: "24h Standard Window (Free)", d: "Send to customers who messaged within 24h. Promotional follow-ups allowed & 100% Meta-compliant." },
  { v: "ad_7d_window", l: "7-Day Ad Lead Window (Free, Meta Ads)", d: "Send promotional follow-ups up to 7 days to customers who messaged via Click-to-Messenger / Click-to-IG Ads." },
  { v: "marketing_optin", l: "Marketing Messages / Opt-In Notification", d: "Send to customers who tapped 'Notify Me' / Marketing Messages opt-in (15–30+ day follow-ups)." },
  { v: "tag_post_purchase", l: "Post Purchase Update (Ordered Only)", d: "STRICTLY for confirmed 'Ordered' customers (invoice/shipping/tracking). Non-ordered leads are auto-skipped." },
  { v: "tag_confirmed_event", l: "Confirmed Event Update (Tag)", d: "ONLY for confirmed event/booking updates. Promotional use violates Meta policy." },
];

const TIME_RANGES = [
  { v: "all", l: "All time" }, { v: "7d", l: "Last 7 days" }, { v: "15d", l: "Last 15 days" },
  { v: "1m", l: "Last 30 days" }, { v: "2m", l: "Last 2 months" }, { v: "3m", l: "Last 3 months" }, { v: "custom", l: "Custom range" },
];

function rangeStart(v: string, from?: string) {
  const now = Date.now();
  switch (v) {
    case "7d": return new Date(now - 7 * 86400000).toISOString();
    case "15d": return new Date(now - 15 * 86400000).toISOString();
    case "1m": return new Date(now - 30 * 86400000).toISOString();
    case "2m": return new Date(now - 60 * 86400000).toISOString();
    case "3m": return new Date(now - 90 * 86400000).toISOString();
    case "custom": return from || null;
    default: return null;
  }
}

const LEAD_HEX: Record<string, string> = {
  ordered: "#22c55e", potential: "#3b82f6", booked: "#f97316", not_potential: "#ef4444",
  intake: "#a855f7", qualified: "#6366f1", converted: "#10b981", inactive: "#9ca3af",
};

export default function CampaignBuilder({ open, onOpenChange, onCreated }: { open: boolean; onOpenChange: (b: boolean) => void; onCreated: () => void }) {
  const [step, setStep] = useState(1);
  const [name, setName] = useState("");
  const [message, setMessage] = useState("");
  const [msgType, setMsgType] = useState("24h_window");

  const [leadStatuses, setLeadStatuses] = useState<LeadStatus[]>([]);
  const [idleDayBucket, setIdleDayBucket] = useState<IdleDayBucket>("all");
  const [windowEligibility, setWindowEligibility] = useState<"all" | "24h_active" | "ad_7d_safe">("all");
  const [time, setTime] = useState("7d");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [excludeDays, setExcludeDays] = useState(30);

  const [scheduleNow, setScheduleNow] = useState(true);
  const [scheduledAt, setScheduledAt] = useState("");
  const [batchSize, setBatchSize] = useState(200);
  const [interval, setIntervalMin] = useState(60);
  const [delayMs, setDelayMs] = useState(80);
  const [dryRun, setDryRun] = useState(false);

  const [matchCount, setMatchCount] = useState(0);
  const [activeWindowCount, setActiveWindowCount] = useState(0);
  const [adWindowCount, setAdWindowCount] = useState(0);
  const [optedInCount, setOptedInCount] = useState(0);
  const [dncExcludedCount, setDncExcludedCount] = useState(0);
  const [organicGt24hCount, setOrganicGt24hCount] = useState(0);
  const [skippedRecent, setSkippedRecent] = useState(0);
  const [breakdown, setBreakdown] = useState<{ name: string; value: number; key: string }[]>([]);
  const [busy, setBusy] = useState(false);

  function reset() {
    setStep(1); setName(""); setMessage(""); setMsgType("24h_window");
    setLeadStatuses([]); setIdleDayBucket("all"); setWindowEligibility("all");
    setTime("7d"); setFrom(""); setTo(""); setExcludeDays(30);
    setScheduleNow(true); setScheduledAt(""); setBatchSize(200); setIntervalMin(60); setDelayMs(80); setDryRun(false);
  }

  // Recompute audience preview whenever step 2 inputs change
  useEffect(() => {
    if (!open || step < 2) return;
    let cancel = false;
    (async () => {
      let q = supabase
        .from("customers")
        .select("id, lead_status, do_not_contact, last_followup_at, window_expires_at, ad_window_expires_at, opted_in_otn, marketing_optin_token");
      if (leadStatuses.length) q = q.in("lead_status", leadStatuses);
      if (idleDayBucket !== "all") {
        const bounds = getIdleDayBounds(idleDayBucket);
        if (bounds.gte) q = q.gte("last_interaction", bounds.gte);
        if (bounds.lte) q = q.lte("last_interaction", bounds.lte);
      } else {
        const start = rangeStart(time, from);
        if (start) q = q.gte("last_interaction", start);
        if (time === "custom" && to) q = q.lte("last_interaction", to);
      }
      const { data } = await q.limit(50000);
      if (cancel) return;
      const rawMatched = data ?? [];
      const now = Date.now();
      const excludedStatusSet = new Set<string>(EXCLUDED_FOLLOWUP_STATUSES);

      // Count DNC / excluded leads automatically filtered out
      let dncOrExcluded = 0;
      const eligible = rawMatched.filter((m) => {
        if (m.do_not_contact) { dncOrExcluded++; return false; }
        if (msgType !== "tag_post_purchase" && excludedStatusSet.has(m.lead_status)) {
          dncOrExcluded++;
          return false;
        }
        if (msgType === "tag_post_purchase" && m.lead_status !== "ordered") {
          dncOrExcluded++;
          return false;
        }
        if (windowEligibility === "24h_active") {
          if (!m.window_expires_at || new Date(m.window_expires_at).getTime() <= now) return false;
        } else if (windowEligibility === "ad_7d_safe") {
          if (!m.ad_window_expires_at || new Date(m.ad_window_expires_at).getTime() <= now) return false;
        }
        return true;
      });

      let skipped = 0;
      if (excludeDays > 0 && eligible.length) {
        const since = new Date(Date.now() - excludeDays * 86400000).toISOString();
        const ids = eligible.map((m) => m.id);
        const { data: recent } = await supabase
          .from("campaign_recipients").select("customer_id").eq("status", "sent").gte("sent_at", since).in("customer_id", ids);
        const set = new Set((recent ?? []).map((r) => r.customer_id));
        skipped = eligible.filter((m) => set.has(m.id)).length;
      }

      const active24 = eligible.filter((m) => m.window_expires_at && new Date(m.window_expires_at).getTime() > now).length;
      const adSafe = eligible.filter((m) => (m.ad_window_expires_at && new Date(m.ad_window_expires_at).getTime() > now) || (m.window_expires_at && new Date(m.window_expires_at).getTime() > now)).length;
      const organicGt24 = eligible.filter((m) => {
        const has24 = !!m.window_expires_at && new Date(m.window_expires_at).getTime() > now;
        const hasAd = !!m.ad_window_expires_at && new Date(m.ad_window_expires_at).getTime() > now;
        return !has24 && !hasAd;
      }).length;

      setDncExcludedCount(dncOrExcluded);
      setMatchCount(eligible.length);
      setSkippedRecent(skipped);
      setActiveWindowCount(active24);
      setAdWindowCount(adSafe);
      setOrganicGt24hCount(organicGt24);
      setOptedInCount(eligible.filter((m) => m.opted_in_otn || !!m.marketing_optin_token).length);
      const counts: Record<string, number> = {};
      LEAD_STATUSES.forEach((k) => (counts[k] = 0));
      eligible.forEach((m) => { counts[m.lead_status] = (counts[m.lead_status] ?? 0) + 1; });
      setBreakdown(LEAD_STATUSES.map((k) => ({ key: k, name: LEAD_LABELS[k], value: counts[k] })).filter((b) => b.value > 0));
    })();
    return () => { cancel = true; };
  }, [open, step, leadStatuses, idleDayBucket, windowEligibility, time, from, to, excludeDays, msgType]);

  const charsLeft = 2000 - message.length;
  const reach = Math.max(0, matchCount - skippedRecent);
  const estBatches = batchSize > 0 ? Math.ceil(reach / batchSize) : 0;
  const estHours = (estBatches * interval) / 60;
  const finishAt = new Date(Date.now() + estBatches * interval * 60 * 1000);

  const compliance = useMemo(() => {
    const checks = [
      { label: "Campaign name set", ok: name.trim().length > 0 },
      { label: "Message content provided", ok: message.trim().length > 0 },
      { label: "At least 1 recipient", ok: reach > 0 },
      { label: "Duplicate protection enforced (DB constraint)", ok: true },
      { label: "Batch size and interval configured", ok: batchSize > 0 && interval > 0 },
    ];
    if (msgType === "24h_window") {
      checks.push({ label: `24h window compliance (${activeWindowCount} of ${matchCount} have an active window)`, ok: activeWindowCount > 0 });
    }
    if (msgType === "ad_7d_window") {
      checks.push({ label: `7-day Ad / 24h window compliance (${adWindowCount} of ${matchCount} eligible)`, ok: adWindowCount > 0 });
    }
    if (msgType === "otn" || msgType === "marketing_optin") {
      checks.push({ label: `Marketing / OTN opt-in compliance (${optedInCount} have opted in)`, ok: optedInCount > 0 });
    }
    return checks;
  }, [name, message, reach, batchSize, interval, msgType, activeWindowCount, adWindowCount, matchCount, optedInCount]);

  const allOk = compliance.every((c) => c.ok);

  async function saveDraft() {
    setBusy(true);
    const segment_config = {
      lead_statuses: leadStatuses,
      days_ago_bucket: idleDayBucket,
      window_eligibility: windowEligibility,
      time_range: time,
      date_from: from || null,
      date_to: to || null,
      exclude_received_days: excludeDays,
    };
    const { error } = await supabase.from("campaigns").insert({
      name, message_text: message, msg_type: msgType, segment_config,
      batch_size: batchSize, batch_interval_minutes: interval, delay_ms: delayMs,
      scheduled_at: scheduleNow ? null : scheduledAt, dry_run: dryRun, status: "draft",
    });
    setBusy(false);
    if (error) return toast.error(error.message);
    toast.success("Draft saved");
    onCreated(); onOpenChange(false); reset();
  }

  async function launch() {
    if (!allOk) return;
    setBusy(true);
    const segment_config = {
      lead_statuses: leadStatuses,
      days_ago_bucket: idleDayBucket,
      window_eligibility: windowEligibility,
      time_range: time,
      date_from: from || null,
      date_to: to || null,
      exclude_received_days: excludeDays,
    };
    const { data: created, error } = await supabase.from("campaigns").insert({
      name, message_text: message, msg_type: msgType, segment_config,
      batch_size: batchSize, batch_interval_minutes: interval, delay_ms: delayMs,
      scheduled_at: scheduleNow ? null : scheduledAt, dry_run: dryRun, status: "draft",
    }).select().single();
    if (error || !created) { setBusy(false); return toast.error(error?.message ?? "Failed"); }

    const { error: fnErr } = await supabase.functions.invoke("build-campaign-recipients", {
      body: { campaign_id: created.id },
    });
    setBusy(false);
    if (fnErr) return toast.error(fnErr.message);
    toast.success("Campaign launched — first batch will run within 5 minutes");
    onCreated(); onOpenChange(false); reset();
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { onOpenChange(o); if (!o) reset(); }}>
      <DialogContent className="max-w-3xl max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>New Campaign — Step {step} of 4</DialogTitle>
          <DialogDescription>
            {step === 1 && "Write your message and pick a delivery type."}
            {step === 2 && "Choose your audience."}
            {step === 3 && "Set sending schedule and batch limits."}
            {step === 4 && "Review and launch."}
          </DialogDescription>
        </DialogHeader>

        {step === 1 && (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label>Campaign name</Label>
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Eid Sale Announcement" />
            </div>
            <div className="space-y-1.5">
              <Label>Message ({charsLeft} chars left)</Label>
              <Textarea value={message} onChange={(e) => setMessage(e.target.value.slice(0, 2000))} rows={5} dir="auto" placeholder="Write your message in any language…" />
              {charsLeft < 200 && <div className="text-xs text-destructive">Approaching the 2000 character limit.</div>}
            </div>

            <div className="space-y-2">
              <Label>Message type</Label>
              <RadioGroup value={msgType} onValueChange={setMsgType} className="space-y-2">
                {MSG_TYPES.map((t) => (
                  <label key={t.v} className="flex items-start gap-2 p-3 border rounded-lg cursor-pointer hover:bg-muted/40">
                    <RadioGroupItem value={t.v} className="mt-0.5" />
                    <div>
                      <div className="font-medium text-sm">{t.l}</div>
                      <div className="text-xs text-muted-foreground">{t.d}</div>
                    </div>
                  </label>
                ))}
              </RadioGroup>
              {(msgType === "tag_post_purchase" || msgType === "tag_confirmed_event") && (
                <div className="rounded-md border border-status-failed/40 bg-status-failed/10 text-status-failed p-3 text-sm flex gap-2">
                  <AlertTriangle className="h-4 w-4 mt-0.5 flex-shrink-0" />
                  <div>Facebook policy only allows this tag for actual {msgType === "tag_post_purchase" ? "order" : "event"} updates. Using it for promotions may result in your Page being restricted.</div>
                </div>
              )}
            </div>

            <div>
              <Label className="text-xs">Live preview</Label>
              <div className="mt-1 bg-secondary p-4 rounded-xl">
                <div className="max-w-xs bg-primary text-primary-foreground rounded-2xl px-4 py-2.5 text-sm whitespace-pre-wrap">
                  {message || "Your message will appear here…"}
                </div>
              </div>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="space-y-4">
            {/* Idle Day Filter Chips */}
            <div className="space-y-1.5">
              <Label>Idle Day Filter (Follow-Up Bucket)</Label>
              <div className="flex flex-wrap gap-1.5">
                {IDLE_DAY_CHIPS.map((chip) => (
                  <Button
                    key={chip.v}
                    type="button"
                    size="sm"
                    variant={idleDayBucket === chip.v ? "default" : "outline"}
                    className="h-7 px-2.5 text-xs"
                    title={chip.hint}
                    onClick={() => setIdleDayBucket(chip.v)}
                  >
                    {chip.l}
                    {chip.hint && <span className="ml-1 opacity-70 text-[10px]">({chip.hint})</span>}
                  </Button>
                ))}
              </div>
              {(idleDayBucket === "day_2" || idleDayBucket === "day_4" || idleDayBucket === "day_5_6") && msgType === "24h_window" && (
                <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-xs text-amber-700 dark:text-amber-300 flex items-center justify-between gap-2">
                  <span>Day 2–6 follow-ups require the 7-Day Ad Window to auto-send safely under Meta 2026 policy.</span>
                  <Button type="button" size="sm" variant="outline" className="h-6 text-[11px]" onClick={() => setMsgType("ad_7d_window")}>
                    Switch to 7d Ad Window
                  </Button>
                </div>
              )}
            </div>

            {/* Window Eligibility Chips */}
            <div className="space-y-1.5">
              <Label>Window Eligibility</Label>
              <div className="flex flex-wrap items-center gap-1.5">
                {([
                  { v: "all", l: "All Eligible" },
                  { v: "24h_active", l: "24h Active" },
                  { v: "ad_7d_safe", l: "7d Ad Window (Auto-Safe)" },
                ] as const).map((chip) => (
                  <Button
                    key={chip.v}
                    type="button"
                    size="sm"
                    variant={windowEligibility === chip.v ? "default" : "outline"}
                    className="h-7 px-2.5 text-xs"
                    onClick={() => setWindowEligibility(chip.v)}
                  >
                    {chip.l}
                  </Button>
                ))}
                <Badge variant="outline" className="text-xs border-destructive/40 text-destructive bg-destructive/5 gap-1 h-7">
                  <ShieldOff className="h-3 w-3" />
                  Opted Out / DNC &amp; Excluded: {dncExcludedCount} auto-excluded
                </Badge>
              </div>
            </div>

            <div>
              <Label>Lead statuses</Label>
              <div className="grid grid-cols-2 gap-2 mt-1.5">
                {LEAD_STATUSES.map((s) => {
                  const hardExcluded = msgType !== "tag_post_purchase" && (EXCLUDED_FOLLOWUP_STATUSES as readonly string[]).includes(s);
                  return (
                    <label key={s} className={`flex items-center justify-between gap-2 p-2 border rounded-md text-sm ${hardExcluded ? "opacity-50 cursor-not-allowed bg-muted/40" : "cursor-pointer"}`}>
                      <div className="flex items-center gap-2">
                        <Checkbox
                          disabled={hardExcluded}
                          checked={!hardExcluded && leadStatuses.includes(s)}
                          onCheckedChange={(v) => setLeadStatuses(v ? [...leadStatuses, s] : leadStatuses.filter((x) => x !== s))}
                        />
                        <span>{LEAD_LABELS[s]}</span>
                      </div>
                      {hardExcluded && <span className="text-[10px] text-muted-foreground">Auto-excluded</span>}
                    </label>
                  );
                })}
              </div>
              <div className="text-xs text-muted-foreground mt-1">Empty = include all eligible statuses (Ordered, Converted, Not Interested &amp; DNC are always excluded from follow-ups).</div>
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <Label>Last interaction {idleDayBucket !== "all" ? "(overridden by Idle Day Filter)" : ""}</Label>
                <Select value={time} onValueChange={setTime} disabled={idleDayBucket !== "all"}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{TIME_RANGES.map((r) => <SelectItem key={r.v} value={r.v}>{r.l}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div>
                <Label>Exclude received in last (days)</Label>
                <Input type="number" min={0} value={excludeDays} onChange={(e) => setExcludeDays(Number(e.target.value || 0))} />
              </div>
              {idleDayBucket === "all" && time === "custom" && (
                <>
                  <div><Label>From</Label><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
                  <div><Label>To</Label><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></div>
                </>
              )}
            </div>

            <div className="rounded-lg border p-3 bg-muted/30 text-sm space-y-1">
              <div><span className="font-semibold">{matchCount}</span> eligible customers match • <span className="text-muted-foreground">{skippedRecent} will be skipped (already received a campaign)</span></div>
              {msgType === "24h_window" && <div className="text-xs text-muted-foreground">Only <b>{activeWindowCount}</b> of {matchCount} have an active 24h window. Others will be auto-skipped.</div>}
              {msgType === "ad_7d_window" && <div className="text-xs text-muted-foreground"><b>{adWindowCount}</b> of {matchCount} are inside the 7-day Click-to-Messenger/IG Ad window or 24h window. {organicGt24hCount > 0 && <span className="text-amber-600 dark:text-amber-400">({organicGt24hCount} organic &gt;24h will be skipped: manual follow-up only)</span>}</div>}
              {(msgType === "otn" || msgType === "marketing_optin") && <div className="text-xs text-muted-foreground"><b>{optedInCount}</b> of {matchCount} have opted in to notifications.</div>}
            </div>

            {breakdown.length > 0 && (
              <div className="h-40">
                <ResponsiveContainer>
                  <BarChart data={breakdown}>
                    <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                    <YAxis tick={{ fontSize: 10 }} />
                    <Tooltip />
                    <Bar dataKey="value">{breakdown.map((b) => <Cell key={b.key} fill={LEAD_HEX[b.key]} />)}</Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
        )}

        {step === 3 && (
          <div className="space-y-5">
            <div>
              <Label>Send time</Label>
              <RadioGroup value={scheduleNow ? "now" : "later"} onValueChange={(v) => setScheduleNow(v === "now")} className="flex gap-4 mt-1">
                <label className="flex items-center gap-2"><RadioGroupItem value="now" /> Send now</label>
                <label className="flex items-center gap-2"><RadioGroupItem value="later" /> Schedule for later</label>
              </RadioGroup>
              {!scheduleNow && (
                <div className="mt-2 max-w-xs">
                  <Input type="datetime-local" value={scheduledAt} onChange={(e) => setScheduledAt(e.target.value)} />
                  <div className="text-xs text-muted-foreground mt-1">Times are in your local timezone; cron runs against UTC.</div>
                </div>
              )}
            </div>

            <div>
              <Label>Batch size: <b>{batchSize}</b></Label>
              <Slider value={[batchSize]} onValueChange={(v) => setBatchSize(v[0])} min={50} max={500} step={50} />
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <Label>Batch interval</Label>
                <Select value={String(interval)} onValueChange={(v) => setIntervalMin(Number(v))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="30">30 minutes</SelectItem>
                    <SelectItem value="60">1 hour</SelectItem>
                    <SelectItem value="120">2 hours</SelectItem>
                    <SelectItem value="240">4 hours</SelectItem>
                    <SelectItem value="360">6 hours</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>Delay between messages</Label>
                <Select value={String(delayMs)} onValueChange={(v) => setDelayMs(Number(v))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="50">50 ms</SelectItem>
                    <SelectItem value="80">80 ms</SelectItem>
                    <SelectItem value="100">100 ms</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="rounded-lg border p-3 text-sm bg-muted/30">
              Estimated to complete in ~{estHours.toFixed(1)} hours • finishing around {fmtDhaka(finishAt.toISOString(), "dd MMM, hh:mm a")}
            </div>

            <label className="flex items-center justify-between p-3 border rounded-lg">
              <div>
                <div className="font-medium text-sm">Dry Run</div>
                <div className="text-xs text-muted-foreground">Simulate the campaign without sending real messages.</div>
              </div>
              <Switch checked={dryRun} onCheckedChange={setDryRun} />
            </label>
          </div>
        )}

        {step === 4 && (
          <div className="space-y-4">
            <div className="border rounded-lg p-4 space-y-2 text-sm">
              <div className="flex justify-between"><span className="text-muted-foreground">Name</span><span className="font-medium">{name}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Type</span><span>{MSG_TYPES.find((t) => t.v === msgType)?.l}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Audience</span><span>{reach} recipients</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Schedule</span><span>{scheduleNow ? "Send now" : fmtDhaka(scheduledAt)}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Batches</span><span>{estBatches} of {batchSize} every {interval}m</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Mode</span><span>{dryRun ? <Badge variant="secondary">Dry Run</Badge> : <Badge>Live</Badge>}</span></div>
            </div>

            <div className="border rounded-lg p-4 space-y-2">
              <div className="font-medium text-sm mb-2">Compliance</div>
              {compliance.map((c, i) => (
                <div key={i} className={`flex items-center gap-2 text-sm ${c.ok ? "text-status-running" : "text-destructive"}`}>
                  {c.ok ? <CheckCircle2 className="h-4 w-4" /> : <XCircle className="h-4 w-4" />}
                  {c.label}
                </div>
              ))}
            </div>
          </div>
        )}

        <DialogFooter className="gap-2 sm:justify-between">
          <Button variant="outline" onClick={saveDraft} disabled={busy || !name || !message}>Save as Draft</Button>
          <div className="flex gap-2">
            {step > 1 && <Button variant="outline" onClick={() => setStep(step - 1)}>Back</Button>}
            {step < 4 && <Button onClick={() => setStep(step + 1)} disabled={step === 1 && (!name || !message)}>Next</Button>}
            {step === 4 && <Button onClick={launch} disabled={!allOk || busy}>{busy ? "Launching…" : "Launch Campaign"}</Button>}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
