import { useState, useMemo } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";
import { Loader2, Copy, Download, RotateCcw, Sparkles } from "lucide-react";

type Status = "confirmed" | "hot_lead" | "cold";
interface Result {
  customer_label: string;
  status: Status;
  key_signal: string;
  followup_message: string;
}

const STATUS_META: Record<Status, { label: string; cls: string; dot: string }> = {
  confirmed: { label: "Confirmed", cls: "bg-confirmed/15 text-confirmed border-confirmed/30", dot: "bg-confirmed" },
  hot_lead:  { label: "Hot Lead",  cls: "bg-hot-lead/15 text-hot-lead border-hot-lead/30",   dot: "bg-hot-lead" },
  cold:      { label: "Cold",      cls: "bg-cold/15 text-cold border-cold/30",                dot: "bg-cold" },
};

const Index = () => {
  const [text, setText] = useState("");
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState<Result[] | null>(null);
  const [filter, setFilter] = useState<"all" | Status>("all");

  const counts = useMemo(() => {
    const c = { confirmed: 0, hot_lead: 0, cold: 0 };
    results?.forEach(r => { c[r.status]++; });
    return c;
  }, [results]);

  const filtered = useMemo(
    () => results?.filter(r => filter === "all" || r.status === filter) ?? [],
    [results, filter]
  );

  const analyze = async () => {
    if (!text.trim()) { toast.error("Please paste at least one conversation."); return; }
    setLoading(true);
    setResults(null);
    try {
      const { data, error } = await supabase.functions.invoke("analyze-conversations", {
        body: { conversations: text },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      setResults(data.results ?? []);
    } catch (e: any) {
      toast.error(e.message || "Analysis failed — please try again");
    } finally {
      setLoading(false);
    }
  };

  const reset = () => { setText(""); setResults(null); setFilter("all"); };

  const exportCSV = () => {
    if (!results?.length) return;
    const escape = (v: string) => `"${(v ?? "").replace(/"/g, '""')}"`;
    const rows = [
      ["Customer", "Status", "Key Signal", "Follow-up Message"],
      ...results.map(r => [r.customer_label, STATUS_META[r.status].label, r.key_signal, r.followup_message]),
    ];
    const csv = rows.map(r => r.map(escape).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `tressa-analysis-${Date.now()}.csv`; a.click();
    URL.revokeObjectURL(url);
  };

  const copyFollowup = async (msg: string) => {
    await navigator.clipboard.writeText(msg);
    toast.success("Follow-up copied");
  };

  return (
    <div className="min-h-screen bg-background">
      <div className="max-w-5xl mx-auto px-4 py-8 md:py-12">
        <header className="mb-8">
          <div className="flex items-center gap-2 mb-2">
            <Sparkles className="w-5 h-5 text-primary" />
            <span className="text-primary text-sm font-medium tracking-wide uppercase">Tressa</span>
          </div>
          <h1 className="text-3xl md:text-4xl font-bold mb-2">Customer Conversation Analyzer</h1>
          <p className="text-muted-foreground">Paste customer chats and let AI categorize each one instantly.</p>
        </header>

        <section className="space-y-3 mb-8">
          <Textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Paste your customer conversation(s) here... You can paste multiple chats, just separate them with a line like --- or Customer 2:"
            className="min-h-[200px] bg-input border-border focus-visible:ring-primary text-base"
          />
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <p className="text-xs text-muted-foreground">Supports Bangla, English, or mixed conversations</p>
            <Button
              onClick={analyze}
              disabled={loading}
              className="bg-primary text-primary-foreground hover:bg-primary/90 font-semibold w-full sm:w-auto"
            >
              {loading ? <><Loader2 className="w-4 h-4 mr-2 animate-spin" /> AI reading your conversations...</> : "Analyze Conversations"}
            </Button>
          </div>
        </section>

        {results && (
          <section className="space-y-6">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {(["confirmed", "hot_lead", "cold"] as Status[]).map(s => (
                <div key={s} className={`rounded-lg border p-4 ${STATUS_META[s].cls}`}>
                  <div className="text-sm opacity-90">{s === "confirmed" ? "Confirmed Orders" : s === "hot_lead" ? "Hot Leads" : "Cold / Not Interested"}</div>
                  <div className="text-3xl font-bold mt-1">{counts[s]}</div>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap gap-2">
                {([
                  ["all", "All", results.length],
                  ["confirmed", "Confirmed", counts.confirmed],
                  ["hot_lead", "Hot Leads", counts.hot_lead],
                  ["cold", "Cold", counts.cold],
                ] as const).map(([key, label, count]) => (
                  <button
                    key={key}
                    onClick={() => setFilter(key as any)}
                    className={`px-3 py-1.5 rounded-md text-sm border transition ${
                      filter === key
                        ? "bg-primary text-primary-foreground border-primary"
                        : "bg-card text-foreground border-border hover:border-primary/50"
                    }`}
                  >
                    {label} <span className="opacity-70">({count})</span>
                  </button>
                ))}
              </div>
              <div className="flex gap-2">
                <Button variant="outline" size="sm" onClick={exportCSV} className="border-border">
                  <Download className="w-4 h-4 mr-2" /> Export CSV
                </Button>
                <Button variant="outline" size="sm" onClick={reset} className="border-border">
                  <RotateCcw className="w-4 h-4 mr-2" /> Clear
                </Button>
              </div>
            </div>

            <div className="space-y-3">
              {filtered.length === 0 && (
                <div className="text-center text-muted-foreground py-8">No conversations in this category.</div>
              )}
              {filtered.map((r, i) => {
                const meta = STATUS_META[r.status];
                return (
                  <article key={i} className="bg-card border border-border rounded-lg p-5">
                    <div className="flex items-start justify-between gap-3 mb-3">
                      <h3 className="font-semibold text-lg">{r.customer_label}</h3>
                      <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border ${meta.cls}`}>
                        <span className={`w-1.5 h-1.5 rounded-full ${meta.dot}`} />
                        {meta.label}
                      </span>
                    </div>
                    <div className="text-sm">
                      <span className="text-muted-foreground">Key Signal: </span>
                      <span className="text-foreground">{r.key_signal}</span>
                    </div>
                    {r.status === "hot_lead" && r.followup_message && (
                      <div className="mt-4 p-3 rounded-md bg-background border border-border">
                        <div className="text-xs text-muted-foreground mb-1">Suggested follow-up</div>
                        <p className="text-sm leading-relaxed mb-3">{r.followup_message}</p>
                        <Button size="sm" variant="outline" onClick={() => copyFollowup(r.followup_message)} className="border-border">
                          <Copy className="w-3.5 h-3.5 mr-2" /> Copy Follow-up
                        </Button>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          </section>
        )}
      </div>
    </div>
  );
};

export default Index;
