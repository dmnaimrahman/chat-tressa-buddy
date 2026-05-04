import { useEffect, useState } from "react";
import { useParams, Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { STATUS_COLORS, downloadCsv, fmtDhaka, maskPsid } from "@/lib/msgflow";
import { toast } from "sonner";
import { ArrowLeft, Pause, Play, X, Download } from "lucide-react";

const PAGE_SIZE = 100;

export default function CampaignDetail() {
  const { id } = useParams();
  const [c, setC] = useState<any>(null);
  const [recipients, setRecipients] = useState<any[]>([]);
  const [filter, setFilter] = useState<"all" | "sent" | "failed" | "skipped" | "pending">("all");
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);

  async function loadCampaign() {
    if (!id) return;
    const { data } = await supabase.from("campaigns").select("*").eq("id", id).maybeSingle();
    setC(data);
  }
  async function loadRecipients(reset = true) {
    if (!id) return;
    const p = reset ? 0 : page;
    let q = supabase.from("campaign_recipients").select("*, customers(name, fb_psid)").eq("campaign_id", id);
    if (filter !== "all") q = q.eq("status", filter);
    q = q.order("created_at", { ascending: false }).range(p * PAGE_SIZE, p * PAGE_SIZE + PAGE_SIZE - 1);
    const { data } = await q;
    setRecipients(reset ? (data ?? []) : [...recipients, ...(data ?? [])]);
    setHasMore((data?.length ?? 0) === PAGE_SIZE);
    if (reset) setPage(0);
  }

  useEffect(() => {
    loadCampaign(); loadRecipients(true);
    const ch = supabase.channel(`campaign-${id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "campaign_recipients", filter: `campaign_id=eq.${id}` }, () => { loadCampaign(); loadRecipients(true); })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "campaigns", filter: `id=eq.${id}` }, loadCampaign)
      .subscribe();
    return () => { supabase.removeChannel(ch); };
    // eslint-disable-next-line
  }, [id, filter]);

  async function setStatus(s: string) {
    await supabase.from("campaigns").update({ status: s }).eq("id", id!);
    toast.success(`Campaign ${s}`);
  }

  async function exportCsv() {
    const { data } = await supabase.from("campaign_recipients").select("*, customers(name, fb_psid)").eq("campaign_id", id!).limit(50000);
    downloadCsv(`campaign-${id}.csv`, (data ?? []).map((r: any) => ({
      name: r.customers?.name ?? "",
      fb_psid: r.customers?.fb_psid ?? "",
      status: r.status, skip_reason: r.skip_reason, error_code: r.error_code, error_msg: r.error_msg,
      sent_at: r.sent_at,
    })));
  }

  if (!c) return <div className="p-8 max-w-5xl mx-auto"><Skeleton className="h-40 w-full" /></div>;

  const pending = Math.max(0, c.total_recipients - c.sent_count - c.failed_count - c.skipped_count);
  const pct = c.total_recipients ? (c.sent_count / c.total_recipients) * 100 : 0;
  const nextBatch = c.last_batch_at ? new Date(new Date(c.last_batch_at).getTime() + c.batch_interval_minutes * 60000) : null;

  return (
    <div className="p-4 md:p-8 max-w-[1400px] mx-auto space-y-6">
      <Button variant="ghost" size="sm" asChild><Link to="/campaigns"><ArrowLeft className="h-4 w-4 mr-1" /> Back to campaigns</Link></Button>

      <Card>
        <CardContent className="p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 mb-1">
                <h1 className="text-2xl font-semibold">{c.name}</h1>
                <Badge variant="outline" className={STATUS_COLORS[c.status]}>{c.status}</Badge>
                <Badge variant="secondary">{c.msg_type}</Badge>
                {c.dry_run && <Badge variant="outline">Dry Run</Badge>}
              </div>
              <div className="text-xs text-muted-foreground">Created {fmtDhaka(c.created_at)}</div>
            </div>
            <div className="flex gap-2">
              {c.status === "running" && <Button variant="outline" onClick={() => setStatus("paused")}><Pause className="h-4 w-4 mr-1.5" /> Pause</Button>}
              {c.status === "paused" && <Button variant="outline" onClick={() => setStatus("running")}><Play className="h-4 w-4 mr-1.5" /> Resume</Button>}
              {(c.status === "running" || c.status === "paused" || c.status === "scheduled") && (
                <AlertDialog>
                  <AlertDialogTrigger asChild><Button variant="outline" className="text-destructive"><X className="h-4 w-4 mr-1.5" /> Cancel</Button></AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader><AlertDialogTitle>Cancel this campaign?</AlertDialogTitle><AlertDialogDescription>No further messages will be sent.</AlertDialogDescription></AlertDialogHeader>
                    <AlertDialogFooter><AlertDialogCancel>Keep</AlertDialogCancel><AlertDialogAction onClick={() => setStatus("cancelled")}>Cancel campaign</AlertDialogAction></AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              )}
            </div>
          </div>

          <div className="mt-4 bg-secondary p-4 rounded-xl">
            <div className="max-w-md bg-primary text-primary-foreground rounded-2xl px-4 py-2.5 text-sm whitespace-pre-wrap">{c.message_text}</div>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mt-5">
            <Stat label="Total" value={c.total_recipients} />
            <Stat label="Sent" value={c.sent_count} className="text-status-running" />
            <Stat label="Failed" value={c.failed_count} className="text-destructive" />
            <Stat label="Skipped" value={c.skipped_count} className="text-status-paused" />
            <Stat label="Pending" value={pending} />
          </div>
          <div className="mt-4">
            <Progress value={pct} className={c.status === "running" ? "h-3" : "h-3"} />
            <div className="text-xs text-muted-foreground mt-1">{pct.toFixed(1)}% complete</div>
          </div>

          {c.status === "running" && nextBatch && (
            <div className="text-sm text-muted-foreground mt-3">
              Next batch around {fmtDhaka(nextBatch.toISOString(), "hh:mm a")}.
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-4">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
            <Tabs value={filter} onValueChange={(v) => setFilter(v as any)}>
              <TabsList>
                <TabsTrigger value="all">All</TabsTrigger>
                <TabsTrigger value="sent">Sent</TabsTrigger>
                <TabsTrigger value="failed">Failed</TabsTrigger>
                <TabsTrigger value="skipped">Skipped</TabsTrigger>
                <TabsTrigger value="pending">Pending</TabsTrigger>
              </TabsList>
            </Tabs>
            <Button variant="outline" size="sm" onClick={exportCsv}><Download className="h-4 w-4 mr-1.5" /> Export CSV</Button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/60 text-xs uppercase text-muted-foreground sticky top-0">
                <tr>
                  <th className="text-left p-3">Customer</th>
                  <th className="text-left p-3">PSID</th>
                  <th className="text-left p-3">Status</th>
                  <th className="text-left p-3">Sent At</th>
                  <th className="text-left p-3">Reason / Error</th>
                </tr>
              </thead>
              <tbody>
                {recipients.length === 0 ? (
                  <tr><td colSpan={5} className="p-12 text-center text-muted-foreground">No recipients in this filter.</td></tr>
                ) : recipients.map((r) => (
                  <tr key={r.id} className="border-t hover:bg-muted/30">
                    <td className="p-3">{r.customers?.name ?? <span className="text-muted-foreground">Unknown</span>}</td>
                    <td className="p-3 font-mono text-xs text-muted-foreground">{maskPsid(r.customers?.fb_psid)}</td>
                    <td className="p-3"><Badge variant="outline" className={STATUS_COLORS[r.status] ?? ""}>{r.status}</Badge></td>
                    <td className="p-3 text-muted-foreground text-xs">{r.sent_at ? fmtDhaka(r.sent_at, "dd MMM, hh:mm a") : "—"}</td>
                    <td className="p-3 text-xs text-muted-foreground">{r.skip_reason || r.error_msg || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {hasMore && (
              <div className="p-3 text-center border-t">
                <Button variant="outline" size="sm" onClick={() => { setPage(page + 1); setTimeout(() => loadRecipients(false), 0); }}>Load more</Button>
              </div>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

function Stat({ label, value, className = "" }: { label: string; value: number; className?: string }) {
  return (
    <div className="border rounded-lg p-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={`text-2xl font-semibold mt-0.5 ${className}`}>{value}</div>
    </div>
  );
}
