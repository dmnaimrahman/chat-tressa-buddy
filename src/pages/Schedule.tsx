import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { STATUS_COLORS, fmtDhaka } from "@/lib/msgflow";
import { Calendar as CalendarIcon, Plus } from "lucide-react";

export default function Schedule() {
  const [rows, setRows] = useState<any[] | null>(null);

  async function load() {
    const nowIso = new Date().toISOString();
    const { data } = await supabase
      .from("campaigns")
      .select("*")
      .or(`status.eq.scheduled,and(status.eq.running,scheduled_at.gte.${nowIso})`)
      .order("scheduled_at", { ascending: true });
    setRows(data ?? []);
  }
  useEffect(() => {
    load();
    const ch = supabase.channel("schedule-list").on("postgres_changes", { event: "*", schema: "public", table: "campaigns" }, load).subscribe();
    return () => { supabase.removeChannel(ch); };
  }, []);

  // Group by date (Dhaka)
  const grouped: Record<string, any[]> = (rows ?? []).reduce((acc: Record<string, any[]>, c: any) => {
    const k = c.scheduled_at ? fmtDhaka(c.scheduled_at, "yyyy-MM-dd") : "Unscheduled";
    (acc[k] ??= []).push(c);
    return acc;
  }, {});

  return (
    <div className="p-4 md:p-8 max-w-4xl mx-auto space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold flex items-center gap-2"><CalendarIcon className="h-6 w-6" /> Schedule</h1>
          <p className="text-sm text-muted-foreground">Upcoming scheduled campaigns (Asia/Dhaka).</p>
        </div>
        <Button asChild><Link to="/campaigns"><Plus className="h-4 w-4 mr-1.5" /> New Campaign</Link></Button>
      </div>

      {rows === null ? <Skeleton className="h-40" /> :
        rows.length === 0 ? (
          <Card><CardContent className="p-12 text-center text-muted-foreground">
            <CalendarIcon className="h-10 w-10 mx-auto mb-3 opacity-50" />
            <div className="text-base font-medium mb-1">Nothing scheduled</div>
            <div className="text-sm mb-4">Create a campaign and pick "Schedule for later".</div>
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
                    <Link key={c.id} to={`/campaigns/${c.id}`} className="flex items-center justify-between p-3 border rounded-lg hover:bg-muted/30">
                      <div className="min-w-0">
                        <div className="font-medium truncate">{c.name}</div>
                        <div className="text-xs text-muted-foreground truncate">{c.message_text}</div>
                      </div>
                      <div className="flex items-center gap-3 shrink-0 ml-3">
                        <span className="text-sm text-muted-foreground">{fmtDhaka(c.scheduled_at, "hh:mm a")}</span>
                        <Badge variant="outline" className={STATUS_COLORS[c.status]}>{c.status}</Badge>
                      </div>
                    </Link>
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
