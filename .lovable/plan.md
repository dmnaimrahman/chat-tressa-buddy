# Schedule Page UI Enhancement Plan

The bulk actions logic (pause / resume / delete with confirmations and Scheduled/Running/Paused filter tabs) is already implemented. This plan focuses on **UI polish** to align with the attached PRD design system and tighten the bulk-action UX.

## What's already in place (keep)
- Filter tabs: All / Scheduled / Running / Paused with live counts
- Per-row checkbox + "Select all visible"
- Sticky bulk action bar (Pause / Resume / Delete)
- AlertDialog confirmation for Delete
- Realtime refresh on `campaigns` table changes
- Group-by-Dhaka-date layout

## Changes to `src/pages/Schedule.tsx`

### 1. Header & layout
- Wider container (`max-w-6xl`) so the date groups breathe
- Header card with subtle gradient, page icon in a rounded primary tint chip
- Replace plain subtitle with a 2nd line showing today's Dhaka date

### 2. Filter tab bar
- Move tab counts into colored pill badges (blue=scheduled, green=running, amber=paused) instead of muted text
- Tabs become full-width on mobile, inline on desktop
- Add a small "Refresh" icon button next to tabs

### 3. Bulk action bar
- Add **Confirmation dialogs for Pause and Resume** too (currently only Delete confirms)
- Show a compact summary inside the bar: "X selected · Y running · Z paused" so admin sees the mix before acting
- Disable+tooltip explanation when an action is not applicable to the selection
- Animate slide-down when it appears (Tailwind `animate-in slide-in-from-top-2`)
- Make it truly sticky with backdrop blur

### 4. Date group cards
- Date header shows: weekday • dd MMM • relative ("Today" / "Tomorrow" / "in 3 days") with a colored left border per status mix
- Row hover: lift shadow, primary-tinted left border when selected
- Status badge uses the PRD palette already in `STATUS_COLORS`
- Show batch progress mini-bar for running campaigns (sent/total)
- Show recipient count + batch interval as small meta line under message preview

### 5. Empty & loading states
- Replace single skeleton with 2 placeholder grouped cards
- Empty state: friendly illustration (lucide CalendarX), CTA button to `/campaigns`

### 6. Accessibility / details
- Keyboard: Space toggles row checkbox; row click goes to detail (already works via Link, but ensure checkbox click doesn't navigate — wrap checkbox in `onClick stopPropagation`)
- `aria-live="polite"` on the selection counter
- Toasts already used; add undo hint on pause/resume ("Undo" action toast within 5s)

## Technical notes
- No DB / migration changes
- No new dependencies (uses existing shadcn `AlertDialog`, `Tabs`, `Checkbox`, `Card`, lucide icons, sonner)
- Pure file edit: `src/pages/Schedule.tsx`
- Reuses `STATUS_COLORS` and `fmtDhaka` from `src/lib/msgflow.ts`

## Out of scope
- Calendar/month-grid view (PRD mentions it; can be a follow-up)
- Drag-to-reschedule
