"use client";

import { useAuthContext } from "@/contexts/AuthProvider";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { PageMessage } from "@/components/AppShell";

export default function Home() {
  const { session, isLoading } = useAuthContext();
  const router = useRouter();

  useEffect(() => {
    if (!isLoading) {
      if (session) {
        router.push("/dashboard");
      } else {
        router.push("/login");
      }
    }
  }, [session, isLoading, router]);

  return (
    <PageMessage loading />
  );
}
