/** Up to 5 http(s) links (max 500 chars each) to the same property on other booking sites. */
export const MAX_OTHER_LISTING_URLS = 5;

export function cleanOtherListingUrls(input: unknown): { urls: string[]; error?: string } {
  const raw = Array.isArray(input)
    ? input
    : typeof input === "string"
    ? input.split(/[\n,]/)
    : [];
  const urls: string[] = [];
  for (const item of raw) {
    const value = String(item ?? "").trim();
    if (!value) continue;
    if (value.length > 500) return { urls: [], error: "A link is too long." };
    let parsed: URL;
    try {
      parsed = new URL(value);
    } catch {
      return { urls: [], error: `Not a valid link: ${value.slice(0, 60)}` };
    }
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return { urls: [], error: "Links must start with https://" };
    }
    if (!urls.includes(parsed.toString())) urls.push(parsed.toString());
  }
  if (urls.length > MAX_OTHER_LISTING_URLS) return { urls: [], error: `Add at most ${MAX_OTHER_LISTING_URLS} links.` };
  return { urls };
}
