import { Suspense } from "react";
import { ReaderView } from "@/components/ReaderView";

interface ReadPageProps {
  params: Promise<{ comicId: string; chapterId: string }>;
  searchParams: Promise<{ lang?: string; page?: string }>;
}

function parsePage(value: string | undefined): number | null {
  if (!value) return null;
  const parsed = Number.parseInt(value, 10);
  if (Number.isNaN(parsed) || parsed < 0) return null;
  return parsed;
}

export default async function ReadPage({ params, searchParams }: ReadPageProps) {
  const { comicId, chapterId } = await params;
  const { lang, page } = await searchParams;
  return (
    <Suspense fallback={null}>
      <ReaderView
        comicId={comicId}
        chapterId={chapterId}
        lang={lang ?? null}
        resumePage={parsePage(page)}
      />
    </Suspense>
  );
}
