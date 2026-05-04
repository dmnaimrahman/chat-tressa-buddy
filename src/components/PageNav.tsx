import { Button } from "@/components/ui/button";
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from "lucide-react";

interface Props {
  page: number;                  // 0-indexed
  pageSize: number;
  total?: number;                // total rows (optional). If omitted, hasNext drives forward.
  hasNext?: boolean;
  onChange: (page: number) => void;
}

export default function PageNav({ page, pageSize, total, hasNext, onChange }: Props) {
  const totalPages = typeof total === "number" ? Math.max(1, Math.ceil(total / pageSize)) : undefined;
  const canPrev = page > 0;
  const canNext = totalPages != null ? page < totalPages - 1 : !!hasNext;
  const from = total === 0 ? 0 : page * pageSize + 1;
  const to = total != null ? Math.min((page + 1) * pageSize, total) : (page + 1) * pageSize;

  return (
    <div className="flex flex-col sm:flex-row items-center justify-between gap-2 p-3 border-t">
      <div className="text-xs text-muted-foreground">
        {total != null ? <>Showing <b>{from}</b>–<b>{to}</b> of <b>{total}</b></> : <>Page <b>{page + 1}</b></>}
      </div>
      <div className="flex items-center gap-1">
        <Button variant="outline" size="icon" disabled={!canPrev} onClick={() => onChange(0)} aria-label="First"><ChevronsLeft className="h-4 w-4" /></Button>
        <Button variant="outline" size="icon" disabled={!canPrev} onClick={() => onChange(page - 1)} aria-label="Previous"><ChevronLeft className="h-4 w-4" /></Button>
        <span className="text-xs px-2 tabular-nums">
          {totalPages ? <>Page {page + 1} / {totalPages}</> : <>Page {page + 1}</>}
        </span>
        <Button variant="outline" size="icon" disabled={!canNext} onClick={() => onChange(page + 1)} aria-label="Next"><ChevronRight className="h-4 w-4" /></Button>
        {totalPages && (
          <Button variant="outline" size="icon" disabled={!canNext} onClick={() => onChange(totalPages - 1)} aria-label="Last"><ChevronsRight className="h-4 w-4" /></Button>
        )}
      </div>
    </div>
  );
}
