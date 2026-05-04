import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { downloadCsv, fmtDhaka, maskPsid, relTime } from "@/lib/msgflow";
import { BellRing, Download, Search } from "lucide-react";
import PageNav from "@/components/PageNav";

export default function OtnManager() {
  const [rows, setRows] = useState<any[] | null>(null);
  const [stats, setStats] = useState({ total: 0, with_token: 0 });
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(25);

  useEffect(() => { setPage(0); }, [search]);

  async function load() {
    const { data, count } = await supabase
      .from("customers")
      .select("*", { count: "exact" })
      .eq("opted_in_otn", true)
      .order("last_interaction", { ascending: false })
      .limit(500);
    setRows(data ?? []);
    setStats({
      total: count ?? 0,
      with_token: (data ?? []).filter((r) => r.otn_token).length,
    });
  }
  useEffect(() => { load(); }, []);

  const filtered = useMemo(() => (rows ?? []).filter((r) => {
    if (!search) return true;
    const q = search.toLowerCase();
    return (r.name ?? "").toLowerCase().includes(q) || r.fb_psid.includes(q);
  }), [rows, search]);
  const pageRows = filtered.slice(page * pageSize, page * pageSize + pageSize);

  function exportAll() {
    downloadCsv("otn-opted-in.csv", (rows ?? []).map((c) => ({
      fb_psid: c.fb_psid, name: c.name, has_token: !!c.otn_token,
      lead_status: c.lead_status, last_interaction: c.last_interaction,
    })));
  }

  return (
    <div className="p-4 md:p-8 max-w-[1400px] mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-semibold flex items-center gap-2"><BellRing className="h-6 w-6" /> OTN Manager</h1>
        <p className="text-sm text-muted-foreground">Customers who have opted in to One-Time Notifications.</p>
      </div>

      <div className="grid grid-cols-2 gap-4">
        <Card><CardContent className="p-5">
          <div className="text-sm text-muted-foreground">Opted-in Customers</div>
          <div className="text-2xl font-semibold mt-1">{stats.total}</div>
        </CardContent></Card>
        <Card><CardContent className="p-5">
          <div className="text-sm text-muted-foreground">With Available Token</div>
          <div className="text-2xl font-semibold mt-1">{stats.with_token}</div>
          <div className="text-xs text-muted-foreground mt-1">Tokens are consumed once when used in a campaign.</div>
        </CardContent></Card>
      </div>

      <Card>
        <CardHeader className="flex-row items-center justify-between gap-2 flex-wrap">
          <CardTitle className="text-base">Opted-in Customers</CardTitle>
          <div className="flex gap-2">
            <div className="relative">
              <Search className="h-4 w-4 absolute left-2 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input className="pl-8 w-64" placeholder="Search name or PSID" value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
            <Button variant="outline" size="sm" onClick={exportAll}><Download className="h-4 w-4 mr-1.5" /> Export CSV</Button>
          </div>
        </CardHeader>
        <CardContent className="p-0 overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/60 text-xs uppercase text-muted-foreground">
              <tr>
                <th className="text-left p-3">Name</th>
                <th className="text-left p-3">PSID</th>
                <th className="text-left p-3">Token Available</th>
                <th className="text-left p-3">Last Interaction</th>
              </tr>
            </thead>
            <tbody>
              {rows === null ? (
                Array.from({ length: 4 }).map((_, i) => <tr key={i} className="border-t"><td colSpan={4} className="p-3"><Skeleton className="h-6 w-full" /></td></tr>)
              ) : filtered.length === 0 ? (
                <tr><td colSpan={4} className="p-12 text-center text-muted-foreground">No opted-in customers yet.</td></tr>
              ) : pageRows.map((r) => (
                <tr key={r.id} className="border-t hover:bg-muted/30">
                  <td className="p-3 font-medium">{r.name ?? <span className="text-muted-foreground">Unknown</span>}</td>
                  <td className="p-3 font-mono text-xs text-muted-foreground">{maskPsid(r.fb_psid)}</td>
                  <td className="p-3">
                    {r.otn_token
                      ? <Badge className="bg-status-running/15 text-status-running border-status-running/30" variant="outline">Yes</Badge>
                      : <Badge variant="outline">Used</Badge>}
                  </td>
                  <td className="p-3 text-muted-foreground text-xs">{relTime(r.last_interaction)} <span className="opacity-60">· {fmtDhaka(r.last_interaction, "dd MMM, hh:mm a")}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
          {filtered.length > 0 && <PageNav page={page} pageSize={pageSize} total={filtered.length} onChange={setPage} onPageSizeChange={setPageSize} />}
        </CardContent>
      </Card>
    </div>
  );
}
