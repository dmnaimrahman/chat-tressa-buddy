import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "sonner";
import { fmtDhaka } from "@/lib/msgflow";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Trash2, Plus, Webhook, Copy, Bot } from "lucide-react";

export default function Settings() {
  const [cfg, setCfg] = useState<any>(null);
  const [admins, setAdmins] = useState<any[] | null>(null);
  const [newEmail, setNewEmail] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [secretStatus, setSecretStatus] = useState<any>(null);
  const [pageTokenInput, setPageTokenInput] = useState("");
  const [appSecretInput, setAppSecretInput] = useState("");

  async function loadCfg() {
    const { data } = await supabase
      .from("app_config")
      .select("id, fb_page_id, webhook_verify_token, sandbox_mode, system_shutdown, ai_auto_reply_enabled, ai_human_handover_minutes, ai_system_prompt")
      .limit(1)
      .maybeSingle();
    setCfg(
      data ?? {
        fb_page_id: "",
        webhook_verify_token: "",
        sandbox_mode: true,
        system_shutdown: false,
        ai_auto_reply_enabled: false,
        ai_human_handover_minutes: 60,
        ai_system_prompt: "",
      }
    );
  }
  async function loadAdmins() {
    const { data, error } = await supabase.functions.invoke("list-admins");
    if (error) toast.error(error.message);
    setAdmins(data?.admins ?? []);
  }
  async function loadSecretStatus() {
    const { data, error } = await supabase.functions.invoke("fb-secrets-status");
    if (!error) setSecretStatus(data);
  }
  useEffect(() => { loadCfg(); loadAdmins(); loadSecretStatus(); }, []);

  async function saveCfg() {
    setBusy(true);
    const handoverMins = Math.max(1, Math.min(1440, Number(cfg.ai_human_handover_minutes) || 60));
    const payload = {
      fb_page_id: cfg.fb_page_id || null,
      webhook_verify_token: cfg.webhook_verify_token || null,
      sandbox_mode: !!cfg.sandbox_mode,
      system_shutdown: !!cfg.system_shutdown,
      ai_auto_reply_enabled: !!cfg.ai_auto_reply_enabled,
      ai_human_handover_minutes: handoverMins,
      ai_system_prompt: cfg.ai_system_prompt?.trim() ? cfg.ai_system_prompt : null,
      updated_at: new Date().toISOString(),
    };
    let error;
    if (cfg.id) ({ error } = await supabase.from("app_config").update(payload).eq("id", cfg.id));
    else ({ error } = await supabase.from("app_config").insert(payload));
    setBusy(false);
    if (error) toast.error(error.message);
    else { toast.success("Settings saved"); loadCfg(); }
  }

  async function saveSecrets() {
    if (!pageTokenInput && !appSecretInput) {
      toast.error("Enter at least one secret to update");
      return;
    }
    setBusy(true);
    const body: Record<string, string> = {};
    if (pageTokenInput) body.fb_page_token = pageTokenInput;
    if (appSecretInput) body.fb_app_secret = appSecretInput;
    const { data, error } = await supabase.functions.invoke("fb-secrets-set", { body });
    setBusy(false);
    if (error || data?.error) return toast.error(error?.message || data?.error);
    toast.success("Encrypted & stored securely");
    setPageTokenInput(""); setAppSecretInput("");
    loadSecretStatus();
  }

  async function addAdmin(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const { data, error } = await supabase.functions.invoke("admin-invite", {
      body: { email: newEmail, password: newPassword },
    });
    setBusy(false);
    if (error || data?.error) return toast.error(error?.message || data?.error);
    toast.success(`Admin ${newEmail} created`);
    setNewEmail(""); setNewPassword("");
    loadAdmins();
  }

  async function removeAdmin(user_id: string) {
    const { data, error } = await supabase.functions.invoke("admin-revoke", { body: { user_id } });
    if (error || data?.error) return toast.error(error?.message || data?.error);
    toast.success("Admin removed");
    loadAdmins();
  }

  const webhookUrl = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/fb-webhook`;

  return (
    <div className="p-4 md:p-8 max-w-4xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Settings</h1>
        <p className="text-sm text-muted-foreground">Configure Facebook integration and manage admin access.</p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2"><Webhook className="h-4 w-4" /> Facebook Integration</CardTitle>
          <CardDescription>Page tokens are stored as platform secrets. These fields configure the public webhook.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {!cfg ? <Skeleton className="h-32" /> : (
            <>
              <div className="space-y-1.5">
                <Label>Webhook URL (paste into Meta Developer Console)</Label>
                <div className="flex gap-2">
                  <Input readOnly value={webhookUrl} className="font-mono text-xs" />
                  <Button variant="outline" onClick={() => { navigator.clipboard.writeText(webhookUrl); toast.success("Copied"); }}>
                    <Copy className="h-4 w-4" />
                  </Button>
                </div>
              </div>
              <div className="grid sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label>Facebook Page ID</Label>
                  <Input value={cfg.fb_page_id ?? ""} onChange={(e) => setCfg({ ...cfg, fb_page_id: e.target.value })} placeholder="e.g. 1234567890" />
                </div>
                <div className="space-y-1.5">
                  <Label>Webhook Verify Token</Label>
                  <Input value={cfg.webhook_verify_token ?? ""} onChange={(e) => setCfg({ ...cfg, webhook_verify_token: e.target.value })} placeholder="Random string" />
                </div>
              <div className="sm:col-span-2 space-y-3 p-3 border rounded-lg bg-muted/30">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div>
                    <div className="font-medium text-sm">Encrypted Facebook Secrets</div>
                    <div className="text-xs text-muted-foreground">
                      Stored AES-GCM encrypted. Values are never sent back to the browser.
                    </div>
                  </div>
                  {secretStatus?.updated_at && (
                    <Badge variant="secondary" className="text-xs">
                      Updated {fmtDhaka(secretStatus.updated_at, "dd MMM, hh:mm a")}
                    </Badge>
                  )}
                </div>
                <div className="grid sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label className="text-xs">Page Access Token</Label>
                    <div className="text-xs text-muted-foreground">
                      {secretStatus?.page_token
                        ? <>Set · ends in <span className="font-mono">…{secretStatus.page_token.last4}</span></>
                        : <span className="text-amber-600">Not set</span>}
                    </div>
                    <Input type="password" autoComplete="off" value={pageTokenInput}
                      onChange={(e) => setPageTokenInput(e.target.value)}
                      placeholder="EAAG… (paste to replace)" />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs">App Secret</Label>
                    <div className="text-xs text-muted-foreground">
                      {secretStatus?.app_secret
                        ? <>Set · ends in <span className="font-mono">…{secretStatus.app_secret.last4}</span></>
                        : <span className="text-amber-600">Not set</span>}
                    </div>
                    <Input type="password" autoComplete="off" value={appSecretInput}
                      onChange={(e) => setAppSecretInput(e.target.value)}
                      placeholder="App secret (paste to replace)" />
                  </div>
                </div>
                <div className="flex justify-end">
                  <Button size="sm" variant="secondary" onClick={saveSecrets} disabled={busy}>
                    {busy ? "Encrypting…" : "Encrypt & save secrets"}
                  </Button>
                </div>
              </div>
              </div>
              <label className="flex items-center justify-between p-3 border rounded-lg">
                <div>
                  <div className="font-medium text-sm">Sandbox mode</div>
                  <div className="text-xs text-muted-foreground">When ON, campaigns simulate sends instead of calling Facebook/Instagram.</div>
                </div>
                <Switch checked={!!cfg.sandbox_mode} onCheckedChange={(v) => setCfg({ ...cfg, sandbox_mode: v })} />
              </label>
              <label className="flex items-center justify-between p-3 border rounded-lg border-destructive/30 bg-destructive/5">
                <div>
                  <div className="font-medium text-sm">Emergency System Shutdown</div>
                  <div className="text-xs text-muted-foreground">When ON, all cron syncs, AI lead classification, and campaign batches are paused. Turn OFF to activate automation.</div>
                </div>
                <Switch checked={!!cfg.system_shutdown} onCheckedChange={(v) => setCfg({ ...cfg, system_shutdown: v })} />
              </label>
              <div className="flex justify-end">
                <Button onClick={saveCfg} disabled={busy}>{busy ? "Saving…" : "Save settings"}</Button>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2"><Bot className="h-4 w-4" /> AI Live Auto-Reply Agent</CardTitle>
          <CardDescription>Configure real-time AI sales replies for Messenger & Instagram, human handover pause, and the TRESSA knowledge base.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {!cfg ? <Skeleton className="h-40" /> : (
            <>
              <label className="flex items-center justify-between p-3 border rounded-lg cursor-pointer">
                <div className="pr-4">
                  <div className="font-medium text-sm flex items-center gap-2">
                    AI Live Auto-Reply
                    <Badge variant={cfg.ai_auto_reply_enabled ? "default" : "secondary"} className="text-[10px]">
                      {cfg.ai_auto_reply_enabled ? "ON" : "OFF"}
                    </Badge>
                  </div>
                  <div className="text-xs text-muted-foreground">
                    When ON, TRESSA AI replies to incoming Messenger &amp; IG messages in real time using 3-tier failover: Groq → OpenRouter → Gemini.
                  </div>
                </div>
                <Switch
                  checked={!!cfg.ai_auto_reply_enabled}
                  onCheckedChange={(v) => setCfg({ ...cfg, ai_auto_reply_enabled: v })}
                />
              </label>

              <div className="space-y-1.5 max-w-sm">
                <Label htmlFor="ai-handover-minutes">Human Handover Auto-Pause (minutes)</Label>
                <Input
                  id="ai-handover-minutes"
                  type="number"
                  min={1}
                  max={1440}
                  value={cfg.ai_human_handover_minutes ?? 60}
                  onChange={(e) => setCfg({ ...cfg, ai_human_handover_minutes: e.target.value })}
                />
                <p className="text-xs text-muted-foreground">
                  Automatically pauses AI for this customer whenever a human admin replies in Meta Business Suite.
                </p>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="ai-system-prompt">TRESSA Sales Agent Knowledge Base &amp; Prompt</Label>
                <Textarea
                  id="ai-system-prompt"
                  rows={12}
                  value={cfg.ai_system_prompt ?? ""}
                  onChange={(e) => setCfg({ ...cfg, ai_system_prompt: e.target.value })}
                  placeholder="Edit TRESSA prices, pre-order rules, delivery charges, or active offers here. Leave blank to use the built-in default TRESSA prompt."
                  className="font-mono text-xs leading-relaxed min-h-[240px]"
                />
                <p className="text-xs text-muted-foreground">
                  Customizes the live sales agent instructions, pricing, pre-order policies, and offers without redeploying.
                </p>
              </div>

              <div className="flex justify-end">
                <Button onClick={saveCfg} disabled={busy}>{busy ? "Saving…" : "Save settings"}</Button>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Admin Users</CardTitle>
          <CardDescription>Only admins can sign in. The first admin was created automatically.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <form onSubmit={addAdmin} className="grid sm:grid-cols-[1fr_1fr_auto] gap-2 items-end p-3 border rounded-lg bg-muted/30">
            <div className="space-y-1">
              <Label className="text-xs">Email</Label>
              <Input type="email" required value={newEmail} onChange={(e) => setNewEmail(e.target.value)} placeholder="new-admin@example.com" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Temporary password</Label>
              <Input type="text" required minLength={6} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder="At least 6 characters" />
            </div>
            <Button type="submit" disabled={busy}><Plus className="h-4 w-4 mr-1.5" /> Add admin</Button>
          </form>

          <div className="border rounded-lg overflow-hidden">
            <table className="w-full text-sm">
              <thead className="bg-muted/60 text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="text-left p-3">Email</th>
                  <th className="text-left p-3">Added</th>
                  <th className="text-left p-3">Last sign-in</th>
                  <th className="text-right p-3">Actions</th>
                </tr>
              </thead>
              <tbody>
                {admins === null ? (
                  <tr><td colSpan={4} className="p-3"><Skeleton className="h-6 w-full" /></td></tr>
                ) : admins.length === 0 ? (
                  <tr><td colSpan={4} className="p-6 text-center text-muted-foreground">No admins.</td></tr>
                ) : admins.map((a) => (
                  <tr key={a.user_id} className="border-t">
                    <td className="p-3 font-medium">
                      {a.email ?? <span className="text-muted-foreground">(no email)</span>}
                      {a.is_self && <Badge variant="secondary" className="ml-2">You</Badge>}
                    </td>
                    <td className="p-3 text-xs text-muted-foreground">{fmtDhaka(a.created_at, "dd MMM yyyy")}</td>
                    <td className="p-3 text-xs text-muted-foreground">{a.last_sign_in_at ? fmtDhaka(a.last_sign_in_at, "dd MMM, hh:mm a") : "—"}</td>
                    <td className="p-3 text-right">
                      {!a.is_self && (
                        <AlertDialog>
                          <AlertDialogTrigger asChild>
                            <Button size="icon" variant="ghost"><Trash2 className="h-4 w-4 text-destructive" /></Button>
                          </AlertDialogTrigger>
                          <AlertDialogContent>
                            <AlertDialogHeader>
                              <AlertDialogTitle>Remove this admin?</AlertDialogTitle>
                              <AlertDialogDescription>{a.email} will lose access immediately and their account will be deleted.</AlertDialogDescription>
                            </AlertDialogHeader>
                            <AlertDialogFooter>
                              <AlertDialogCancel>Cancel</AlertDialogCancel>
                              <AlertDialogAction onClick={() => removeAdmin(a.user_id)} className="bg-destructive text-destructive-foreground">Remove</AlertDialogAction>
                            </AlertDialogFooter>
                          </AlertDialogContent>
                        </AlertDialog>
                      )}
                    </td>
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
