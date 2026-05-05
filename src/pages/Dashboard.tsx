import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { STATUS_COLORS, LEAD_LABELS, LEAD_STATUSES, fmtDhaka } from "@/lib/msgflow";
import { Users, Clock, Activity, Send } from "lucide-react";
import { PieChart, Pie, Cell, ResponsiveContainer, Tooltip } from "recharts";

const LEAD_HEX: Record<string, string> = {
  ordered: "#22c55e", hot_lead: "#f97316", potential: "#3b82f6", info_seeker: "#6366f1",
  booked: "#f97316", not_interested: "#ef4444", not_potential: "#ef4444",
  intake: "#a855f7", qualified: "#6366f1", converted: "#10b981", inactive: "#9ca3af",
};

function StatCard({ icon: Icon, label, value, hint }: any) {
  return (
    <Card>
      <CardContent className="p-5">
        <div className="flex items-center justify-between">
          <div>
            <div className="text-sm text-muted-foreground">{label}</div>
            <div className="text-2xl font-semibold mt-1">{value}</div>
            {hint && <div className="text-xs text-muted-foreground mt-1">{hint}</div>}
          </div>
          <div className="h-10 w-10 rounded-lg bg-primary/10 text-primary grid place-items-center">
            <Icon className="h-5 w-5" />
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

export default function Dashboard() {
  const [stats, setStats] = useState<any>(null);
  const [active, setActive] = useState<any>(null);
  const [next, setNext] = useState<any>(null);
  const [recent, setRecent] = useState<any[]>([]);
  const [breakdown, setBreakdown] = useState<{ name: string; value: number; key: string }[]>([]);

  async function load() {
    const nowIso = new Date().toISOString();
    const todayIso = new Date(Date.now() - 86400000).toISOString();

    const [{ count: total }, { count: windows }, { count: running }, { count: today }, runningC, scheduledC, recentC, allCust] = await Promise.all([
      supabase.from("customers").select("*", { count: "exact", head: true }),
      supabase.from("customers").select("*", { count: "exact", head: true }).gt("window_expires_at", nowIso),
      supabase.from("campaigns").select("*", { count: "exact", head: true }).eq("status", "running"),
      supabase.from("message_logs").select("*", { count: "exact", head: true }).eq("direction", "outbound").gte("created_at", todayIso),
      supabase.from("campaigns").select("*").eq("status", "running").order("last_batch_at", { ascending: false, nullsFirst: false }).limit(1).maybeSingle(),
      supabase.from("campaigns").select("*").eq("status", "scheduled").order("scheduled_at", { ascending: true }).limit(1).maybeSingle(),
      supabase.from("campaigns").select("*").order("created_at", { ascending: false }).limit(5),
      supabase.from("customers").select("lead_status"),
    ]);

    setStats({ total: total ?? 0, windows: windows ?? 0, running: running ?? 0, today: today ?? 0 });
    setActive(runningC.data);
    setNext(scheduledC.data);
    setRecent(recentC.data ?? []);

    const counts: Record<string, number> = {};
    LEAD_STATUSES.forEach((k) => (counts[k] = 0));
    (allCust.data ?? []).forEach((c: any) => { counts[c.lead_status] = (counts[c.lead_status] ?? 0) + 1; });
    setBreakdown(LEAD_STATUSES.map((k) => ({ key: k, name: LEAD_LABELS[k], value: counts[k] })).filter((b) => b.value > 0));
  }

  useEffect(() => {
    load();
    const t = setInterval(load, 60000);
    return () => clearInterval(t);
  }, []);

  return (
    <div className="p-4 md:p-8 space-y-6 max-w-[1400px] mx-auto">
      <div>
        <h1 className="text-2xl font-semibold">Dashboard</h1>
        <p className="text-sm text-muted-foreground">Overview of your campaigns and customers.</p>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {stats ? (
          <>
            <StatCard icon={Users} label="Total Customers" value={stats.total} />
            <StatCard icon={Clock} label="Active 24h Windows" value={stats.windows} hint="Eligible for RESPONSE messages" />
            <StatCard icon={Activity} label="Campaigns Running" value={stats.running} />
            <StatCard icon={Send} label="Messages Sent Today" value={stats.today} />
          </>
        ) : (
          Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-[100px]" />)
        )}
      </div>

      <div className="grid lg:grid-cols-2 gap-4">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Active Campaign</CardTitle>
          </CardHeader>
          <CardContent>
            {active ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div className="font-medium">{active.name}</div>
                  <Badge variant="outline" className={STATUS_COLORS[active.status]}>{active.status}</Badge>
                </div>
                <p className="text-sm text-muted-foreground line-clamp-2">{active.message_text}</p>
                <Progress value={active.total_recipients ? (active.sent_count / active.total_recipients) * 100 : 0} />
                <div className="grid grid-cols-4 gap-2 text-center text-xs">
                  <div><div className="text-base font-semibold">{active.sent_count}</div><div className="text-muted-foreground">Sent</div></div>
                  <div><div className="text-base font-semibold">{Math.max(0, active.total_recipients - active.sent_count - active.failed_count - active.skipped_count)}</div><div className="text-muted-foreground">Pending</div></div>
                  <div><div className="text-base font-semibold">{active.failed_count}</div><div className="text-muted-foreground">Failed</div></div>
                  <div><div className="text-base font-semibold">{active.skipped_count}</div><div className="text-muted-foreground">Skipped</div></div>
                </div>
                <div className="flex gap-2">
                  <Button asChild size="sm" variant="outline"><Link to={`/campaigns/${active.id}`}>View details</Link></Button>
                </div>
              </div>
            ) : (
              <div className="text-sm text-muted-foreground py-6 text-center">No campaigns running.</div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-base">Customer Segments</CardTitle></CardHeader>
          <CardContent>
            {breakdown.length === 0 ? (
              <div className="text-sm text-muted-foreground py-6 text-center">No customers yet.</div>
            ) : (
              <div className="grid grid-cols-2 gap-4 items-center">
                <div className="h-[180px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={breakdown} dataKey="value" nameKey="name" innerRadius={45} outerRadius={75} paddingAngle={2}>
                        {breakdown.map((b) => <Cell key={b.key} fill={LEAD_HEX[b.key]} />)}
                      </Pie>
                      <Tooltip />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <div className="space-y-1.5 text-sm">
                  {breakdown.map((b) => (
                    <Link
                      to={`/customers?status=${b.key}`}
                      key={b.key}
                      className="flex items-center gap-2 hover:bg-muted/50 rounded-md px-1 py-0.5 transition-colors"
                    >
                      <span className="h-2.5 w-2.5 rounded-sm" style={{ background: LEAD_HEX[b.key] }} />
                      <span className="flex-1">{b.name}</span>
                      <span className="text-muted-foreground">{b.value}</span>
                    </Link>
                  ))}
                </div>
              </div>
            )}

            <div className="mt-4 pt-4 border-t">
              <div className="text-xs text-muted-foreground mb-1">Next Scheduled Campaign</div>
              {next ? (
                <Link to={`/campaigns/${next.id}`} className="block hover:underline">
                  <div className="font-medium">{next.name}</div>
                  <div className="text-xs text-muted-foreground">{fmtDhaka(next.scheduled_at)}</div>
                </Link>
              ) : (
                <div className="text-sm text-muted-foreground">None scheduled.</div>
              )}
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="flex-row items-center justify-between">
          <CardTitle className="text-base">Recent Campaigns</CardTitle>
          <Button asChild size="sm" variant="outline"><Link to="/campaigns">View all</Link></Button>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="text-left p-3">Name</th>
                  <th className="text-left p-3">Status</th>
                  <th className="text-left p-3">Recipients</th>
                  <th className="text-left p-3">Progress</th>
                  <th className="text-left p-3">Created</th>
                </tr>
              </thead>
              <tbody>
                {recent.length === 0 ? (
                  <tr><td colSpan={5} className="p-8 text-center text-muted-foreground">No campaigns yet. <Link to="/campaigns" className="text-primary hover:underline">Create your first.</Link></td></tr>
                ) : recent.map((c) => (
                  <tr key={c.id} className="border-t hover:bg-muted/30">
                    <td className="p-3"><Link to={`/campaigns/${c.id}`} className="hover:underline font-medium">{c.name}</Link></td>
                    <td className="p-3"><Badge variant="outline" className={STATUS_COLORS[c.status]}>{c.status}</Badge></td>
                    <td className="p-3">{c.total_recipients}</td>
                    <td className="p-3 w-48">
                      <div className="flex items-center gap-2">
                        <Progress value={c.total_recipients ? (c.sent_count / c.total_recipients) * 100 : 0} className="h-2" />
                        <span className="text-xs text-muted-foreground">{c.sent_count}/{c.total_recipients}</span>
                      </div>
                    </td>
                    <td className="p-3 text-muted-foreground">{fmtDhaka(c.created_at, "dd MMM, hh:mm a")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
