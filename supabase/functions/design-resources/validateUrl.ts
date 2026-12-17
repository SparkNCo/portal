// @ts-nocheck

/**
 * Figma URL patterns:
 * - https://www.figma.com/file/{file-id}/{file-name}
 * - https://www.figma.com/design/{file-id}/{file-name}
 * - https://www.figma.com/proto/{file-id}/{file-name}
 * - https://www.figma.com/board/{board-id}/{board-name} (FigJam)
 */
const FIGMA_URL_REGEX = /^https?:\/\/(www\.)?figma\.com\/(file|design|proto|board)\/[a-zA-Z0-9]+\/.+/;

/**
 * "v0" resources are v0 links (v0.app, v0.dev, v0-{name}.vercel.app) or any
 * other web page: any http(s) URL with a real host name. Other protocols
 * (javascript:, data:…) are rejected, since the portal opens the URL.
 */
const isWebUrl = (url: string) => {
  try {
    const { protocol, hostname } = new URL(url);
    return (protocol === "https:" || protocol === "http:") && hostname.includes(".");
  } catch {
    return false;
  }
};

export type ValidationResult = {
  valid: boolean;
  error?: string;
};

/**
 * Validates a design resource URL based on its type
 */
export function validateDesignResourceUrl(
  url: string,
  resourceType: string
): ValidationResult {
  if (!url || typeof url !== "string") {
    return { valid: false, error: "URL is required" };
  }

  const trimmedUrl = url.trim();

  if (!trimmedUrl) {
    return { valid: false, error: "URL cannot be empty" };
  }

  // Try to parse as URL to check basic validity
  try {
    new URL(trimmedUrl);
  } catch {
    return { valid: false, error: "Invalid URL format" };
  }

  if (resourceType === "figma") {
    if (!FIGMA_URL_REGEX.test(trimmedUrl)) {
      return {
        valid: false,
        error: "Invalid Figma URL. Expected format: https://www.figma.com/file/...",
      };
    }
    return { valid: true };
  }

  if (resourceType === "v0") {
    if (!isWebUrl(trimmedUrl)) {
      return {
        valid: false,
        error: "Invalid URL. Expected a web page link: https://...",
      };
    }
    return { valid: true };
  }

  return {
    valid: false,
    error: `Unknown resource type: ${resourceType}`,
  };
}
