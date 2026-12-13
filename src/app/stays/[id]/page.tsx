import { cache } from "react";
import { unstable_cache } from "next/cache";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { getActivePropertyByIdFromDb } from "@/lib/catalog";
import { Stay } from "@/types";
import StayDetailPage from "./StayDetailClient";

export const revalidate = 60;

interface PageProps {
  params: Promise<{ id: string }>;
}

// Next.js Data Cache (60 seconds across requests)
const getCachedActivePropertyFromDb = unstable_cache(
  async (id: string): Promise<Stay | null> => {
    console.log(`[NEXT_DATA_CACHE MISS] Querying database for stay: ${id}`);
    return await getActivePropertyByIdFromDb(id);
  },
  ["stay-detail-by-id"],
  { revalidate: 60, tags: ["properties"] }
);

/**
 * React cache(): per-request memoization.
 * Guarantees generateMetadata and Page share the exact same lookup during SSR.
 */
export const getStayForPage = cache(async (id: string): Promise<Stay | null> => {
  console.log(`[REACT_CACHE READ] Resolving stay ${id} for SSR pass`);
  try {
    return await getCachedActivePropertyFromDb(id);
  } catch (err: any) {
    // Fallback if incrementalCache is not mounted (e.g. standalone test environment)
    if (err?.message?.includes("incrementalCache missing") || process.env.NODE_ENV === "test") {
      console.log(`[STAY_DIRECT_READ] Test or direct fallback for stay: ${id}`);
      return await getActivePropertyByIdFromDb(id);
    }
    throw err;
  }
});

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { id } = await params;
  const stay = await getStayForPage(id);
  if (!stay) {
    return {
      title: "Stay Not Found | Payana",
      description: "The requested stay is not available on Payana.",
    };
  }

  const coverPhoto = stay.image || stay.gallery?.[0] || "/og-image.jpg";
  const location = stay.destination || stay.state || "Karnataka";

  return {
    title: `${stay.title} | Payana`,
    description: stay.description ? stay.description.slice(0, 160) : `Book ${stay.title} in ${location}`,
    openGraph: {
      title: stay.title,
      description: stay.description ? stay.description.slice(0, 160) : `Book ${stay.title} on Payana`,
      images: coverPhoto ? [{ url: coverPhoto }] : [],
    },
  };
}

export default async function Page({ params }: PageProps) {
  const { id } = await params;
  const stay = await getStayForPage(id);

  if (!stay) {
    notFound();
  }

  return <StayDetailPage initialStay={stay} />;
}
