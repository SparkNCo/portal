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
 * v0 URL patterns (v0.app since August 2025; old v0.dev links still accepted):
 * - https://v0.app/{id}
 * - https://v0.app/chat/{chat-id}
 * - https://v0.app/t/{template-id}
 */
const V0_URL_REGEX = /^https?:\/\/v0\.(app|dev)\/(chat\/[a-zA-Z0-9-]+|t\/[a-zA-Z0-9-]+|[a-zA-Z0-9-]+)/;

/**
 * Apps published from v0 are deployed to Vercel under a "v0-" project name:
 * - https://v0-{project-name}.vercel.app
 */
const V0_DEPLOY_URL_REGEX = /^https?:\/\/v0-[a-zA-Z0-9-]+\.vercel\.app(\/|$)/;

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
    if (!V0_URL_REGEX.test(trimmedUrl) && !V0_DEPLOY_URL_REGEX.test(trimmedUrl)) {
      return {
        valid: false,
        error: "Invalid v0 URL. Expected format: https://v0.app/... or https://v0-{name}.vercel.app",
      };
    }
    return { valid: true };
  }

  return {
    valid: false,
    error: `Unknown resource type: ${resourceType}`,
  };
}
