"use client";

import { useAuth } from "@/lib/auth-context";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import Navigation from "@/components/navigation";
import { localSetupMode } from "@/lib/academics-setup";

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { user, loading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (!loading && !user) {
      const mode = window.location.pathname === "/dashboard/academics" && localSetupMode();
      router.replace(mode ? "/?canvasSetup=" + mode : "/");
    }
  }, [user, loading, router]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center" style={{ backgroundColor: "var(--background)" }}>
        <div className="text-sm" style={{ color: "var(--secondary)" }}>Loading...</div>
      </div>
    );
  }

  if (!user) return null;

  return (
    <div className="min-h-screen" style={{ backgroundColor: "var(--background)" }}>
      <Navigation />
      <main className="dashboard-content sidebar-offset mobile-nav-offset min-h-screen">
        {children}
      </main>
    </div>
  );
}
