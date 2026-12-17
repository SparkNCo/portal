import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { releaseLabel } from "@/lib/issues-api";

// The "No release" entry (a Select item can't have an empty value). The
// field's own value stays "" for no release (SPA-756).
const NO_RELEASE = "__no_release__";

export function MilestoneSelect({
  milestones,
  value,
  onValueChange,
  id,
  loading = false,
  failed = false,
}: {
  milestones: { id: string; name: string; targetDate: string | null }[];
  value: string;
  onValueChange: (value: string) => void;
  id?: string;
  loading?: boolean;
  failed?: boolean;
}) {
  // Says why there's nothing to pick, rather than opening an empty list.
  // With releases to pick from, none picked reads "No release": a ticket
  // doesn't need one.
  let placeholder = "No release";
  if (loading) {
    placeholder = "Loading releases…";
  } else if (failed) {
    placeholder = "Couldn't load releases";
  } else if (milestones.length === 0) {
    placeholder = "No releases for this project";
  }
  return (
    <Select
      // "" shows the placeholder; Radix keeps "" as "nothing picked".
      value={value}
      onValueChange={(v) => onValueChange(v === NO_RELEASE ? "" : v)}
      disabled={milestones.length === 0}
    >
      <SelectTrigger id={id} className="h-8 text-xs md:smalltext">
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {/* Back to none after picking one (SPA-756). */}
        <SelectItem value={NO_RELEASE} className="text-xs md:smalltext text-muted-foreground">
          No release
        </SelectItem>
        {milestones.map((m) => (
          <SelectItem key={m.id} value={m.id} className="text-xs md:smalltext">
            {releaseLabel(m)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
