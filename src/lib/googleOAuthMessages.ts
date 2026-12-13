// Browser-safe: shown on /login after a failed Google sign-in. No server code here.
/** Error codes shown on /login after a failed Google sign-in. */
export const GOOGLE_ERROR_MESSAGES: Record<string, string> = {
  google_unavailable: "Google sign-in is not available right now. Please use your email instead.",
  google_cancelled: "Google sign-in was cancelled.",
  google_expired: "That Google sign-in took too long or came from another tab. Please try again.",
  google_failed: "We couldn't sign you in with Google. Please try again, or use your email.",
  google_unverified: "Your Google account's email is not verified. Please use your email instead.",
  google_staff: "Staff accounts sign in at the admin login, not here.",
  google_suspended: "This account has been suspended. Please contact support@payana.in.",
};
