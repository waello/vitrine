export function accountReturnPath(value: unknown, fallback = "/dashboard") {
  if (typeof value !== "string" || !value.startsWith("/") || /^\/[\/\\]/.test(value)) return fallback;
  try {
    const url = new URL(value, "https://app.local");
    if (url.origin !== "https://app.local") return fallback;
    return ["/dashboard", "/setup", "/admin"].includes(url.pathname) ? url.pathname + url.search + url.hash : fallback;
  } catch { return fallback; }
}

export const minimumPasswordLength = 12;
export const maximumPasswordLength = 128;
