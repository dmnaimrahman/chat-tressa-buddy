import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { STATUS_COLORS, fmtDhaka } from "@/lib/msgflow";
import { Calendar as CalendarIcon, Plus, Pause, Play, Trash2, X } from "lucide-react";
import { toast } from "sonner";

type Filter = "all" | "scheduled" | "running" | "paused";

export default function Schedule() {
  const [rows, setRows] = useState<any[] | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);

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
  const canResume = selectedRows.some((r: any) => r.status === "paused");
  const canPause = selectedRows.some((r: any) => r.status === "running" || r.status === "scheduled");

  function clearSelection() { setSelected({}); }

  async function bulkUpdateStatus(next: "paused" | "running") {
    if (!selectedIds.length) return;
    setBusy(true);
    const { error } = await supabase.from("campaigns").update({ status: next }).in("id", selectedIds);
    setBusy(false);
    if (error) return toast.error(error.message);
    toast.success(`${selectedIds.length} campaign${selectedIds.length > 1 ? "s" : ""} ${next === "paused" ? "paused" : "resumed"}`);
    clearSelection(); load();
  }

  async function bulkDelete() {
    if (!selectedIds.length) return;
    setBusy(true);
    const { error } = await supabase.from("campaigns").delete().in("id", selectedIds);
    setBusy(false);
    if (error) return toast.error(error.message);
    toast.success(`Deleted ${selectedIds.length} campaign${selectedIds.length > 1 ? "s" : ""}`);
    clearSelection(); load();
  }

  // Group by Dhaka date
  const grouped: Record<string, any[]> = filtered.reduce((acc: Record<string, any[]>, c: any) => {
    const k = c.scheduled_at ? fmtDhaka(c.scheduled_at, "yyyy-MM-dd") : "Unscheduled";
    (acc[k] ??= []).push(c);
    return acc;
  }, {});

  const allVisibleSelected = filtered.length > 0 && filtered.every((r: any) => selected[r.id]);

  return (
    <div className="p-4 md:p-8 max-w-5xl mx-auto space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-semibold flex items-center gap-2"><CalendarIcon className="h-6 w-6" /> Schedule</h1>
          <p className="text-sm text-muted-foreground">Manage scheduled, running, and paused campaigns (Asia/Dhaka).</p>
        </div>
        <Button asChild><Link to="/campaigns"><Plus className="h-4 w-4 mr-1.5" /> New Campaign</Link></Button>
      </div>

      <div className="flex items-center justify-between flex-wrap gap-3">
        <Tabs value={filter} onValueChange={(v) => { setFilter(v as Filter); clearSelection(); }}>
          <TabsList>
            <TabsTrigger value="all">All <span className="ml-1.5 text-xs text-muted-foreground">{counts.all}</span></TabsTrigger>
            <TabsTrigger value="scheduled">Scheduled <span className="ml-1.5 text-xs text-muted-foreground">{counts.scheduled}</span></TabsTrigger>
            <TabsTrigger value="running">Running <span className="ml-1.5 text-xs text-muted-foreground">{counts.running}</span></TabsTrigger>
            <TabsTrigger value="paused">Paused <span className="ml-1.5 text-xs text-muted-foreground">{counts.paused}</span></TabsTrigger>
          </TabsList>
        </Tabs>
        {filtered.length > 0 && (
          <label className="flex items-center gap-2 text-sm cursor-pointer">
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

      {selectedIds.length > 0 && (
        <Card className="border-primary/40 bg-primary/5 sticky top-2 z-10">
          <CardContent className="p-3 flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium">{selectedIds.length} selected</span>
            <div className="ml-auto flex gap-2 flex-wrap">
              <Button size="sm" variant="outline" disabled={!canPause || busy} onClick={() => bulkUpdateStatus("paused")}>
                <Pause className="h-4 w-4 mr-1.5" /> Pause
              </Button>
              <Button size="sm" variant="outline" disabled={!canResume || busy} onClick={() => bulkUpdateStatus("running")}>
                <Play className="h-4 w-4 mr-1.5" /> Resume
              </Button>
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button size="sm" variant="outline" className="text-destructive border-destructive/40 hover:bg-destructive/10" disabled={busy}>
                    <Trash2 className="h-4 w-4 mr-1.5" /> Delete
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Delete {selectedIds.length} campaign{selectedIds.length > 1 ? "s" : ""}?</AlertDialogTitle>
                    <AlertDialogDescription>
                      This permanently removes the selected campaigns and all their recipient records. This cannot be undone.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                    <AlertDialogAction onClick={bulkDelete} className="bg-destructive text-destructive-foreground">Delete</AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
              <Button size="sm" variant="ghost" onClick={clearSelection}><X className="h-4 w-4" /></Button>
            </div>
          </CardContent>
        </Card>
      )}

      {rows === null ? <Skeleton className="h-40" /> :
        filtered.length === 0 ? (
          <Card><CardContent className="p-12 text-center text-muted-foreground">
            <CalendarIcon className="h-10 w-10 mx-auto mb-3 opacity-50" />
            <div className="text-base font-medium mb-1">Nothing here</div>
            <div className="text-sm mb-4">No campaigns match this view.</div>
            <Button asChild><Link to="/campaigns"><Plus className="h-4 w-4 mr-1.5" /> New Campaign</Link></Button>
          </CardContent></Card>
        ) : (
          <div className="space-y-4">
            {Object.entries(grouped).map(([date, list]) => (
              <Card key={date}>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm text-muted-foreground">
                    {date === "Unscheduled" ? date : fmtDhaka(`${date}T00:00:00Z`, "EEEE, dd MMM yyyy")}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2">
                  {(list as any[]).map((c: any) => (
                    <div key={c.id} className={`flex items-center gap-3 p-3 border rounded-lg hover:bg-muted/30 transition-colors ${selected[c.id] ? "bg-primary/5 border-primary/40" : ""}`}>
                      <Checkbox
                        checked={!!selected[c.id]}
                        onCheckedChange={(v) => setSelected({ ...selected, [c.id]: !!v })}
                        aria-label={`Select ${c.name}`}
                      />
                      <Link to={`/campaigns/${c.id}`} className="flex items-center justify-between gap-3 flex-1 min-w-0">
                        <div className="min-w-0">
                          <div className="font-medium truncate">{c.name}</div>
                          <div className="text-xs text-muted-foreground truncate">{c.message_text}</div>
                        </div>
                        <div className="flex items-center gap-3 shrink-0">
                          <span className="text-sm text-muted-foreground hidden sm:inline">
                            {c.scheduled_at ? fmtDhaka(c.scheduled_at, "hh:mm a") : "—"}
                          </span>
                          <Badge variant="outline" className={STATUS_COLORS[c.status]}>{c.status}</Badge>
                        </div>
                      </Link>
                    </div>
                  ))}
                </CardContent>
              </Card>
            ))}
          </div>
        )
      }
    </div>
  );
}
