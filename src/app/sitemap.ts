import { MetadataRoute } from "next";
import { sql } from "@/lib/db";

export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const baseUrl = "https://payana.in";
  let dynamicStays: MetadataRoute.Sitemap = [];

  if (sql) {
    try {
      const rows = await sql`
        SELECT id, updated_at 
        FROM properties 
        WHERE status ILIKE 'active' OR status ILIKE 'published'
        ORDER BY updated_at DESC;
      `;
      dynamicStays = rows.map((r: any) => ({
        url: `${baseUrl}/stays/${r.id}`,
        lastModified: new Date(r.updated_at || Date.now()),
        changeFrequency: "weekly" as const,
        priority: 0.8,
      }));
    } catch (e) {
      console.error("Error generating dynamic sitemap from database:", e);
    }
  }

  const infoPages: MetadataRoute.Sitemap = ["/about", "/contact", "/help"].map((path) => ({
    url: `${baseUrl}${path}`,
    lastModified: new Date(),
    changeFrequency: "monthly" as const,
    priority: 0.5,
  }));

  return [
    ...infoPages,
    {
      url: baseUrl,
      lastModified: new Date(),
      changeFrequency: "daily",
      priority: 1.0,
    },
    {
      url: `${baseUrl}/stays`,
      lastModified: new Date(),
      changeFrequency: "daily",
      priority: 0.9,
    },
    ...dynamicStays,
  ];
}
