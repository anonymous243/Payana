"use client";

import { createContext, useContext } from "react";
import type { HostDashboard } from "./useHostDashboard";

export const HostDashboardContext = createContext<HostDashboard | null>(null);

export function useDashboard(): HostDashboard {
  const value = useContext(HostDashboardContext);
  if (!value) throw new Error("useDashboard must be used inside the host dashboard page");
  return value;
}
