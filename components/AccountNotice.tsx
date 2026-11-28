"use client";

import { X } from "lucide-react";
import { useAccount } from "@/lib/useAccount";

export function AccountNotice() {
  const { notice, dismissNotice } = useAccount();
  if (!notice) return null;
  return (
    <div className="account-notice" role="status">
      <span>{notice}</span>
      <button className="icon-btn-inline" type="button" aria-label="Dismiss message" onClick={dismissNotice}>
        <X size={15} />
      </button>
    </div>
  );
}
