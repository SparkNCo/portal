"use client";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ExternalLink, FileText, Database } from "lucide-react";

const links = [
  /*   {
    title: "Project Documentation",
    description: "Notion workspace with specs and requirements",
    icon: FileText,
    href: "#",
    type: "Notion",
  },
  {
    title: "Client Intake Form",
    description: "Airtable form for new requirements",
    icon: Database,
    href: "#",
    type: "Airtable",
  },
  {
    title: "Sprint Planning",
    description: "Notion page for sprint goals",
    icon: FileText,
    href: "#",
    type: "Notion",
  }, */

  {
    title: "Daily Tracker",
    description: "Airtable form for daily work tracking",
    icon: Database,
    href: "https://airtable.com/appFz7B4zPErBwIDt/pagxhdKdx4Vx9NFc0/form",
    type: "Airtable",
  },
  {
    title: "PTO Request",
    description: "Submit paid time off requests",
    icon: Database,
    href: "https://airtable.com/appFz7B4zPErBwIDt/pagRuKnt4BRHtYDAy/form",
    type: "Airtable",
  },
  {
    title: "Client Escalation",
    description: "Escalate client issues and blockers",
    icon: Database,
    href: "https://airtable.com/appFz7B4zPErBwIDt/pagWPbefvATbKvMVJ/form",
    type: "Airtable",
  },
];

export function QuickLinks() {
  return (
    <Card className="min-w-0 bg-surface border-transparent sm:border-surface-line rounded-none sm:rounded-xl">
      <CardHeader className="px-4 sm:px-6">
        <CardTitle className="smalltext font-semibold flex items-center gap-2 text-foreground">
          <ExternalLink className="h-4 w-4 text-primary" />
          Quick Links
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-2 px-4 sm:px-6">
        {links.map((link) => (
          <a
            key={link.title}
            href={link.href}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-3 rounded-lg border border-border bg-card/90 p-3 transition-colors group"
          >
            <div className="flex h-9 w-9 items-center justify-center rounded-md bg-muted">
              <link.icon className="h-4 w-4 text-primary" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="smalltext font-medium text-card-foreground">
                {link.title}
              </p>
              <p className="smalltext text-card-foreground truncate">
                {link.description}
              </p>
            </div>
            <span className="smalltext text-muted-foreground bg-muted px-2 py-0.5 rounded">
              {link.type}
            </span>
          </a>
        ))}
      </CardContent>
    </Card>
  );
}
