import type { Metadata } from "next";
import { Suspense } from "react";
import { PublicProfileView } from "@/components/PublicProfileView";

interface PublicProfilePageProps {
  params: Promise<{ username: string }>;
}

export const metadata: Metadata = {
  title: "Reader profile · Adivo Comic"
};

export default async function PublicProfilePage({ params }: PublicProfilePageProps) {
  const { username } = await params;
  return (
    <Suspense fallback={null}>
      <PublicProfileView username={decodeURIComponent(username)} />
    </Suspense>
  );
}
