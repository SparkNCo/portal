"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { LoadingDataPanel } from "@/components/loader";

// Bugs moved into Build. Old links, bookmarks and notifications land here and
// go to the same initiative's Build, keeping the query string (e.g. a
// notification's ?issueId=…&tab=…, which Build opens).
export default function BugsRedirect() {
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    router.replace(`${pathname.replace(/\/bugs\/?$/, "/build")}${window.location.search}`);
  }, [pathname, router]);

  return <LoadingDataPanel />;
}
