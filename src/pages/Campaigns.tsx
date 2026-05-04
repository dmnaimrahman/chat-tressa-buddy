import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { STATUS_COLORS, fmtDhaka } from "@/lib/msgflow";
import { toast } from "sonner";
import { Plus, Pause, Play, Copy, Trash2, Search, ArrowUp, ArrowDown } from "lucide-react";
import CampaignBuilder from "@/components/CampaignBuilder";
import PageNav from "@/components/PageNav";

type SortKey = "name" | "scheduled_at" | "created_at";
type SortDir = "asc" | "desc";
const STATUSES = ["all", "draft", "scheduled", "running", "paused", "completed", "failed"] as const;


export default function Campaigns() {
  const [rows, setRows] = useState<any[] | null>(null);
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [sortKey, setSortKey] = useState<SortKey>("created_at");
  const [sortDir, setSortDir] = useState<SortDir>("desc");
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(12);

  useEffect(() => { setPage(0); }, [search, statusFilter, sortKey, sortDir]);

  const filtered = useMemo(() => {
    if (!rows) return null;
    const q = search.trim().toLowerCase();
    let r = rows.filter((c) => {
      if (statusFilter !== "all" && c.status !== statusFilter) return false;
      if (q && !(c.name ?? "").toLowerCase().includes(q)) return false;
      return true;
    });
    r = [...r].sort((a, b) => {
      let av: any = a[sortKey], bv: any = b[sortKey];
      if (sortKey === "name") {
        av = (av ?? "").toLowerCase(); bv = (bv ?? "").toLowerCase();
        return sortDir === "asc" ? av.localeCompare(bv) : bv.localeCompare(av);
      }
      const at = av ? new Date(av).getTime() : 0;
      const bt = bv ? new Date(bv).getTime() : 0;
      return sortDir === "asc" ? at - bt : bt - at;
    });
    return r;
  }, [rows, search, statusFilter, sortKey, sortDir]);

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: rows?.length ?? 0 };
    rows?.forEach((r) => { c[r.status] = (c[r.status] ?? 0) + 1; });
    return c;
  }, [rows]);

  function toggleSort(k: SortKey) {
    if (sortKey === k) setSortDir(sortDir === "asc" ? "desc" : "asc");
    else { setSortKey(k); setSortDir(k === "name" ? "asc" : "desc"); }
  }
  const SortIcon = ({ k }: { k: SortKey }) =>
    sortKey !== k ? <span className="inline-block w-3" /> :
      sortDir === "asc" ? <ArrowUp className="h-3 w-3 inline" /> : <ArrowDown className="h-3 w-3 inline" />;

  async function load() {
    const { data, error } = await supabase.from("campaigns").select("*").order("created_at", { ascending: false });
    if (error) toast.error(error.message);
    setRows(data ?? []);
  }
  useEffect(() => {
    load();
    const ch = supabase.channel("campaigns-list").on("postgres_changes", { event: "*", schema: "public", table: "campaigns" }, load).subscribe();
    return () => { supabase.removeChannel(ch); };
  }, []);

  async function pauseResume(c: any) {
    const next = c.status === "running" ? "paused" : "running";
    await supabase.from("campaigns").update({ status: next }).eq("id", c.id);
    toast.success(next === "running" ? "Resumed" : "Paused");
  }
  async function duplicate(c: any) {
    const { data, error } = await supabase.from("campaigns").insert({
      name: `${c.name} (copy)`, message_text: c.message_text, msg_type: c.msg_type,
      segment_config: c.segment_config, batch_size: c.batch_size,
      batch_interval_minutes: c.batch_interval_minutes, delay_ms: c.delay_ms, status: "draft",
    }).select().single();
    if (error) return toast.error(error.message);
    toast.success("Duplicated as draft");
  }
  async function del(id: string) {
    await supabase.from("campaigns").delete().eq("id", id);
    toast.success("Deleted");
  }

  return (
    <div className="p-4 md:p-8 max-w-[1400px] mx-auto space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold">Campaigns</h1>
          <p className="text-sm text-muted-foreground">Plan, schedule, and send batch Messenger campaigns.</p>
        </div>
        <Button onClick={() => setOpen(true)}><Plus className="h-4 w-4 mr-1.5" /> New Campaign</Button>
      </div>

      <Card>
        <CardContent className="p-3 flex flex-col md:flex-row gap-3 md:items-center">
          <div className="relative flex-1 min-w-0">
            <Search className="h-4 w-4 absolute left-2.5 top-2.5 text-muted-foreground" />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search campaigns by name…" className="pl-8" />
          </div>
          <Tabs value={statusFilter} onValueChange={setStatusFilter}>
            <TabsList className="flex-wrap h-auto">
              {STATUSES.map((s) => (
                <TabsTrigger key={s} value={s} className="capitalize text-xs">
                  {s} <span className="ml-1 text-muted-foreground">({counts[s] ?? 0})</span>
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-0 overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/60 text-xs uppercase text-muted-foreground sticky top-0">
              <tr>
                <th className="text-left p-3">
                  <button onClick={() => toggleSort("name")} className="inline-flex items-center gap-1 hover:text-foreground">
                    Name <SortIcon k="name" />
                  </button>
                </th>
                <th className="text-left p-3">Status</th>
                <th className="text-left p-3">Type</th>
                <th className="text-left p-3">Recipients</th>
                <th className="text-left p-3 w-56">Progress</th>
                <th className="text-left p-3">
                  <button onClick={() => toggleSort("scheduled_at")} className="inline-flex items-center gap-1 hover:text-foreground">
                    Scheduled <SortIcon k="scheduled_at" />
                  </button>
                </th>
                <th className="text-right p-3">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered === null ? (
                Array.from({ length: 4 }).map((_, i) => <tr key={i} className="border-t"><td colSpan={7} className="p-3"><Skeleton className="h-6 w-full" /></td></tr>)
              ) : filtered.length === 0 ? (
                <tr><td colSpan={7} className="p-12 text-center text-muted-foreground">
                  <div className="text-base font-medium mb-2">{(rows?.length ?? 0) > 0 ? "No campaigns match your filters" : "No campaigns yet"}</div>
                  {(rows?.length ?? 0) === 0 && (
                    <Button onClick={() => setOpen(true)}><Plus className="h-4 w-4 mr-1.5" /> Create your first campaign</Button>
                  )}
                </td></tr>
              ) : filtered.slice(page * pageSize, page * pageSize + pageSize).map((c) => (
                <tr key={c.id} className="border-t hover:bg-muted/30">
                  <td className="p-3"><Link to={`/campaigns/${c.id}`} className="font-medium hover:underline">{c.name}</Link></td>
                  <td className="p-3"><Badge variant="outline" className={STATUS_COLORS[c.status]}>{c.status}</Badge></td>
                  <td className="p-3 text-xs">{c.msg_type}</td>
                  <td className="p-3">{c.total_recipients}</td>
                  <td className="p-3">
                    <div className="flex items-center gap-2">
                      <Progress value={c.total_recipients ? (c.sent_count / c.total_recipients) * 100 : 0} className="h-2" />
                      <span className="text-xs text-muted-foreground whitespace-nowrap">{c.sent_count}/{c.total_recipients}</span>
                    </div>
                  </td>
                  <td className="p-3 text-muted-foreground text-xs">{c.scheduled_at ? fmtDhaka(c.scheduled_at, "dd MMM, hh:mm a") : "—"}</td>
                  <td className="p-3 text-right">
                    <div className="inline-flex gap-1">
                      {(c.status === "running" || c.status === "paused") && (
                        <Button size="icon" variant="ghost" onClick={() => pauseResume(c)}>
                          {c.status === "running" ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                        </Button>
                      )}
                      <Button size="icon" variant="ghost" onClick={() => duplicate(c)}><Copy className="h-4 w-4" /></Button>
                      <AlertDialog>
                        <AlertDialogTrigger asChild>
                          <Button size="icon" variant="ghost"><Trash2 className="h-4 w-4 text-destructive" /></Button>
                        </AlertDialogTrigger>
                        <AlertDialogContent>
                          <AlertDialogHeader>
                            <AlertDialogTitle>Delete this campaign?</AlertDialogTitle>
                            <AlertDialogDescription>This will permanently remove the campaign and its recipient records.</AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogCancel>Cancel</AlertDialogCancel>
                            <AlertDialogAction onClick={() => del(c.id)} className="bg-destructive text-destructive-foreground">Delete</AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {filtered && filtered.length > 0 && (
            <PageNav page={page} pageSize={pageSize} total={filtered.length} onChange={setPage} onPageSizeChange={setPageSize} />
          )}
        </CardContent>
      </Card>

      <CampaignBuilder open={open} onOpenChange={setOpen} onCreated={load} />
    </div>
  );
}
