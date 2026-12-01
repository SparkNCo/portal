"use client";

import { useState } from "react";
import { useParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Database, Plus } from "lucide-react";
import { Header } from "@/components/headerDashboard";
import { Button } from "@/components/components/ui/button";
import { DataSourceForm } from "@/components/query/data-source-form";
import { DataSourcesList, DataSourcesListSkeleton } from "@/components/query/data-sources-list";
import { QueryRunner } from "@/components/query/query-runner";
import { type DataSource, listDataSources, listQueryConnections, toQueryConnection } from "@/lib/data-sources-api";
import { useUser } from "context/UserContext";
import { safeDecodeURIComponent } from "@/lib/utils";

// Query: ask a client's own databases questions in plain text. Everyone who
// can open the client's pages asks; connecting the databases is the admins'.
export default function QueryPage() {
  const { profile } = useUser();
  const { slug: rawSlug } = useParams<{ slug: string }>();
  const slug = rawSlug ? safeDecodeURIComponent(rawSlug) : "";
  if (!profile) {
    return null;
  }
  return profile.role === "admin" ? <AdminQueryPage /> : <AskOnlyQueryPage key={slug} slug={slug} />;
}

function LoadError({ error }: Readonly<{ error: unknown }>) {
  return (
    <p role="alert" className="smalltext text-destructive">
      {(error as Error).message}
    </p>
  );
}

function EmptyState({ hint }: Readonly<{ hint: string }>) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border/40 p-10 text-center">
      <Database className="h-6 w-6 text-muted-foreground" aria-hidden="true" />
      <p className="smalltext font-medium text-foreground">No databases connected yet</p>
      <p className="smalltext text-muted-foreground">{hint}</p>
    </div>
  );
}

function AskOnlyQueryPage({ slug }: Readonly<{ slug: string }>) {
  const { data: connections = [], isLoading, error } = useQuery({
    queryKey: ["query-connections", slug.toLowerCase()],
    queryFn: () => listQueryConnections(slug),
    enabled: !!slug,
  });

  let content: React.ReactNode;
  if (isLoading) {
    content = <DataSourcesListSkeleton />;
  } else if (error) {
    content = <LoadError error={error} />;
  } else if (connections.length === 0) {
    content = <EmptyState hint="Once this project's databases are connected, you can ask them questions here." />;
  } else {
    content = <QueryRunner slug={slug} connections={connections} isAdmin={false} />;
  }

  return (
    <div className="min-h-screen">
      <Header title="Query" subtitle="Ask this project's databases questions in plain text" subtitleClassName="smalltext" />
      <div className="p-4 md:p-6 space-y-6">{content}</div>
    </div>
  );
}

function AdminQueryPage() {
  const { slug: rawSlug } = useParams<{ slug: string }>();
  const slug = rawSlug ? safeDecodeURIComponent(rawSlug) : "";
  const queryClient = useQueryClient();

  // The form is open for a new connection ("new") or for one being edited.
  const [formFor, setFormFor] = useState<DataSource | "new" | null>(null);

  const queryKey = ["data-sources", slug.toLowerCase()];
  const { data: dataSources = [], isLoading, error } = useQuery({
    queryKey,
    queryFn: () => listDataSources(slug),
    enabled: !!slug,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey });

  let content: React.ReactNode;
  if (isLoading) {
    content = <DataSourcesListSkeleton />;
  } else if (error) {
    content = <LoadError error={error} />;
  } else if (dataSources.length === 0) {
    content = <EmptyState hint="Connect one of this client's databases to start asking it questions." />;
  } else {
    content = (
      <>
        <QueryRunner key={slug} slug={slug} connections={dataSources.map(toQueryConnection)} isAdmin />
        <section aria-labelledby="connections-heading" className="space-y-3">
          <h2 id="connections-heading" className="body font-semibold">
            Connections
          </h2>
          <DataSourcesList dataSources={dataSources} onEdit={(dataSource) => setFormFor(dataSource)} onChanged={refresh} />
        </section>
      </>
    );
  }

  return (
    <div className="min-h-screen">
      <Header
        title="Query"
        subtitle="Connect this client's databases and ask them questions in plain text"
        subtitleClassName="smalltext"
        actions={
          <Button size="sm" onClick={() => setFormFor("new")}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            Connect database
          </Button>
        }
      />

      <div className="p-4 md:p-6 space-y-6">{content}</div>

      {formFor && (
        <DataSourceForm
          key={formFor === "new" ? "new" : formFor.id}
          slug={slug}
          dataSource={formFor === "new" ? null : formFor}
          open
          onOpenChange={(open) => !open && setFormFor(null)}
          onSaved={refresh}
        />
      )}
    </div>
  );
}
