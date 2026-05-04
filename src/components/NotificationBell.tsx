import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { Bell } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Badge } from "@/components/ui/badge";
import { fmtDhaka } from "@/lib/msgflow";

type Notif = { id: string; kind: "completed" | "paused" | "failed_batch"; campaign_id: string; name: string; at: string; detail?: string };

const SEEN_KEY = "msgflow.notifs.seen";

export default function NotificationBell() {
  const [notifs, setNotifs] = useState<Notif[]>([]);
  const [seen, setSeen] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem(SEEN_KEY) ?? "[]"); } catch { return []; }
  });

  async function load() {
    const since = new Date(Date.now() - 7 * 86400000).toISOString();
    const { data: completed } = await supabase
      .from("campaigns")
      .select("id, name, completed_at, status, failed_count")
      .or(`status.eq.completed,status.eq.paused`)
      .gte("completed_at", since)
      .order("completed_at", { ascending: false })
      .limit(10);
    const { data: paused } = await supabase
      .from("campaigns")
      .select("id, name, last_batch_at, status")
      .eq("status", "paused")
      .order("last_batch_at", { ascending: false })
      .limit(10);

    const list: Notif[] = [];
    (completed ?? []).forEach((c: any) => {
      if (c.status === "completed" && c.completed_at) {
        list.push({
          id: `done-${c.id}`, kind: "completed", campaign_id: c.id, name: c.name,
          at: c.completed_at, detail: c.failed_count ? `${c.failed_count} failed` : undefined,
        });
      }
    });
    (paused ?? []).forEach((c: any) => {
      list.push({
        id: `paused-${c.id}`, kind: "paused", campaign_id: c.id, name: c.name,
        at: c.last_batch_at ?? new Date().toISOString(), detail: "Paused — review",
      });
    });
    list.sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());
    setNotifs(list.slice(0, 12));
  }

  useEffect(() => {
    load();
    const ch = supabase
      .channel(`notifs-${Math.random().toString(36).slice(2)}`)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "campaigns" }, load)
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, []);

  const unread = notifs.filter((n) => !seen.includes(n.id)).length;

  function markAllRead() {
    const ids = notifs.map((n) => n.id);
    setSeen(ids);
    localStorage.setItem(SEEN_KEY, JSON.stringify(ids));
  }

  return (
    <Popover onOpenChange={(o) => o && markAllRead()}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className="relative">
          <Bell className="h-5 w-5" />
          {unread > 0 && (
            <span className="absolute top-1 right-1 h-4 min-w-4 rounded-full bg-destructive text-destructive-foreground text-[10px] font-semibold grid place-items-center px-1">
              {unread}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-80 p-0" align="end">
        <div className="p-3 border-b font-medium text-sm">Notifications</div>
        <div className="max-h-96 overflow-y-auto">
          {notifs.length === 0 ? (
            <div className="p-6 text-center text-sm text-muted-foreground">No recent activity.</div>
          ) : notifs.map((n) => (
            <Link key={n.id} to={`/campaigns/${n.campaign_id}`} className="block p-3 border-b hover:bg-muted/30">
              <div className="flex items-center gap-2 mb-0.5">
                <Badge variant="outline" className={
                  n.kind === "completed" ? "bg-status-done/15 text-status-done border-status-done/30" :
                  n.kind === "paused" ? "bg-status-paused/15 text-status-paused border-status-paused/30" :
                  "bg-status-failed/15 text-status-failed border-status-failed/30"
                }>{n.kind === "completed" ? "Completed" : n.kind === "paused" ? "Paused" : "Failed batch"}</Badge>
                <span className="text-xs text-muted-foreground ml-auto">{fmtDhaka(n.at, "dd MMM, hh:mm a")}</span>
              </div>
              <div className="text-sm font-medium truncate">{n.name}</div>
              {n.detail && <div className="text-xs text-muted-foreground">{n.detail}</div>}
            </Link>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
