"use client";

import { DevRouteRedirect } from "@/components/dev-route-redirect";

// Moved to /{slug}/build (Bugs is part of Build) — see components/dev-route-redirect.tsx.
export default function DevBugsRedirect() {
  return <DevRouteRedirect panel="build" />;
}
