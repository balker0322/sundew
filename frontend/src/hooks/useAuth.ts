"use client";

import { useAuthContext } from "@/components/auth-provider";

/**
 * Access the current authentication session. Must be rendered below an
 * <AuthProvider> (mounted once in the root layout).
 */
export function useAuth() {
  return useAuthContext();
}
