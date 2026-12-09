import { useCallback } from "react";
import { useRouter } from "@tanstack/react-router";

/**
 * Go back to the previous in-app location, restoring its URL (e.g. a search
 * with its query and page). Returns false when there is no in-app history to
 * go back to, so callers can fall back to a sensible route.
 */
export function useHistoryBack() {
  const router = useRouter();
  return useCallback((): boolean => {
    if (!router.history.canGoBack()) return false;
    router.history.back();
    return true;
  }, [router]);
}
