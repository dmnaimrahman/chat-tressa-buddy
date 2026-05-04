import { useEffect, useState } from "react";
import { Navigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import type { Session } from "@supabase/supabase-js";

export function useAuth() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  useEffect(() => {
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    return () => sub.subscription.unsubscribe();
  }, []);
  return session;
}

export function useIsAdmin() {
  const session = useAuth();
  const [isAdmin, setIsAdmin] = useState<boolean | undefined>(undefined);
  useEffect(() => {
    if (session === undefined) return;
    if (!session) { setIsAdmin(false); return; }
    supabase.rpc("is_current_user_admin").then(({ data }) => setIsAdmin(!!data));
  }, [session]);
  return { session, isAdmin };
}

export function RequireAuth({ children }: { children: React.ReactNode }) {
  const { session, isAdmin } = useIsAdmin();
  if (session === undefined || (session && isAdmin === undefined)) {
    return <div className="min-h-screen grid place-items-center text-muted-foreground">Loading…</div>;
  }
  if (!session) return <Navigate to="/auth" replace />;
  if (!isAdmin) {
    return (
      <div className="min-h-screen grid place-items-center p-6 text-center">
        <div className="space-y-3 max-w-sm">
          <h1 className="text-xl font-semibold">Access denied</h1>
          <p className="text-sm text-muted-foreground">Your account doesn't have admin access. Ask an existing admin to grant it from Settings.</p>
          <button className="text-sm text-primary underline" onClick={async () => { await supabase.auth.signOut(); window.location.href = "/auth"; }}>Sign out</button>
        </div>
      </div>
    );
  }
  return <>{children}</>;
}
