// "Ana left the chat": a quiet line between the messages, like the date
// dividers (SPA-647).
export function MemberChangeLine({ text }: Readonly<{ text: string }>) {
  return (
    <p className="flex items-center gap-3 smalltext text-muted-foreground">
      <span className="h-px flex-1 bg-border" aria-hidden="true" />
      <span className="italic">{text}</span>
      <span className="h-px flex-1 bg-border" aria-hidden="true" />
    </p>
  );
}
