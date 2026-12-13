/**
 * Where a signed-in host should go: their dashboard if they have any listing on the
 * server (any status), otherwise onboarding. Decided from the database, never from
 * browser storage, so it works on a new phone or laptop.
 */
export async function hostHomePath(hostId: string | number | undefined | null): Promise<string> {
  if (hostId === undefined || hostId === null || hostId === "") return "/host/onboard";
  try {
    const res = await fetch(`/api/properties?hostId=${encodeURIComponent(String(hostId))}`, {
      credentials: "include",
      cache: "no-store",
    });
    // If we cannot tell, the dashboard is the safer place: it shows an empty state.
    if (!res.ok) return "/host/dashboard";
    const data = await res.json();
    return Array.isArray(data?.properties) && data.properties.length > 0 ? "/host/dashboard" : "/host/onboard";
  } catch {
    return "/host/dashboard";
  }
}
