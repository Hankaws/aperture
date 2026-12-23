import { Button } from "@/components/ui/button";
import { memoryKinds } from "@/lib/agent/project-memory";
import {
  DEFAULT_MEMORY_VIEW,
  isDefaultMemoryView,
  type MemoryView,
} from "@/lib/agent/memory-review";

const control =
  "mt-1 block min-h-11 w-full min-w-0 rounded-lg border border-border bg-bg px-2 text-sm text-fg";

export function ProjectMemoryReview({
  view,
  onChange,
  shown,
  total,
}: {
  view: MemoryView;
  onChange: (view: MemoryView) => void;
  shown: number;
  total: number;
}) {
  return (
    <section aria-label="Review project memory" className="space-y-3 border-t border-border pt-4">
      <h4 className="text-sm font-medium">Review notes</h4>
      <label className="block text-sm">
        Search note text
        <input
          type="search"
          className={control}
          value={view.search}
          onChange={(e) => onChange({ ...view, search: e.target.value })}
          placeholder="Find a decision, convention or lesson"
        />
      </label>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label className="min-w-0 text-sm">
          Filter category
          <select
            className={control}
            value={view.category}
            onChange={(e) =>
              onChange({ ...view, category: e.target.value as MemoryView["category"] })
            }
          >
            <option value="all">All categories</option>
            {memoryKinds.map((kind) => (
              <option key={kind}>{kind}</option>
            ))}
          </select>
        </label>
        <label className="min-w-0 text-sm">
          Filter status
          <select
            className={control}
            value={view.status}
            onChange={(e) => onChange({ ...view, status: e.target.value as MemoryView["status"] })}
          >
            <option value="all">All statuses</option>
            <option>Enabled</option>
            <option>Disabled</option>
            <option>Archived</option>
          </select>
        </label>
        <label className="min-w-0 text-sm">
          Server retrievals
          <select
            className={control}
            value={view.usage}
            onChange={(e) => onChange({ ...view, usage: e.target.value as MemoryView["usage"] })}
          >
            <option value="all">All notes</option>
            <option value="recorded">Recorded retrievals</option>
            <option value="unrecorded">No recorded retrievals</option>
          </select>
        </label>
        <label className="min-w-0 text-sm">
          Sort notes
          <select
            className={control}
            value={view.order}
            onChange={(e) => onChange({ ...view, order: e.target.value as MemoryView["order"] })}
          >
            <option value="saved">Saved order (archived last)</option>
            <option value="most">Most recorded retrievals</option>
            <option value="fewest">Fewest recorded retrievals</option>
            <option value="recent">Most recently retrieved</option>
          </select>
        </label>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted" role="status">
          Showing {shown} of {total} notes
        </p>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="min-h-11"
          disabled={isDefaultMemoryView(view)}
          onClick={() => onChange({ ...DEFAULT_MEMORY_VIEW })}
        >
          Clear filters
        </Button>
      </div>
      {shown === 0 && (
        <p className="rounded-lg border border-border p-3 text-sm text-muted">
          {total
            ? "No matching notes. Try changing or clearing your filters."
            : "No project notes yet."}
        </p>
      )}
    </section>
  );
}
