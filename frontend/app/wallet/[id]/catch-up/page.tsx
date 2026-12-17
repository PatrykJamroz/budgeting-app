"use client";

import { useEffect } from "react";
import { useParams, useRouter } from "next/navigation";

/** Catch-up entry is now part of the wallet page. Old links land there. */
export default function CatchUpRedirect() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  useEffect(() => {
    router.replace(`/wallet/${params.id}`);
  }, [params.id, router]);
  return null;
}
