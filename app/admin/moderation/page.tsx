import type { Metadata } from "next";
import { AdminModerationView } from "@/components/admin/AdminModerationView";

export const metadata: Metadata = {
  title: "Admin · Moderation | Adivo Comic",
  robots: { index: false, follow: false }
};

export default function AdminModerationPage() {
  return <AdminModerationView />;
}
