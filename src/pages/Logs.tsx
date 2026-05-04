import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { downloadCsv, fmtDhaka, maskPsid } from "@/lib/msgflow";
import { Download, FileText, Search } from "lucide-react";
import PageNav from "@/components/PageNav";

const PAGE_SIZE = 25;

export default function Logs() {
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [direction, setDirection] = useState<"all" | "inbound" | "outbound">("all");
  const [policy, setPolicy] = useState<string>("all");
  const [search, setSearch] = useState("");

  async function loadPage(reset = false) {
    setLoading(true);
    const p = reset ? 0 : page;
    let q = supabase.from("message_logs").select("*, customers(name, fb_psid), campaigns(name)").order("created_at", { ascending: false });
    if (direction !== "all") q = q.eq("direction", direction);
    if (policy !== "all") q = q.eq("policy_used", policy);
    if (search) q = q.or(`fb_psid.ilike.%${search}%,message_text.ilike.%${search}%`);
    q = q.range(p * PAGE_SIZE, p * PAGE_SIZE + PAGE_SIZE - 1);
    const { data } = await q;
    setRows(reset ? (data ?? []) : [...rows, ...(data ?? [])]);
    setHasMore((data?.length ?? 0) === PAGE_SIZE);
    if (reset) setPage(0);
    setLoading(false);
  }

  useEffect(() => { loadPage(true); /* eslint-disable-next-line */ }, [direction, policy]);

  function exportCsv() {
    downloadCsv("message-logs.csv", rows.map((r) => ({
      created_at: r.created_at, direction: r.direction, fb_psid: r.fb_psid,
      customer_name: r.customers?.name ?? "", campaign: r.campaigns?.name ?? "",
      policy_used: r.policy_used, fb_message_id: r.fb_message_id, message_text: r.message_text,
    })));
  }

  return (
    <div className="p-4 md:p-8 max-w-[1500px] mx-auto space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-semibold flex items-center gap-2"><FileText className="h-6 w-6" /> Message Logs</h1>
          <p className="text-sm text-muted-foreground">All inbound and outbound Messenger activity.</p>
        </div>
        <Button variant="outline" size="sm" onClick={exportCsv}><Download className="h-4 w-4 mr-1.5" /> Export view</Button>
      </div>

      <Card>
        <CardContent className="p-3 flex flex-wrap items-center gap-2">
          <Tabs value={direction} onValueChange={(v) => setDirection(v as any)}>
            <TabsList>
              <TabsTrigger value="all">All</TabsTrigger>
              <TabsTrigger value="inbound">Inbound</TabsTrigger>
              <TabsTrigger value="outbound">Outbound</TabsTrigger>
            </TabsList>
          </Tabs>
          <Select value={policy} onValueChange={setPolicy}>
            <SelectTrigger className="w-48"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All policies</SelectItem>
              <SelectItem value="24h_window">24h Window</SelectItem>
              <SelectItem value="otn">OTN</SelectItem>
              <SelectItem value="tag_post_purchase">Post Purchase</SelectItem>
              <SelectItem value="tag_confirmed_event">Confirmed Event</SelectItem>
            </SelectContent>
          </Select>
          <div className="relative flex-1 min-w-[200px] max-w-md">
            <Search className="h-4 w-4 absolute left-2 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <Input className="pl-8" placeholder="Search PSID or message…" value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && loadPage(true)} />
          </div>
          <Button size="sm" variant="secondary" onClick={() => loadPage(true)}>Search</Button>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-0 overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/60 text-xs uppercase text-muted-foreground">
              <tr>
                <th className="text-left p-3">When</th>
                <th className="text-left p-3">Direction</th>
                <th className="text-left p-3">Customer</th>
                <th className="text-left p-3">Campaign</th>
                <th className="text-left p-3">Policy</th>
                <th className="text-left p-3">Message</th>
              </tr>
            </thead>
            <tbody>
              {loading && rows.length === 0 ? (
                Array.from({ length: 5 }).map((_, i) => <tr key={i} className="border-t"><td colSpan={6} className="p-3"><Skeleton className="h-6 w-full" /></td></tr>)
              ) : rows.length === 0 ? (
                <tr><td colSpan={6} className="p-12 text-center text-muted-foreground">No messages match these filters.</td></tr>
              ) : rows.map((r) => (
                <tr key={r.id} className="border-t hover:bg-muted/30 align-top">
                  <td className="p-3 text-xs text-muted-foreground whitespace-nowrap">{fmtDhaka(r.created_at, "dd MMM, hh:mm a")}</td>
                  <td className="p-3">
                    <Badge variant="outline" className={r.direction === "inbound"
                      ? "bg-status-scheduled/15 text-status-scheduled border-status-scheduled/30"
                      : "bg-status-done/15 text-status-done border-status-done/30"}>
                      {r.direction}
                    </Badge>
                  </td>
                  <td className="p-3">
                    <div className="font-medium">{r.customers?.name ?? <span className="text-muted-foreground">Unknown</span>}</div>
                    <div className="font-mono text-xs text-muted-foreground">{maskPsid(r.fb_psid)}</div>
                  </td>
                  <td className="p-3 text-xs">{r.campaigns?.name ?? <span className="text-muted-foreground">—</span>}</td>
                  <td className="p-3 text-xs">{r.policy_used ?? "—"}</td>
                  <td className="p-3 text-xs max-w-md whitespace-pre-wrap break-words">{r.message_text}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {hasMore && (
            <div className="p-3 text-center border-t">
              <Button variant="outline" size="sm" onClick={() => { setPage(page + 1); setTimeout(() => loadPage(false), 0); }}>Load more</Button>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
