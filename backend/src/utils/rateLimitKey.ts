import { Request } from "express";
import { ipKeyGenerator } from "express-rate-limit";
import { AuthRequest } from "../middleware/tokens";
import { verifyAccessToken, verifyGuestToken, verifyRefreshToken } from "./jwt";

/**
 * Generates a rate-limit key prioritizing authenticated user/guest IDs
 * so players behind shared NAT/Wi-Fi don't throttle each other,
 * falling back to normalized IP address for unauthenticated requests.
 */
export function rateLimitKeyGenerator(req: Request): string {
  const authReq = req as AuthRequest;
  if (authReq.user?.id) {
    return `user:${authReq.user.id}`;
  }

  // Try Bearer access token if verifyAccessToken hasn't run yet (e.g., generalLimiter)
  const authHeader = (req.headers["authorization"] || req.headers["Authorization"]) as string | undefined;
  const bearerToken = authHeader?.startsWith("Bearer ") ? authHeader.split(" ")[1] : undefined;
  if (bearerToken) {
    try {
      const decoded = verifyAccessToken<{ id: string }>(bearerToken);
      if (decoded?.id) return `user:${decoded.id}`;
    } catch {
      // Ignore invalid/expired token and fall through
    }
  }

  // Try refreshToken or guestToken cookies
  const refreshToken = req.cookies?.refreshToken;
  if (refreshToken) {
    try {
      const decoded = verifyRefreshToken<{ id: string }>(refreshToken);
      if (decoded?.id) return `user:${decoded.id}`;
    } catch {
      // Ignore invalid/expired token
    }
  }

  const guestToken = req.cookies?.guestToken;
  if (guestToken) {
    try {
      const decoded = verifyGuestToken<{ id: string }>(guestToken);
      if (decoded?.id) return `guest:${decoded.id}`;
    } catch {
      // Ignore invalid/expired token
    }
  }

  return ipKeyGenerator(req.ip || req.socket?.remoteAddress || "unknown");
}
