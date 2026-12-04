import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { releaseLabel } from "@/lib/issues-api";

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
  let placeholder = "Select a release…";
  if (loading) {
    placeholder = "Loading releases…";
  } else if (failed) {
    placeholder = "Couldn't load releases";
  } else if (milestones.length === 0) {
    placeholder = "No releases for this project";
  }
  return (
    <Select value={value} onValueChange={onValueChange} disabled={milestones.length === 0}>
      <SelectTrigger id={id} className="h-8 text-xs md:smalltext">
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {milestones.map((m) => (
          <SelectItem key={m.id} value={m.id} className="text-xs md:smalltext">
            {releaseLabel(m)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
