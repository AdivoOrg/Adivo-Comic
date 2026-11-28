import { FloatingNav } from "@/components/FloatingNav";
import { SiteHeader } from "@/components/SiteHeader";

export function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <>
      <SiteHeader />
      <main className="page">{children}</main>
      <FloatingNav />
    </>
  );
}
