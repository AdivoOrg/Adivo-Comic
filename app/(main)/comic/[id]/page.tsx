import { Suspense } from "react";
import { ComicDetailView } from "@/components/ComicDetailView";

interface ComicPageProps {
  params: Promise<{ id: string }>;
}

export default async function ComicPage({ params }: ComicPageProps) {
  const { id } = await params;
  return (
    <Suspense fallback={null}>
      <ComicDetailView comicId={id} />
    </Suspense>
  );
}
