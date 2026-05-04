import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Progress } from "@/components/ui/progress";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { STATUS_COLORS, fmtDhaka } from "@/lib/msgflow";
import { Calendar as CalendarIcon, CalendarX, Plus, Pause, Play, Trash2, X, RefreshCw, Users, Timer } from "lucide-react";
import { toast } from "sonner";

type Filter = "all" | "scheduled" | "running" | "paused";

const FILTER_PILL: Record<Filter, string> = {
  all: "bg-muted text-muted-foreground",
  scheduled: "bg-status-scheduled/15 text-status-scheduled",
  running: "bg-status-running/15 text-status-running",
  paused: "bg-status-paused/15 text-status-paused",
};

function relativeDayLabel(dateKey: string) {
  if (dateKey === "Unscheduled") return "";
  const today = new Date();
  const todayKey = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(today);
  const tomorrow = new Date(today.getTime() + 86400000);
  const tomorrowKey = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(tomorrow);
  if (dateKey === todayKey) return "Today";
  if (dateKey === tomorrowKey) return "Tomorrow";
  const diff = Math.round((new Date(dateKey).getTime() - new Date(todayKey).getTime()) / 86400000);
  if (diff > 1 && diff <= 14) return `in ${diff} days`;
  if (diff < 0) return `${Math.abs(diff)}d ago`;
  return "";
}

export default function Schedule() {
  const [rows, setRows] = useState<any[] | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<null | "pause" | "resume" | "delete">(null);

  async function load() {
    const { data } = await supabase
      .from("campaigns")
      .select("*")
      .in("status", ["scheduled", "running", "paused"])
      .order("scheduled_at", { ascending: true, nullsFirst: false });
    setRows(data ?? []);
  }
  useEffect(() => {
    load();
    const ch = supabase.channel("schedule-list").on("postgres_changes", { event: "*", schema: "public", table: "campaigns" }, load).subscribe();
    return () => { supabase.removeChannel(ch); };
  }, []);

  const counts = useMemo(() => {
    const c = { all: 0, scheduled: 0, running: 0, paused: 0 } as Record<Filter, number>;
    (rows ?? []).forEach((r: any) => { c.all++; (c as any)[r.status]++; });
    return c;
  }, [rows]);

  const filtered = useMemo(
    () => (rows ?? []).filter((r: any) => filter === "all" ? true : r.status === filter),
    [rows, filter],
  );

  const selectedIds = useMemo(() => Object.keys(selected).filter((k) => selected[k]), [selected]);
  const selectedRows = useMemo(() => filtered.filter((r: any) => selected[r.id]), [filtered, selected]);
  const selStats = useMemo(() => {
    const s = { running: 0, paused: 0, scheduled: 0 };
    selectedRows.forEach((r: any) => { (s as any)[r.status]++; });
    return s;
  }, [selectedRows]);
  const canResume = selectedRows.some((r: any) => r.status === "paused");
  const canPause = selectedRows.some((r: any) => r.status === "running" || r.status === "scheduled");

  function clearSelection() { setSelected({}); }

  async function bulkUpdateStatus(next: "paused" | "running") {
    const applicable = selectedRows.filter((r: any) =>
      next === "paused" ? r.status === "running" || r.status === "scheduled" : r.status === "paused"
    );
    const ids = applicable.map((r: any) => r.id);
    if (!ids.length) return;
    setBusy(true);
    const { error } = await supabase.from("campaigns").update({ status: next }).in("id", ids);
    setBusy(false);
    if (error) return toast.error(error.message);
    toast.success(`${ids.length} campaign${ids.length > 1 ? "s" : ""} ${next === "paused" ? "paused" : "resumed"}`);
    clearSelection(); load();
  }

  async function bulkDelete() {
    if (!selectedIds.length) return;
    setBusy(true);
    const { error: e1 } = await supabase.from("campaign_recipients").delete().in("campaign_id", selectedIds);
    if (e1) { setBusy(false); return toast.error(e1.message); }
    const { error } = await supabase.from("campaigns").delete().in("id", selectedIds);
    setBusy(false);
    if (error) return toast.error(error.message);
    toast.success(`Deleted ${selectedIds.length} campaign${selectedIds.length > 1 ? "s" : ""}`);
    clearSelection(); load();
  }

  // Group by Dhaka date
  const grouped: Record<string, any[]> = filtered.reduce((acc: Record<string, any[]>, c: any) => {
    const k = c.scheduled_at ? fmtDhaka(c.scheduled_at, "yyyy-MM-dd").replace(" BST", "") : "Unscheduled";
    (acc[k] ??= []).push(c);
    return acc;
  }, {});

  const allVisibleSelected = filtered.length > 0 && filtered.every((r: any) => selected[r.id]);
  const todayLabel = fmtDhaka(new Date().toISOString(), "EEEE, dd MMM yyyy");

  const confirmConfig = {
    pause: {
      title: `Pause ${selectedIds.length} campaign${selectedIds.length > 1 ? "s" : ""}?`,
      desc: "Sending will halt for running campaigns and scheduled campaigns won't start until resumed.",
      action: "Pause", className: "",
      run: () => bulkUpdateStatus("paused"),
    },
    resume: {
      title: `Resume ${selectedIds.length} campaign${selectedIds.length > 1 ? "s" : ""}?`,
      desc: "Paused campaigns will return to their previous state and begin sending on the next batch tick.",
      action: "Resume", className: "",
      run: () => bulkUpdateStatus("running"),
    },
    delete: {
      title: `Delete ${selectedIds.length} campaign${selectedIds.length > 1 ? "s" : ""}?`,
      desc: "This permanently removes the selected campaigns and all their recipient records. This cannot be undone.",
      action: "Delete", className: "bg-destructive text-destructive-foreground hover:bg-destructive/90",
      run: bulkDelete,
    },
  } as const;

  return (
    <TooltipProvider delayDuration={150}>
      <div className="p-4 md:p-8 max-w-6xl mx-auto space-y-6">
        {/* Header */}
        <div className="flex items-start justify-between flex-wrap gap-3 rounded-xl border bg-gradient-to-br from-primary/5 via-background to-background p-5">
          <div className="flex items-center gap-3">
            <div className="h-11 w-11 rounded-lg bg-primary/10 text-primary flex items-center justify-center">
              <CalendarIcon className="h-6 w-6" />
            </div>
            <div>
              <h1 className="text-2xl font-semibold">Schedule</h1>
              <p className="text-sm text-muted-foreground">Manage scheduled, running & paused campaigns · {todayLabel}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="icon" onClick={load} aria-label="Refresh"><RefreshCw className="h-4 w-4" /></Button>
            <Button asChild><Link to="/campaigns"><Plus className="h-4 w-4 mr-1.5" /> New Campaign</Link></Button>
          </div>
        </div>

        {/* Filters */}
        <div className="flex items-center justify-between flex-wrap gap-3">
          <Tabs value={filter} onValueChange={(v) => { setFilter(v as Filter); clearSelection(); }} className="w-full sm:w-auto">
            <TabsList className="w-full sm:w-auto grid grid-cols-4 sm:flex">
              {(["all", "scheduled", "running", "paused"] as Filter[]).map((f) => (
                <TabsTrigger key={f} value={f} className="capitalize gap-1.5">
                  {f}
                  <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${FILTER_PILL[f]}`}>{counts[f]}</span>
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          {filtered.length > 0 && (
            <label className="flex items-center gap-2 text-sm cursor-pointer text-muted-foreground hover:text-foreground transition-colors">
              <Checkbox
                checked={allVisibleSelected}
                onCheckedChange={(v) => {
                  const next: Record<string, boolean> = {};
                  if (v) filtered.forEach((r: any) => (next[r.id] = true));
                  setSelected(next);
                }}
              />
              Select all visible
            </label>
          )}
        </div>

        {/* Bulk action bar */}
        {selectedIds.length > 0 && (
          <Card className="border-primary/40 bg-primary/5 backdrop-blur sticky top-2 z-20 animate-in slide-in-from-top-2 fade-in shadow-md">
            <CardContent className="p-3 flex flex-wrap items-center gap-3">
              <div aria-live="polite" className="text-sm">
                <span className="font-semibold">{selectedIds.length} selected</span>
                <span className="text-muted-foreground ml-2">
                  · {selStats.running} running · {selStats.scheduled} scheduled · {selStats.paused} paused
                </span>
              </div>
              <div className="ml-auto flex gap-2 flex-wrap">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span>
                      <Button size="sm" variant="outline" disabled={!canPause || busy} onClick={() => setConfirm("pause")}>
                        <Pause className="h-4 w-4 mr-1.5" /> Pause
                      </Button>
                    </span>
                  </TooltipTrigger>
                  {!canPause && <TooltipContent>Select a running or scheduled campaign first</TooltipContent>}
                </Tooltip>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span>
                      <Button size="sm" variant="outline" disabled={!canResume || busy} onClick={() => setConfirm("resume")}>
                        <Play className="h-4 w-4 mr-1.5" /> Resume
                      </Button>
                    </span>
                  </TooltipTrigger>
                  {!canResume && <TooltipContent>Select a paused campaign first</TooltipContent>}
                </Tooltip>
                <Button size="sm" variant="outline" className="text-destructive border-destructive/40 hover:bg-destructive/10 hover:text-destructive" disabled={busy} onClick={() => setConfirm("delete")}>
                  <Trash2 className="h-4 w-4 mr-1.5" /> Delete
                </Button>
                <Button size="sm" variant="ghost" onClick={clearSelection} aria-label="Clear selection"><X className="h-4 w-4" /></Button>
              </div>
            </CardContent>
          </Card>
        )}

        <AlertDialog open={!!confirm} onOpenChange={(o) => !o && setConfirm(null)}>
          <AlertDialogContent>
            {confirm && (
              <>
                <AlertDialogHeader>
                  <AlertDialogTitle>{confirmConfig[confirm].title}</AlertDialogTitle>
                  <AlertDialogDescription>{confirmConfig[confirm].desc}</AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction
                    className={confirmConfig[confirm].className}
                    onClick={() => { confirmConfig[confirm].run(); setConfirm(null); }}
                  >
                    {confirmConfig[confirm].action}
                  </AlertDialogAction>
                </AlertDialogFooter>
              </>
            )}
          </AlertDialogContent>
        </AlertDialog>

        {/* List */}
        {rows === null ? (
          <div className="space-y-4">
            <Skeleton className="h-32" />
            <Skeleton className="h-32" />
          </div>
        ) : filtered.length === 0 ? (
          <Card>
            <CardContent className="p-12 text-center text-muted-foreground">
              <CalendarX className="h-12 w-12 mx-auto mb-3 opacity-40" />
              <div className="text-base font-medium mb-1 text-foreground">Nothing here</div>
              <div className="text-sm mb-4">No campaigns match this view.</div>
              <Button asChild><Link to="/campaigns"><Plus className="h-4 w-4 mr-1.5" /> New Campaign</Link></Button>
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-4">
            {Object.entries(grouped).map(([date, list]) => {
              const rel = relativeDayLabel(date);
              return (
                <Card key={date} className="overflow-hidden">
                  <CardHeader className="pb-2 flex-row items-center justify-between space-y-0">
                    <CardTitle className="text-sm font-medium flex items-center gap-2">
                      <span>{date === "Unscheduled" ? "Unscheduled" : fmtDhaka(`${date}T00:00:00+06:00`, "EEEE, dd MMM yyyy").replace(" BST", "")}</span>
                      {rel && <Badge variant="secondary" className="text-[10px]">{rel}</Badge>}
                    </CardTitle>
                    <span className="text-xs text-muted-foreground">{(list as any[]).length} campaign{(list as any[]).length > 1 ? "s" : ""}</span>
                  </CardHeader>
                  <CardContent className="space-y-2">
                    {(list as any[]).map((c: any) => {
                      const isSel = !!selected[c.id];
                      const total = c.total_recipients || 0;
                      const sent = c.sent_count || 0;
                      const pct = total ? Math.min(100, Math.round((sent / total) * 100)) : 0;
                      return (
                        <div key={c.id} className={`flex items-center gap-3 p-3 border rounded-lg transition-all ${isSel ? "bg-primary/5 border-primary/50 shadow-sm" : "hover:bg-muted/40 hover:shadow-sm"}`}>
                          <div onClick={(e) => e.stopPropagation()}>
                            <Checkbox
                              checked={isSel}
                              onCheckedChange={(v) => setSelected({ ...selected, [c.id]: !!v })}
                              aria-label={`Select ${c.name}`}
                            />
                          </div>
                          <Link to={`/campaigns/${c.id}`} className="flex items-center justify-between gap-3 flex-1 min-w-0">
                            <div className="min-w-0 flex-1">
                              <div className="font-medium truncate">{c.name}</div>
                              <div className="text-xs text-muted-foreground truncate">{c.message_text}</div>
                              <div className="flex items-center gap-3 mt-1.5 text-[11px] text-muted-foreground">
                                <span className="inline-flex items-center gap-1"><Users className="h-3 w-3" /> {total.toLocaleString()}</span>
                                <span className="inline-flex items-center gap-1"><Timer className="h-3 w-3" /> {c.batch_interval_minutes}m / {c.batch_size}</span>
                              </div>
                              {c.status === "running" && total > 0 && (
                                <div className="mt-2 flex items-center gap-2">
                                  <Progress value={pct} className="h-1.5 flex-1" />
                                  <span className="text-[11px] text-muted-foreground w-14 text-right">{sent}/{total}</span>
                                </div>
                              )}
                            </div>
                            <div className="flex items-center gap-3 shrink-0">
                              <span className="text-sm text-muted-foreground hidden sm:inline">
                                {c.scheduled_at ? fmtDhaka(c.scheduled_at, "hh:mm a").replace(" BST", "") : "—"}
                              </span>
                              <Badge variant="outline" className={`capitalize ${STATUS_COLORS[c.status]}`}>{c.status}</Badge>
                            </div>
                          </Link>
                        </div>
                      );
                    })}
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </div>
    </TooltipProvider>
  );
}
