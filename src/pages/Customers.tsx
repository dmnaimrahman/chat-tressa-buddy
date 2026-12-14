import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import {
  LEAD_COLORS,
  LEAD_LABELS,
  LEAD_STATUSES,
  IDLE_DAY_CHIPS,
  WINDOW_ELIGIBILITY_CHIPS,
  getIdleDayBounds,
  downloadCsv,
  fmtDhaka,
  maskPsid,
  relTime,
  type LeadStatus,
  type IdleDayBucket,
  type WindowEligibilityFilter,
} from "@/lib/msgflow";
import { toast } from "sonner";
import { Upload, Download, Filter, X, RefreshCw, Sparkles, MessageSquare, BellRing, ShieldOff, ShieldCheck, PauseCircle, PlayCircle } from "lucide-react";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import Papa from "papaparse";
import PageNav from "@/components/PageNav";

const TIME_RANGES = [
  { v: "all", l: "All time" },
  { v: "today", l: "Today" },
  { v: "7d", l: "Last 7 days" },
  { v: "15d", l: "Last 15 days" },
  { v: "1m", l: "Last 30 days" },
  { v: "2m", l: "Last 2 months" },
  { v: "3m", l: "Last 3 months" },
  { v: "custom", l: "Custom range" },
];

function rangeStart(v: string) {
  const now = Date.now();
  switch (v) {
    case "today": return new Date(now - 86400000).toISOString();
    case "7d": return new Date(now - 7 * 86400000).toISOString();
    case "15d": return new Date(now - 15 * 86400000).toISOString();
    case "1m": return new Date(now - 30 * 86400000).toISOString();
    case "2m": return new Date(now - 60 * 86400000).toISOString();
    case "3m": return new Date(now - 90 * 86400000).toISOString();
    default: return null;
  }
}

export default function Customers() {
  const [searchParams] = useSearchParams();
  const initStatus = searchParams.get("status");
  const [statuses, setStatuses] = useState<LeadStatus[]>(
    initStatus && (LEAD_STATUSES as readonly string[]).includes(initStatus) ? [initStatus as LeadStatus] : []
  );
  const [time, setTime] = useState("all");
  const [customFrom, setCustomFrom] = useState<string>("");
  const [customTo, setCustomTo] = useState<string>("");
  const [windowFilter, setWindowFilter] = useState<"all" | "active" | "expired">("all");
  const [idleDayFilter, setIdleDayFilter] = useState<IdleDayBucket>("all");
  const [eligibilityFilter, setEligibilityFilter] = useState<WindowEligibilityFilter>("all");
  const [otnFilter, setOtnFilter] = useState<"all" | "yes" | "no">("all");
  const [platformFilter, setPlatformFilter] = useState<"all" | "facebook" | "instagram">("all");
  const [pageSize, setPageSize] = useState(25);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(0);
  const [total, setTotal] = useState<number>(0);
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [allFilteredSelected, setAllFilteredSelected] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [bulkMsgOpen, setBulkMsgOpen] = useState(false);
  const [bulkMsgText, setBulkMsgText] = useState("");
  const [bulkCampaignName, setBulkCampaignName] = useState("");
  const [bulkTestMode, setBulkTestMode] = useState(false);
  const [otnReqOpen, setOtnReqOpen] = useState(false);
  const [otnReqTitle, setOtnReqTitle] = useState("Get notified about new offers & updates");
  const [otnReqEligible, setOtnReqEligible] = useState<number | null>(null);
  const [otnReqSubmitting, setOtnReqSubmitting] = useState(false);
  const [otnReqTestMode, setOtnReqTestMode] = useState(false);
  // Reach-expired (outside 24h) state
  const [expiredOpen, setExpiredOpen] = useState(false);
  const [expiredPolicy, setExpiredPolicy] = useState<"otn" | "tag_post_purchase" | "tag_confirmed_event">("otn");
  const [expiredText, setExpiredText] = useState("");
  const [expiredAck, setExpiredAck] = useState(false);
  const [expiredEligible, setExpiredEligible] = useState<number | null>(null);
  const [expiredSubmitting, setExpiredSubmitting] = useState(false);
  const [expiredTestMode, setExpiredTestMode] = useState(false);
  const [sandboxOn, setSandboxOn] = useState<boolean | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  function applyDateFilter(q: any) {
    if (idleDayFilter !== "all") {
      const bounds = getIdleDayBounds(idleDayFilter);
      if (bounds.gte) q = q.gte("last_interaction", bounds.gte);
      if (bounds.lte) q = q.lte("last_interaction", bounds.lte);
      return q;
    }
    if (time === "custom") {
      if (customFrom) q = q.gte("last_interaction", new Date(customFrom).toISOString());
      if (customTo) q = q.lte("last_interaction", new Date(customTo + "T23:59:59").toISOString());
    } else {
      const start = rangeStart(time);
      if (start) q = q.gte("last_interaction", start);
    }
    return q;
  }

  function applyEligibilityFilter(q: any) {
    const nowIso = new Date().toISOString();
    if (eligibilityFilter === "24h_active") {
      q = q.gt("window_expires_at", nowIso).eq("do_not_contact", false);
    } else if (eligibilityFilter === "ad_7d_safe") {
      q = q.gt("ad_window_expires_at", nowIso).eq("do_not_contact", false);
    } else if (eligibilityFilter === "dnc") {
      q = q.eq("do_not_contact", true);
    }
    return q;
  }

  function buildQuery(forCount = false) {
    let q = supabase.from("customers").select(forCount ? "*" : "*", forCount ? { count: "exact", head: true } : { count: "exact" });
    if (statuses.length) q = q.in("lead_status", statuses);
    q = applyDateFilter(q);
    q = applyEligibilityFilter(q);
    if (windowFilter === "active") q = q.gt("window_expires_at", new Date().toISOString());
    if (windowFilter === "expired") q = q.lte("window_expires_at", new Date().toISOString());
    if (otnFilter === "yes") q = q.eq("opted_in_otn", true);
    if (otnFilter === "no") q = q.eq("opted_in_otn", false);
    if (platformFilter !== "all") q = q.eq("platform", platformFilter);
    return q;
  }

  async function loadCounts() {
    // Use head:true count per status (avoids the 1000-row default limit)
    const results = await Promise.all(
      LEAD_STATUSES.map((s) =>
        supabase.from("customers").select("*", { count: "exact", head: true }).eq("lead_status", s)
      )
    );
    const c: Record<string, number> = {};
    LEAD_STATUSES.forEach((s, i) => { c[s] = results[i].count ?? 0; });
    setCounts(c);
  }

  async function loadPage(p: number) {
    setLoading(true);
    const from = p * pageSize;
    const to = from + pageSize - 1;
    let q = buildQuery() as any;
    q = q.order("last_interaction", { ascending: false }).range(from, to);
    const { data, error, count } = await q;
    if (error) toast.error(error.message);
    const priority: Record<string, number> = { ordered: 0, hot_lead: 1, potential: 2, info_seeker: 3, booked: 4, qualified: 5, converted: 6, intake: 7, not_interested: 8, not_potential: 9, inactive: 10 };
    const sorted = (data ?? []).slice().sort((a: any, b: any) => {
      const pa = priority[a.lead_status] ?? 99;
      const pb = priority[b.lead_status] ?? 99;
      if (pa !== pb) return pa - pb;
      return new Date(b.last_interaction || 0).getTime() - new Date(a.last_interaction || 0).getTime();
    });
    setRows(sorted);
    setTotal(count ?? 0);
    setPage(p);
    setLoading(false);
  }

  useEffect(() => { loadCounts(); const t = setInterval(loadCounts, 30000); return () => clearInterval(t); }, []);
  useEffect(() => {
    supabase.from("app_config").select("sandbox_mode").limit(1).maybeSingle()
      .then(({ data }) => setSandboxOn(!!data?.sandbox_mode));
  }, []);
  useEffect(() => { loadPage(0); setAllFilteredSelected(false); /* eslint-disable-next-line */ }, [statuses, time, customFrom, customTo, windowFilter, idleDayFilter, eligibilityFilter, otnFilter, platformFilter, pageSize]);

  const matchedCount = total;

  const selectedIds = useMemo(() => Object.keys(selected).filter((k) => selected[k]), [selected]);
  const effectiveCount = allFilteredSelected ? total : selectedIds.length;

  async function getEffectiveIds(): Promise<string[]> {
    if (!allFilteredSelected) return selectedIds;
    let q = supabase.from("customers").select("id");
    if (statuses.length) q = q.in("lead_status", statuses);
    q = applyDateFilter(q);
    q = applyEligibilityFilter(q);
    if (windowFilter === "active") q = q.gt("window_expires_at", new Date().toISOString());
    if (windowFilter === "expired") q = q.lte("window_expires_at", new Date().toISOString());
    if (otnFilter === "yes") q = q.eq("opted_in_otn", true);
    if (otnFilter === "no") q = q.eq("opted_in_otn", false);
    if (platformFilter !== "all") q = q.eq("platform", platformFilter);
    const { data } = await q.limit(10000);
    return (data ?? []).map((r: any) => r.id);
  }

  async function toggleDnc(customer: any) {
    const nextDnc = !customer.do_not_contact;
    const nowIso = new Date().toISOString();
    const patch = nextDnc
      ? { do_not_contact: true, opt_out_reason: "admin_manual", opt_out_at: nowIso }
      : { do_not_contact: false, opt_out_reason: null, opt_out_at: null, opt_out_trigger_text: null };
    const { error } = await supabase.from("customers").update(patch).eq("id", customer.id);
    if (error) return toast.error(error.message);
    if (nextDnc) {
      await supabase
        .from("campaign_recipients")
        .update({ status: "skipped", skip_reason: "admin_marked_dnc", error_msg: "Customer opted out" })
        .eq("customer_id", customer.id)
        .eq("status", "pending");
    }
    toast.success(nextDnc ? "Marked as Do Not Contact (permanently excluded)" : "Removed Do Not Contact flag");
    loadPage(page);
  }

  async function bulkSetStatus(s: LeadStatus) {
    const ids = await getEffectiveIds();
    if (!ids.length) return;
    const { error } = await supabase.from("customers").update({ lead_status: s }).in("id", ids);
    if (error) return toast.error(error.message);
    toast.success(`Updated ${ids.length} customers`);
    setSelected({}); setAllFilteredSelected(false);
    loadPage(0); loadCounts();
  }

  async function sendBulkMessage() {
    if (!bulkMsgText.trim()) return toast.error("Message text required");
    let ids = await getEffectiveIds();
    if (!ids.length) return toast.error("No recipients");
    if (bulkTestMode) ids = ids.slice(0, 3);
    const t = toast.loading(`Creating campaign for ${ids.length} users…`);
    const { data: camp, error: ce } = await supabase.from("campaigns").insert({
      name: (bulkTestMode ? "[TEST] " : "") + (bulkCampaignName || `Bulk ${new Date().toISOString().slice(0,16)}`),
      message_text: bulkMsgText,
      msg_type: "24h_window",
      status: "running",
      scheduled_at: new Date().toISOString(),
      total_recipients: ids.length,
    }).select().single();
    if (ce || !camp) { toast.dismiss(t); return toast.error(ce?.message ?? "campaign create failed"); }
    const recRows = ids.map((cid) => ({ campaign_id: camp.id, customer_id: cid, status: "pending" }));
    for (let i = 0; i < recRows.length; i += 500) {
      await supabase.from("campaign_recipients").insert(recRows.slice(i, i + 500));
    }
    await supabase.from("customers").update({ last_campaign_id: camp.id }).in("id", ids);
    // Trigger runner immediately
    supabase.functions.invoke("campaign-runner").catch(() => {});
    toast.dismiss(t);
    toast.success(`${bulkTestMode ? "TEST: " : ""}Sending to ${ids.length} recipients now…`);
    setBulkMsgOpen(false); setBulkMsgText(""); setBulkCampaignName(""); setBulkTestMode(false);
    setSelected({}); setAllFilteredSelected(false);
  }

  async function openOtnRequestPreview() {
    setOtnReqEligible(null);
    setOtnReqOpen(true);
    // estimate eligible recipients (active 24h window, not already opted-in)
    const ids = await getEffectiveIds();
    if (!ids.length) { setOtnReqEligible(0); return; }
    const nowIso = new Date().toISOString();
    let eligible = 0;
    for (let i = 0; i < ids.length; i += 500) {
      const chunk = ids.slice(i, i + 500);
      const { count } = await supabase
        .from("customers")
        .select("*", { count: "exact", head: true })
        .in("id", chunk)
        .gt("window_expires_at", nowIso)
        .or("opted_in_otn.eq.false,otn_token.is.null");
      eligible += count ?? 0;
    }
    setOtnReqEligible(eligible);
  }

  async function confirmSendOtnRequest() {
    const title = otnReqTitle.trim();
    if (!title) return toast.error("Title required");
    if (title.length > 65) return toast.error("Title must be 65 characters or fewer");
    setOtnReqSubmitting(true);
    try {
      let ids = await getEffectiveIds();
      if (!ids.length) { toast.error("No recipients"); return; }
      if (otnReqTestMode) ids = ids.slice(0, 3);
      const t = toast.loading(`Creating OTN request campaign for ${ids.length}…`);
      const { data: camp, error: ce } = await supabase.from("campaigns").insert({
        name: `${otnReqTestMode ? "[TEST] " : ""}OTN Request ${new Date().toISOString().slice(0,16)}`,
        message_text: title,
        msg_type: "otn_request",
        status: "running",
        scheduled_at: new Date().toISOString(),
        total_recipients: ids.length,
      }).select().single();
      if (ce || !camp) { toast.dismiss(t); toast.error(ce?.message ?? "campaign create failed"); return; }
      const recRows = ids.map((cid) => ({ campaign_id: camp.id, customer_id: cid, status: "pending" }));
      for (let i = 0; i < recRows.length; i += 500) {
        await supabase.from("campaign_recipients").insert(recRows.slice(i, i + 500));
      }
      supabase.functions.invoke("campaign-runner").catch(() => {});
      toast.dismiss(t);
      toast.success(`${otnReqTestMode ? "TEST: " : ""}Sending OTN request to ${ids.length} now…`);
      setOtnReqOpen(false); setOtnReqTestMode(false);
      setSelected({}); setAllFilteredSelected(false);
    } finally {
      setOtnReqSubmitting(false);
    }
  }

  async function openExpiredDialog() {
    setExpiredEligible(null);
    setExpiredAck(false);
    setExpiredText("");
    setExpiredOpen(true);
    const ids = await getEffectiveIds();
    if (!ids.length) { setExpiredEligible(0); return; }
    // Eligibility depends on policy. For now, count by selected ids; runner enforces gates.
    // For OTN: must have opted_in_otn + otn_token. For tags: any (Meta enforces).
    const nowIso = new Date().toISOString();
    let eligible = 0;
    for (let i = 0; i < ids.length; i += 500) {
      const chunk = ids.slice(i, i + 500);
      let q = supabase.from("customers").select("*", { count: "exact", head: true }).in("id", chunk);
      if (expiredPolicy === "otn") {
        q = q.eq("opted_in_otn", true).not("otn_token", "is", null);
      } else {
        // Message tags: target only customers whose 24h window is EXPIRED (no need to spend tag on active)
        q = q.or(`window_expires_at.lte.${nowIso},window_expires_at.is.null`);
      }
      const { count } = await q;
      eligible += count ?? 0;
    }
    setExpiredEligible(eligible);
  }

  async function confirmSendExpired() {
    if (!expiredAck) return toast.error("Please acknowledge the policy guidelines");
    const text = expiredText.trim();
    if (!text) return toast.error("Message required");
    if (expiredPolicy !== "otn" && text.length > 1000) return toast.error("Keep message under 1000 chars");
    setExpiredSubmitting(true);
    try {
      let ids = await getEffectiveIds();
      if (!ids.length) { toast.error("No recipients"); return; }
      if (expiredTestMode) ids = ids.slice(0, 3);
      const t = toast.loading(`Creating campaign for ${ids.length}…`);
      const labelMap: Record<string, string> = {
        otn: "OTN Send",
        tag_post_purchase: "Tag: Post-Purchase Update",
        tag_confirmed_event: "Tag: Confirmed Event Update",
      };
      const { data: camp, error: ce } = await supabase.from("campaigns").insert({
        name: `${expiredTestMode ? "[TEST] " : ""}${labelMap[expiredPolicy]} ${new Date().toISOString().slice(0,16)}`,
        message_text: text,
        msg_type: expiredPolicy,
        status: "running",
        scheduled_at: new Date().toISOString(),
        total_recipients: ids.length,
      }).select().single();
      if (ce || !camp) { toast.dismiss(t); toast.error(ce?.message ?? "campaign create failed"); return; }
      const recRows = ids.map((cid) => ({ campaign_id: camp.id, customer_id: cid, status: "pending" }));
      for (let i = 0; i < recRows.length; i += 500) {
        await supabase.from("campaign_recipients").insert(recRows.slice(i, i + 500));
      }
      await supabase.from("customers").update({ last_campaign_id: camp.id }).in("id", ids);
      supabase.functions.invoke("campaign-runner").catch(() => {});
      toast.dismiss(t);
      toast.success(`${expiredTestMode ? "TEST: " : ""}Sending to ${ids.length} via ${labelMap[expiredPolicy]} now…`);
      setExpiredOpen(false); setExpiredTestMode(false);
      setSelected({}); setAllFilteredSelected(false);
    } finally {
      setExpiredSubmitting(false);
    }
  }

  function exportSelected() {
    const list = rows.filter((r) => selectedIds.includes(r.id));
    if (!list.length) return toast.error("Select rows first");
    downloadCsv("customers.csv", list.map((c) => ({
      fb_psid: c.fb_psid, name: c.name, lead_status: c.lead_status, platform: c.platform,
      last_interaction: c.last_interaction, window_expires_at: c.window_expires_at,
      opted_in_otn: c.opted_in_otn, tags: c.tags?.join("|") ?? "",
    })));
  }

  function importCsv(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    Papa.parse(file, {
      header: true, skipEmptyLines: true,
      complete: async (res) => {
        const rows = (res.data as any[]).filter((r) => r.fb_psid);
        if (!rows.length) return toast.error("No rows with fb_psid found");
        const payload = rows.map((r) => ({
          fb_psid: String(r.fb_psid).trim(),
          name: r.name || null,
          lead_status: (LEAD_STATUSES as readonly string[]).includes(r.lead_status) ? r.lead_status : "intake",
          first_interaction: r.first_interaction || null,
          last_interaction: r.last_interaction || null,
        }));
        const { error } = await supabase.from("customers").upsert(payload, { onConflict: "fb_psid" });
        if (error) toast.error(error.message);
        else { toast.success(`Imported ${payload.length} customers`); loadPage(0); loadCounts(); }
      },
    });
    if (fileRef.current) fileRef.current.value = "";
  }

  return (
    <div className="p-4 md:p-6 max-w-[1600px] mx-auto">
      {sandboxOn && (
        <div className="mb-3 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
          ⚠️ <b>Sandbox mode is ON</b> — sends are simulated and will NOT reach Meta. Disable it in Settings to send real messages.
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div>
          <h1 className="text-2xl font-semibold">Customers</h1>
          <p className="text-sm text-muted-foreground">{matchedCount} match the current filters.</p>
        </div>
        <div className="flex gap-2 flex-wrap">
          <input ref={fileRef} type="file" accept=".csv" hidden onChange={importCsv} />
          <Button onClick={async () => {
            const t = toast.loading("Syncing from Meta Business Suite…");
            const { data, error } = await supabase.functions.invoke("import-fb-customers");
            toast.dismiss(t);
            if (error || data?.error) return toast.error(error?.message || data?.error);
            toast.success(`Synced: ${data.inserted} new, ${data.updated} updated (FB ${data.facebook}, IG ${data.instagram})`);
            loadPage(0); loadCounts();
          }}>
            <RefreshCw className="h-4 w-4 mr-1.5" /> Sync from Meta
          </Button>
          <Button variant="outline" onClick={async () => {
            const ids = selectedIds.length ? selectedIds : undefined;
            const t = toast.loading(ids ? `AI analyzing ${ids.length}…` : "AI analyzing stale chats…");
            const { data, error } = await supabase.functions.invoke("ai-classify-leads", {
              body: ids ? { customer_ids: ids } : { only_stale: true, limit: 50 },
            });
            toast.dismiss(t);
            if (error || data?.error) return toast.error(error?.message || data?.error);
            toast.success(`AI processed ${data.processed} (skipped ${data.skipped ?? 0})`);
            loadPage(0); loadCounts();
          }}>
            <Sparkles className="h-4 w-4 mr-1.5" /> AI Analyze
          </Button>
          <Button variant="outline" onClick={() => fileRef.current?.click()}><Upload className="h-4 w-4 mr-1.5" /> Import CSV</Button>
          <Button variant="outline" onClick={exportSelected} disabled={!selectedIds.length}><Download className="h-4 w-4 mr-1.5" /> Export</Button>
        </div>
      </div>

      <div className="grid lg:grid-cols-[260px_1fr] gap-4">
        {/* Filter sidebar */}
        <div className="space-y-4">
          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-sm flex items-center gap-2"><Filter className="h-4 w-4" />Lead Status</CardTitle></CardHeader>
            <CardContent className="space-y-2">
              {LEAD_STATUSES.map((s) => (
                <label key={s} className="flex items-center justify-between text-sm cursor-pointer">
                  <div className="flex items-center gap-2">
                    <Checkbox
                      checked={statuses.includes(s)}
                      onCheckedChange={(v) => setStatuses(v ? [...statuses, s] : statuses.filter((x) => x !== s))}
                    />
                    <span>{LEAD_LABELS[s]}</span>
                  </div>
                  <span className="text-xs text-muted-foreground">{counts[s] ?? 0}</span>
                </label>
              ))}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-sm">Last Interaction</CardTitle></CardHeader>
            <CardContent className="space-y-2">
              <Select value={time} onValueChange={setTime}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{TIME_RANGES.map((r) => <SelectItem key={r.v} value={r.v}>{r.l}</SelectItem>)}</SelectContent>
              </Select>
              {time === "custom" && (
                <div className="space-y-2">
                  <div>
                    <Label className="text-xs">From</Label>
                    <Input type="date" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} />
                  </div>
                  <div>
                    <Label className="text-xs">To</Label>
                    <Input type="date" value={customTo} onChange={(e) => setCustomTo(e.target.value)} />
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-sm">24h Window</CardTitle></CardHeader>
            <CardContent>
              <Tabs value={windowFilter} onValueChange={(v) => setWindowFilter(v as any)}>
                <TabsList className="grid grid-cols-3 w-full">
                  <TabsTrigger value="all">All</TabsTrigger>
                  <TabsTrigger value="active">Active</TabsTrigger>
                  <TabsTrigger value="expired">Expired</TabsTrigger>
                </TabsList>
              </Tabs>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-sm">OTN Opt-in</CardTitle></CardHeader>
            <CardContent>
              <Tabs value={otnFilter} onValueChange={(v) => setOtnFilter(v as any)}>
                <TabsList className="grid grid-cols-3 w-full">
                  <TabsTrigger value="all">All</TabsTrigger>
                  <TabsTrigger value="yes">Opted in</TabsTrigger>
                  <TabsTrigger value="no">Not</TabsTrigger>
                </TabsList>
              </Tabs>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-sm">Platform</CardTitle></CardHeader>
            <CardContent>
              <Tabs value={platformFilter} onValueChange={(v) => setPlatformFilter(v as any)}>
                <TabsList className="grid grid-cols-3 w-full">
                  <TabsTrigger value="all">All</TabsTrigger>
                  <TabsTrigger value="facebook">FB</TabsTrigger>
                  <TabsTrigger value="instagram">IG</TabsTrigger>
                </TabsList>
              </Tabs>
            </CardContent>
          </Card>
        </div>

        <div>
          {/* Idle Day & Window Eligibility Quick Filter Chips */}
          <Card className="mb-3">
            <CardContent className="p-3 space-y-2.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-medium text-muted-foreground mr-1">Idle Day Filter:</span>
                {IDLE_DAY_CHIPS.map((chip) => {
                  const activeChip = idleDayFilter === chip.v;
                  return (
                    <Button
                      key={chip.v}
                      size="sm"
                      variant={activeChip ? "default" : "outline"}
                      className="h-7 px-2.5 text-xs"
                      title={chip.hint}
                      onClick={() => setIdleDayFilter(chip.v)}
                    >
                      {chip.l}
                    </Button>
                  );
                })}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-medium text-muted-foreground mr-1">Window Eligibility:</span>
                {WINDOW_ELIGIBILITY_CHIPS.map((chip) => {
                  const activeChip = eligibilityFilter === chip.v;
                  const isDnc = chip.v === "dnc";
                  return (
                    <Button
                      key={chip.v}
                      size="sm"
                      variant={activeChip ? (isDnc ? "destructive" : "default") : "outline"}
                      className="h-7 px-2.5 text-xs"
                      onClick={() => setEligibilityFilter(chip.v)}
                    >
                      {isDnc && <ShieldOff className="h-3 w-3 mr-1" />}
                      {chip.l}
                    </Button>
                  );
                })}
              </div>
            </CardContent>
          </Card>

          {(selectedIds.length > 0 || allFilteredSelected) && (
            <Card className="mb-3">
              <CardContent className="p-3 flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium">{effectiveCount} selected{allFilteredSelected ? " (all filtered)" : ""}</span>
                {!allFilteredSelected && total > selectedIds.length && (
                  <Button size="sm" variant="link" className="h-auto p-0" onClick={() => setAllFilteredSelected(true)}>
                    Select all {total} filtered
                  </Button>
                )}
                <Select onValueChange={(v) => bulkSetStatus(v as LeadStatus)}>
                  <SelectTrigger className="w-48"><SelectValue placeholder="Change lead status" /></SelectTrigger>
                  <SelectContent>{LEAD_STATUSES.map((s) => <SelectItem key={s} value={s}>{LEAD_LABELS[s]}</SelectItem>)}</SelectContent>
                </Select>
                <Dialog open={bulkMsgOpen} onOpenChange={setBulkMsgOpen}>
                  <DialogTrigger asChild>
                    <Button size="sm" variant="default"><MessageSquare className="h-4 w-4 mr-1.5" /> Send Message</Button>
                  </DialogTrigger>
                  <DialogContent>
                    <DialogHeader><DialogTitle>Send message to {effectiveCount} customers</DialogTitle></DialogHeader>
                    <div className="space-y-3">
                      <div>
                        <Label className="text-xs">Campaign name (optional)</Label>
                        <Input value={bulkCampaignName} onChange={(e) => setBulkCampaignName(e.target.value)} placeholder="e.g. October Promo" />
                      </div>
                      <div>
                        <Label className="text-xs">Message</Label>
                        <Textarea rows={5} value={bulkMsgText} onChange={(e) => setBulkMsgText(e.target.value)} placeholder="Type your message…" />
                      </div>
                      {bulkMsgText && (
                        <div className="rounded-md border bg-muted/40 p-3 text-sm">
                          <div className="text-xs uppercase text-muted-foreground mb-1">Preview</div>
                          {bulkMsgText}
                        </div>
                      )}
                      <label className="flex items-start gap-2 text-xs cursor-pointer rounded-md border bg-muted/30 p-2">
                        <Checkbox checked={bulkTestMode} onCheckedChange={(v) => setBulkTestMode(!!v)} className="mt-0.5" />
                        <span><b>Test send</b> — only send to the first 3 recipients to verify the message before the full blast.</span>
                      </label>
                    </div>
                    <DialogFooter>
                      <Button variant="outline" onClick={() => setBulkMsgOpen(false)}>Cancel</Button>
                      <Button onClick={sendBulkMessage}>
                        {bulkTestMode ? `Send Test (3)` : `Send to ${effectiveCount}`}
                      </Button>
                    </DialogFooter>
                  </DialogContent>
                </Dialog>
                <Button size="sm" variant="outline" onClick={openOtnRequestPreview}>
                  <BellRing className="h-4 w-4 mr-1.5" /> Send OTN Request
                </Button>
                <Button size="sm" variant="outline" onClick={openExpiredDialog}>
                  <RefreshCw className="h-4 w-4 mr-1.5" /> Reach Expired (OTN/Tag)
                </Button>
                <Button size="sm" variant="outline" onClick={() => { setSelected({}); setAllFilteredSelected(false); }}><X className="h-4 w-4" /></Button>
              </CardContent>
            </Card>
          )}
          <Card>
            <CardContent className="p-0 overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-muted/60 text-xs uppercase text-muted-foreground">
                  <tr>
                    <th className="p-3 w-8"><Checkbox checked={rows.length > 0 && rows.every((r) => selected[r.id])} onCheckedChange={(v) => {
                      const next: Record<string, boolean> = {};
                      if (v) rows.forEach((r) => (next[r.id] = true));
                      setSelected(next);
                    }} /></th>
                    <th className="text-left p-3">Name</th>
                    <th className="text-left p-3">PSID</th>
                    <th className="text-left p-3">Lead Status</th>
                    <th className="text-left p-3">Last Interaction</th>
                    <th className="text-left p-3">24h Window</th>
                    <th className="text-left p-3">OTN</th>
                    <th className="text-left p-3">Tags</th>
                    <th className="text-right p-3">DNC</th>
                  </tr>
                </thead>
                <tbody>
                  {loading && rows.length === 0 ? (
                    Array.from({ length: 6 }).map((_, i) => (
                      <tr key={i} className="border-t"><td colSpan={9} className="p-3"><Skeleton className="h-6 w-full" /></td></tr>
                    ))
                  ) : rows.length === 0 ? (
                    <tr><td colSpan={9} className="p-12 text-center text-muted-foreground">
                      <div className="text-base font-medium mb-1">No customers match these filters</div>
                      <div className="text-sm">Try clearing filters or import a CSV.</div>
                    </td></tr>
                  ) : rows.map((r) => {
                    const nowMs = Date.now();
                    const active = r.window_expires_at && new Date(r.window_expires_at).getTime() > nowMs;
                    const ad7dActive = r.ad_window_expires_at && new Date(r.ad_window_expires_at).getTime() > nowMs;
                    const aiPaused = r.ai_paused_until && new Date(r.ai_paused_until).getTime() > nowMs;
                    return (
                      <tr key={r.id} className={`border-t hover:bg-muted/30 cursor-pointer ${r.do_not_contact ? "bg-destructive/5" : ""}`} onClick={(e) => {
                        const target = e.target as HTMLElement;
                        if (target.closest("input,button,a")) return;
                        setOpenId(r.id);
                      }}>
                        <td className="p-3" onClick={(e) => e.stopPropagation()}>
                          <Checkbox checked={!!selected[r.id]} onCheckedChange={(v) => setSelected({ ...selected, [r.id]: !!v })} />
                        </td>
                        <td className="p-3 font-medium">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className={`h-2 w-2 rounded-full ${r.platform === "instagram" ? "bg-pink-500" : "bg-blue-500"}`} title={r.platform} />
                            <span>{r.name ?? <span className="text-muted-foreground">Unknown User</span>}</span>
                            {r.do_not_contact && (
                              <Badge variant="destructive" className="text-[10px] px-1.5 py-0 h-5">DNC / Declined</Badge>
                            )}
                            {aiPaused && (
                              <Badge
                                variant="outline"
                                className="text-[10px] px-1.5 py-0 h-5 border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                                title={`AI paused until ${fmtDhaka(r.ai_paused_until, "dd MMM, hh:mm a")}`}
                              >
                                AI Paused
                              </Badge>
                            )}
                          </div>
                        </td>
                        <td className="p-3 font-mono text-xs text-muted-foreground">{maskPsid(r.fb_psid)}</td>
                        <td className="p-3"><Badge variant="outline" className={LEAD_COLORS[r.lead_status as LeadStatus]}>{LEAD_LABELS[r.lead_status as LeadStatus]}</Badge></td>
                        <td className="p-3 text-muted-foreground">{relTime(r.last_interaction)}</td>
                        <td className="p-3">
                          {active
                            ? <Badge className="bg-status-running/15 text-status-running border-status-running/30" variant="outline">Active 24h</Badge>
                            : ad7dActive
                            ? <Badge className="bg-blue-500/15 text-blue-600 border-blue-500/30" variant="outline">7d Ad Window</Badge>
                            : <Badge className="bg-status-failed/15 text-status-failed border-status-failed/30" variant="outline">Expired</Badge>}
                        </td>
                        <td className="p-3 text-xs">{r.opted_in_otn ? "Yes" : "No"}</td>
                        <td className="p-3 text-xs">{r.tags?.length ? r.tags.join(", ") : <span className="text-muted-foreground">—</span>}</td>
                        <td className="p-3 text-right" onClick={(e) => e.stopPropagation()}>
                          <Button
                            size="sm"
                            variant={r.do_not_contact ? "destructive" : "ghost"}
                            className="h-7 px-2 text-xs"
                            title={r.do_not_contact ? "Unmark Do Not Contact" : "Mark as Do Not Contact"}
                            onClick={() => toggleDnc(r)}
                          >
                            {r.do_not_contact ? <><ShieldCheck className="h-3.5 w-3.5 mr-1" /> Unblock</> : <><ShieldOff className="h-3.5 w-3.5 mr-1" /> DNC</>}
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <PageNav page={page} pageSize={pageSize} total={total} onChange={loadPage} onPageSizeChange={setPageSize} pageSizeOptions={[12, 25, 50]} />
            </CardContent>
          </Card>
        </div>
      </div>

      <Dialog open={otnReqOpen} onOpenChange={setOtnReqOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Confirm OTN opt-in request</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div>
              <Label className="text-xs">Title (max 65 chars) — shown on the opt-in card</Label>
              <Input
                value={otnReqTitle}
                maxLength={65}
                onChange={(e) => setOtnReqTitle(e.target.value)}
              />
              <div className="text-[11px] text-muted-foreground mt-1">{otnReqTitle.length}/65</div>
            </div>

            <div className="rounded-lg border bg-muted/40 p-4">
              <div className="text-xs uppercase text-muted-foreground mb-2">Preview (Messenger card)</div>
              <div className="rounded-md border bg-background p-3 max-w-sm">
                <div className="flex items-start gap-2">
                  <BellRing className="h-5 w-5 mt-0.5 text-primary shrink-0" />
                  <div className="text-sm font-medium leading-snug">{otnReqTitle || "Get notified about new offers & updates"}</div>
                </div>
                <Button size="sm" className="mt-3 w-full" disabled>Notify Me</Button>
              </div>
              <div className="text-[11px] text-muted-foreground mt-2">
                Customer taps "Notify Me" → we receive a one-time notification token, then can send 1 follow-up message any time within 1 year.
              </div>
            </div>

            <div className="text-sm text-muted-foreground">
              Selected: <b>{effectiveCount}</b> · Eligible (active 24h window & not already opted-in):{" "}
              <b>{otnReqEligible === null ? "checking…" : otnReqEligible}</b>
              {otnReqEligible !== null && otnReqEligible < effectiveCount && (
                <div className="text-xs mt-1">{effectiveCount - otnReqEligible} will be skipped automatically.</div>
              )}
            </div>
            <label className="flex items-start gap-2 text-xs cursor-pointer rounded-md border bg-muted/30 p-2">
              <Checkbox checked={otnReqTestMode} onCheckedChange={(v) => setOtnReqTestMode(!!v)} className="mt-0.5" />
              <span><b>Test send</b> — only send the opt-in card to the first 3 recipients first.</span>
            </label>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOtnReqOpen(false)}>Cancel</Button>
            <Button onClick={confirmSendOtnRequest} disabled={otnReqSubmitting || otnReqEligible === 0}>
              {otnReqSubmitting ? "Sending…" : otnReqTestMode ? "Send Test (3)" : `Send to ${otnReqEligible ?? "…"} customers`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={expiredOpen} onOpenChange={setExpiredOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader><DialogTitle>Reach Expired Customers (outside 24h window)</DialogTitle></DialogHeader>
          <div className="space-y-4">
            <div className="rounded-md border border-status-failed/40 bg-status-failed/5 p-3 text-xs space-y-1.5">
              <div className="font-semibold text-status-failed">⚠️ Use carefully — Meta Policy Guidelines</div>
              <ul className="list-disc pl-4 space-y-1 text-muted-foreground">
                <li><b>OTN (One-Time Notification)</b>: Only customers who tapped "Notify Me" earlier. Each token = exactly 1 message, valid 1 year. Token is consumed after sending.</li>
                <li><b>POST_PURCHASE_UPDATE tag</b>: Only for confirmed orders — shipping updates, delivery, receipts. Promotional content = Page ban risk.</li>
                <li><b>CONFIRMED_EVENT_UPDATE tag</b>: Only for booked appointments / events the customer confirmed (reminders, changes).</li>
                <li>❌ <b>Never</b> use tags for promotions, sales, discounts, generic re-engagement — Meta will restrict the Page.</li>
                <li>Keep messages relevant, transactional, and personal. Don't spam the same audience.</li>
              </ul>
            </div>

            <div>
              <Label className="text-xs">Sending policy</Label>
              <Select value={expiredPolicy} onValueChange={(v) => { setExpiredPolicy(v as any); setExpiredEligible(null); setTimeout(openExpiredDialog, 0); }}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="otn">OTN — One-Time Notification (uses opt-in token)</SelectItem>
                  <SelectItem value="tag_post_purchase">POST_PURCHASE_UPDATE (orders only)</SelectItem>
                  <SelectItem value="tag_confirmed_event">CONFIRMED_EVENT_UPDATE (bookings only)</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div>
              <Label className="text-xs">Message</Label>
              <Textarea rows={4} value={expiredText} onChange={(e) => setExpiredText(e.target.value)} placeholder={
                expiredPolicy === "otn" ? "Your offer/update message…"
                : expiredPolicy === "tag_post_purchase" ? "e.g. Your order #1234 has shipped, tracking: …"
                : "e.g. Reminder: your booking is tomorrow at 5pm"
              } />
            </div>

            <div className="text-sm text-muted-foreground">
              Selected: <b>{effectiveCount}</b> · Eligible for <b>{expiredPolicy}</b>:{" "}
              <b>{expiredEligible === null ? "checking…" : expiredEligible}</b>
              {expiredEligible !== null && expiredEligible < effectiveCount && (
                <div className="text-xs mt-1">{effectiveCount - expiredEligible} will be skipped automatically.</div>
              )}
            </div>

            <label className="flex items-start gap-2 text-xs cursor-pointer">
              <Checkbox checked={expiredAck} onCheckedChange={(v) => setExpiredAck(!!v)} className="mt-0.5" />
              <span>I confirm this message complies with Meta's policy for the selected channel and is not promotional spam.</span>
            </label>
            <label className="flex items-start gap-2 text-xs cursor-pointer rounded-md border bg-muted/30 p-2">
              <Checkbox checked={expiredTestMode} onCheckedChange={(v) => setExpiredTestMode(!!v)} className="mt-0.5" />
              <span><b>Test send</b> — only send to the first 3 recipients to verify before the full campaign.</span>
            </label>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setExpiredOpen(false)}>Cancel</Button>
            <Button onClick={confirmSendExpired} disabled={expiredSubmitting || !expiredAck || expiredEligible === 0}>
              {expiredSubmitting ? "Sending…" : expiredTestMode ? "Send Test (3)" : `Send to ${expiredEligible ?? "…"} customers`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <CustomerDrawer id={openId} onClose={() => setOpenId(null)} onChanged={() => { loadPage(page); loadCounts(); }} />
    </div>
  );
}

function CustomerDrawer({ id, onClose, onChanged }: { id: string | null; onClose: () => void; onChanged: () => void }) {
  const [c, setC] = useState<any>(null);
  const [logs, setLogs] = useState<any[]>([]);
  const [campaigns, setCampaigns] = useState<any[]>([]);
  const [notes, setNotes] = useState("");
  const [tag, setTag] = useState("");
  const saveTimer = useRef<any>(null);

  useEffect(() => {
    if (!id) return;
    (async () => {
      const { data: cust } = await supabase.from("customers").select("*").eq("id", id).single();
      setC(cust); setNotes(cust?.notes ?? "");
      const { data: lg } = await supabase.from("message_logs").select("*").eq("customer_id", id).order("created_at", { ascending: false }).limit(50);
      setLogs(lg ?? []);
      const { data: cr } = await supabase.from("campaign_recipients").select("*, campaigns(name)").eq("customer_id", id).order("created_at", { ascending: false }).limit(20);
      setCampaigns(cr ?? []);
    })();
  }, [id]);

  function debouncedNotes(v: string) {
    setNotes(v);
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(async () => {
      const { error } = await supabase.from("customers").update({ notes: v }).eq("id", id!);
      if (!error) toast.success("Notes saved", { duration: 1200 });
    }, 700);
  }

  async function setStatus(s: LeadStatus) {
    const { error } = await supabase.from("customers").update({ lead_status: s }).eq("id", id!);
    if (error) return toast.error(error.message);
    setC({ ...c, lead_status: s });
    onChanged();
  }

  async function addTag() {
    if (!tag.trim()) return;
    const next = Array.from(new Set([...(c.tags ?? []), tag.trim()]));
    const { error } = await supabase.from("customers").update({ tags: next }).eq("id", id!);
    if (error) return toast.error(error.message);
    setC({ ...c, tags: next }); setTag("");
  }
  async function removeTag(t: string) {
    const next = (c.tags ?? []).filter((x: string) => x !== t);
    await supabase.from("customers").update({ tags: next }).eq("id", id!);
    setC({ ...c, tags: next });
  }

  async function toggleDrawerDnc() {
    if (!c || !id) return;
    const nextDnc = !c.do_not_contact;
    const nowIso = new Date().toISOString();
    const patch = nextDnc
      ? { do_not_contact: true, opt_out_reason: "admin_manual", opt_out_at: nowIso }
      : { do_not_contact: false, opt_out_reason: null, opt_out_at: null, opt_out_trigger_text: null };
    const { error } = await supabase.from("customers").update(patch).eq("id", id);
    if (error) return toast.error(error.message);
    if (nextDnc) {
      await supabase
        .from("campaign_recipients")
        .update({ status: "skipped", skip_reason: "admin_marked_dnc", error_msg: "Customer opted out" })
        .eq("customer_id", id)
        .eq("status", "pending");
    }
    setC({ ...c, ...patch });
    toast.success(nextDnc ? "Marked as Do Not Contact" : "Removed Do Not Contact");
    onChanged();
  }

  async function toggleAiPause() {
    if (!c || !id) return;
    const isPaused = !!(c.ai_paused_until && new Date(c.ai_paused_until).getTime() > Date.now());
    const nextPausedUntil = isPaused ? null : new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const { error } = await supabase.from("customers").update({ ai_paused_until: nextPausedUntil }).eq("id", id);
    if (error) return toast.error(error.message);
    setC({ ...c, ai_paused_until: nextPausedUntil });
    toast.success(isPaused ? "AI resumed for this customer" : "AI paused for 1 hour");
    onChanged();
  }

  if (!id || !c) return <Sheet open={!!id} onOpenChange={(o) => !o && onClose()}><SheetContent /></Sheet>;

  const initials = (c.name ?? "U U").split(" ").map((s: string) => s[0]).slice(0, 2).join("").toUpperCase();
  const aiPaused = !!(c.ai_paused_until && new Date(c.ai_paused_until).getTime() > Date.now());

  return (
    <Sheet open={!!id} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full sm:max-w-lg overflow-y-auto">
        <SheetHeader>
          <SheetTitle>Customer Details</SheetTitle>
        </SheetHeader>
        <div className="mt-4 space-y-5">
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-3">
              <div className="h-12 w-12 rounded-full bg-primary text-primary-foreground grid place-items-center font-semibold">{initials}</div>
              <div>
                <div className="font-semibold flex items-center gap-2 flex-wrap">
                  {c.name ?? "Unknown User"}
                  {c.do_not_contact && <Badge variant="destructive" className="text-[10px]">DNC / Declined</Badge>}
                  {aiPaused && (
                    <Badge
                      variant="outline"
                      className="text-[10px] border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                    >
                      AI Paused
                    </Badge>
                  )}
                </div>
                <div className="text-xs font-mono text-muted-foreground">{c.fb_psid}</div>
                {aiPaused && (
                  <div className="text-[11px] text-amber-700 dark:text-amber-300 mt-0.5">
                    AI paused until {fmtDhaka(c.ai_paused_until, "dd MMM, hh:mm a")}
                  </div>
                )}
              </div>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <Button
                size="sm"
                variant="outline"
                onClick={toggleAiPause}
              >
                {aiPaused ? (
                  <><PlayCircle className="h-3.5 w-3.5 mr-1" /> Resume AI</>
                ) : (
                  <><PauseCircle className="h-3.5 w-3.5 mr-1" /> Pause AI (1h)</>
                )}
              </Button>
              <Button
                size="sm"
                variant={c.do_not_contact ? "outline" : "destructive"}
                onClick={toggleDrawerDnc}
              >
                {c.do_not_contact ? <><ShieldCheck className="h-3.5 w-3.5 mr-1" /> Unmark DNC</> : <><ShieldOff className="h-3.5 w-3.5 mr-1" /> Mark DNC</>}
              </Button>
            </div>
          </div>

          {c.do_not_contact && (
            <div className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-xs space-y-1">
              <div className="font-semibold text-destructive">Do Not Contact — Permanently Excluded from Follow-Ups</div>
              {c.opt_out_reason && <div>Reason: <span className="font-mono">{c.opt_out_reason}</span></div>}
              {c.opt_out_at && <div>Opted out: {fmtDhaka(c.opt_out_at)}</div>}
              {c.opt_out_trigger_text && <div>Trigger message: "{c.opt_out_trigger_text}"</div>}
            </div>
          )}

          <div className="grid grid-cols-2 gap-2 text-xs rounded-md border bg-muted/30 p-2.5">
            <div><span className="text-muted-foreground">Follow-up stage:</span> <b>{c.followup_stage ?? 0}</b></div>
            <div><span className="text-muted-foreground">Last follow-up:</span> <b>{c.last_followup_at ? relTime(c.last_followup_at) : "Never"}</b></div>
          </div>

          <div>
            <Label className="text-xs">Lead status</Label>
            <Select value={c.lead_status} onValueChange={(v) => setStatus(v as LeadStatus)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{LEAD_STATUSES.map((s) => <SelectItem key={s} value={s}>{LEAD_LABELS[s]}</SelectItem>)}</SelectContent>
            </Select>
          </div>

          <div>
            <Label className="text-xs">Notes</Label>
            <Textarea value={notes} onChange={(e) => debouncedNotes(e.target.value)} rows={3} placeholder="Auto-saves as you type…" />
          </div>

          <div>
            <Label className="text-xs">Tags</Label>
            <div className="flex flex-wrap gap-2 mt-1">
              {(c.tags ?? []).map((t: string) => (
                <Badge key={t} variant="secondary" className="gap-1">
                  {t}
                  <button onClick={() => removeTag(t)}><X className="h-3 w-3" /></button>
                </Badge>
              ))}
              {(c.tags ?? []).length === 0 && <span className="text-xs text-muted-foreground">No tags</span>}
            </div>
            <div className="flex gap-2 mt-2">
              <Input value={tag} onChange={(e) => setTag(e.target.value)} placeholder="New tag" onKeyDown={(e) => e.key === "Enter" && addTag()} />
              <Button onClick={addTag} variant="outline">Add</Button>
            </div>
          </div>

          <div>
            <div className="text-sm font-medium mb-2">Message Timeline</div>
            <div className="space-y-2 max-h-64 overflow-y-auto pr-2">
              {logs.length === 0 && <div className="text-xs text-muted-foreground">No messages yet.</div>}
              {logs.map((m) => (
                <div key={m.id} className={`p-2 rounded-md border text-sm ${m.direction === "inbound" ? "bg-secondary" : "bg-primary/5 border-primary/20"}`}>
                  <div className="text-[10px] uppercase text-muted-foreground mb-0.5">{m.direction} • {fmtDhaka(m.created_at, "dd MMM hh:mm a")}</div>
                  <div>{m.message_text}</div>
                </div>
              ))}
            </div>
          </div>

          <div>
            <div className="text-sm font-medium mb-2">Campaigns Received</div>
            <div className="space-y-1">
              {campaigns.length === 0 && <div className="text-xs text-muted-foreground">No campaigns yet.</div>}
              {campaigns.map((cr: any) => (
                <div key={cr.id} className="flex items-center justify-between text-sm border-b py-1">
                  <span>{cr.campaigns?.name ?? "—"}</span>
                  <Badge variant="outline" className="text-xs">{cr.status}</Badge>
                </div>
              ))}
            </div>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
