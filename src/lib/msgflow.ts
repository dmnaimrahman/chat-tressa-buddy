import { formatInTimeZone } from "date-fns-tz";
import { formatDistanceToNow } from "date-fns";

export const TZ = "Asia/Dhaka";

export function fmtDhaka(iso: string | null | undefined, pattern = "dd MMM yyyy, hh:mm a") {
  if (!iso) return "—";
  try {
    return formatInTimeZone(new Date(iso), TZ, pattern) + " BST";
  } catch {
    return "—";
  }
}

export function relTime(iso: string | null | undefined) {
  if (!iso) return "—";
  try {
    return formatDistanceToNow(new Date(iso), { addSuffix: true });
  } catch {
    return "—";
  }
}

export function maskPsid(psid: string | null | undefined) {
  if (!psid) return "—";
  return "…" + psid.slice(-6);
}

export const LEAD_STATUSES = [
  "ordered", "hot_lead", "potential", "info_seeker", "booked", "not_interested", "not_potential", "intake", "qualified", "converted", "inactive",
] as const;

export type LeadStatus = (typeof LEAD_STATUSES)[number];

export const LEAD_LABELS: Record<LeadStatus, string> = {
  ordered: "Ordered",
  hot_lead: "Hot Lead",
  potential: "Potential",
  info_seeker: "Info Seeker",
  booked: "Booked",
  not_interested: "Not Interested",
  not_potential: "Not Potential",
  intake: "Intake",
  qualified: "Qualified",
  converted: "Converted",
  inactive: "Inactive",
};

export const LEAD_COLORS: Record<LeadStatus, string> = {
  ordered: "bg-lead-ordered/15 text-lead-ordered border-lead-ordered/30",
  hot_lead: "bg-lead-booked/15 text-lead-booked border-lead-booked/30",
  potential: "bg-lead-potential/15 text-lead-potential border-lead-potential/30",
  info_seeker: "bg-lead-qualified/15 text-lead-qualified border-lead-qualified/30",
  booked: "bg-lead-booked/15 text-lead-booked border-lead-booked/30",
  not_interested: "bg-lead-not_potential/15 text-lead-not_potential border-lead-not_potential/30",
  not_potential: "bg-lead-not_potential/15 text-lead-not_potential border-lead-not_potential/30",
  intake: "bg-lead-intake/15 text-lead-intake border-lead-intake/30",
  qualified: "bg-lead-qualified/15 text-lead-qualified border-lead-qualified/30",
  converted: "bg-lead-converted/15 text-lead-converted border-lead-converted/30",
  inactive: "bg-lead-inactive/15 text-lead-inactive border-lead-inactive/30",
};

export const STATUS_COLORS: Record<string, string> = {
  draft: "bg-muted text-muted-foreground border-border",
  scheduled: "bg-status-scheduled/15 text-status-scheduled border-status-scheduled/30",
  running: "bg-status-running/15 text-status-running border-status-running/30",
  paused: "bg-status-paused/15 text-status-paused border-status-paused/30",
  completed: "bg-status-done/15 text-status-done border-status-done/30",
  failed: "bg-status-failed/15 text-status-failed border-status-failed/30",
  cancelled: "bg-muted text-muted-foreground border-border",
};

export function downloadCsv(filename: string, rows: any[]) {
  if (!rows.length) return;
  const headers = Object.keys(rows[0]);
  const escape = (v: any) => {
    if (v == null) return "";
    const s = Array.isArray(v) ? v.join("|") : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [headers.join(","), ...rows.map((r) => headers.map((h) => escape(r[h])).join(","))].join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}
