import { useQuery } from "@tanstack/react-query";
import { api, unwrap } from "./api";

/**
 * The signed-in account, as the server sees it.
 *
 * `isAdmin` comes from the API rather than from a copy of the admin list in the
 * client: the menu item that leads to the management screens and the 404 that
 * guards them then cannot disagree. A client-side list would only be decoration —
 * the routes enforce the same rule themselves.
 */

export interface Me {
  user: { id: string; email: string; name: string; emailVerified: boolean };
  isAdmin: boolean;
}

export function useMe() {
  return useQuery({
    queryKey: ["me"],
    queryFn: async () => unwrap<Me>(await api.me.$get()),
    // A 401 here (signed out, or the shell rendered before the session landed) is
    // an answer, not a failure: it just means "no admin surfaces".
    retry: false,
    staleTime: 5 * 60 * 1000,
  });
}
