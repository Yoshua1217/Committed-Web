"use client";

import { useAuth } from "@/lib/auth-context";
import AuthScreen from "@/components/auth-screen";
import { localSetupMode } from "@/lib/academics-setup";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

export default function Home() {
  const { user, loading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (!loading && user) {
      const mode = localSetupMode();
      router.replace(mode ? "/dashboard/academics?canvasSetup=" + mode : "/dashboard");
    }
  }, [user, loading, router]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center" style={{ backgroundColor: "var(--background)" }}>
        <div className="text-sm" style={{ color: "var(--secondary)" }}>Loading...</div>
      </div>
    );
  }

  if (!user) {
    return <AuthScreen />;
  }

  return null;
}
