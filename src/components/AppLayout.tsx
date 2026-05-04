import { NavLink, Outlet, useNavigate } from "react-router-dom";
import {
  LayoutDashboard, Users, Megaphone, LogOut, MessageSquareDot,
  Calendar, BellRing, FileText, Settings as SettingsIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { useState } from "react";
import NotificationBell from "@/components/NotificationBell";
import ThemeToggle from "@/components/ThemeToggle";

const items = [
  { to: "/", label: "Dashboard", icon: LayoutDashboard, end: true },
  { to: "/customers", label: "Customers", icon: Users },
  { to: "/campaigns", label: "Campaigns", icon: Megaphone },
  { to: "/schedule", label: "Schedule", icon: Calendar },
  { to: "/otn", label: "OTN Manager", icon: BellRing },
  { to: "/logs", label: "Message Logs", icon: FileText },
  { to: "/settings", label: "Settings", icon: SettingsIcon },
];

export default function AppLayout() {
  const session = useAuth();
  const nav = useNavigate();
  const [open, setOpen] = useState(false);

  const initial = session?.user?.email?.[0]?.toUpperCase() ?? "A";

  return (
    <div className="min-h-screen flex w-full bg-background">
      {/* Mobile top bar */}
      <div className="md:hidden fixed top-0 inset-x-0 z-30 h-12 bg-sidebar text-sidebar-foreground flex items-center justify-between px-3 border-b border-sidebar-border">
        <div className="flex items-center gap-2 font-semibold"><MessageSquareDot className="h-5 w-5 text-primary" /> MsgFlow</div>
        <div className="flex items-center gap-1">
          <ThemeToggle />
          <NotificationBell />
          <Button variant="ghost" size="sm" onClick={() => setOpen((v) => !v)} className="text-sidebar-foreground hover:bg-sidebar-accent">Menu</Button>
        </div>
      </div>

      {/* Mobile overlay */}
      {open && (
        <div className="md:hidden fixed inset-0 z-10 bg-black/40 mt-12" onClick={() => setOpen(false)} />
      )}

      <aside className={`${open ? "block" : "hidden"} md:flex fixed md:sticky md:top-0 left-0 z-20 w-64 md:w-60 h-[calc(100vh-3rem)] md:h-screen bg-sidebar text-sidebar-foreground flex-col mt-12 md:mt-0`}>
        <div className="hidden md:flex h-16 items-center gap-2 px-5 font-semibold text-lg">
          <MessageSquareDot className="h-6 w-6 text-primary" />
          MsgFlow
        </div>
        <nav className="flex-1 flex flex-col gap-1 p-3 overflow-y-auto">
          {items.map((it) => (
            <NavLink
              key={it.to}
              to={it.to}
              end={it.end}
              onClick={() => setOpen(false)}
              className={({ isActive }) =>
                `flex items-center gap-3 px-3 py-2 rounded-md text-sm transition-colors ${
                  isActive
                    ? "bg-sidebar-accent text-sidebar-foreground font-medium"
                    : "text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground"
                }`
              }
            >
              <it.icon className="h-4 w-4" />
              {it.label}
            </NavLink>
          ))}
        </nav>

        <div className="p-3">
          <div className="flex items-center gap-2 px-2 py-2 rounded-lg hover:bg-sidebar-accent/60 transition-colors">
            <div className="h-9 w-9 shrink-0 rounded-full bg-primary text-primary-foreground grid place-items-center text-sm font-semibold">{initial}</div>
            <div className="min-w-0 flex-1">
              <div className="text-xs font-medium text-sidebar-foreground truncate">Admin</div>
              <div className="text-[11px] text-sidebar-foreground/60 truncate">{session?.user?.email}</div>
            </div>
            <Button
              size="icon"
              variant="ghost"
              className="h-8 w-8 shrink-0 text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground"
              onClick={async () => { await supabase.auth.signOut(); nav("/auth"); }}
              aria-label="Sign out"
              title="Sign out"
            >
              <LogOut className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </aside>

      <main className="flex-1 min-w-0 pt-12 md:pt-0">
        <div className="hidden md:flex justify-end items-center gap-1 px-4 pt-3">
          <ThemeToggle />
          <NotificationBell />
        </div>
        <Outlet />
      </main>
    </div>
  );
}
