"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { recordInAppPath } from "@/lib/useSafeBack";

export function RouteRecorder() {
  const pathname = usePathname();

  useEffect(() => {
    recordInAppPath(pathname);
  }, [pathname]);

  return null;
}
