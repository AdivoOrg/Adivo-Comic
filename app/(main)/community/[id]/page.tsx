import type { Metadata } from "next";
import { Suspense } from "react";
import { ThreadView } from "@/components/ThreadView";

interface ThreadPageProps {
  params: Promise<{ id: string }>;
}

export const metadata: Metadata = {
  title: "Discussion · Adivo Comic"
};

export default async function ThreadPage({ params }: ThreadPageProps) {
  const { id } = await params;
  return (
    <Suspense fallback={null}>
      <ThreadView threadId={decodeURIComponent(id)} />
    </Suspense>
  );
}
