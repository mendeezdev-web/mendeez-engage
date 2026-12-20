# Mendeez Engage — build conventions (all agents)

Source of truth for requirements: `e:/Sameer's software/Mendeez customer engagement platform requirements.docx`
(plain-text extract: C:\Users\HM LAPTOP\.claude\projects\e--Sameer-s-software\39ccce3e-f196-4d6d-9210-bb92fc90d214\tool-results\b5tv3du4s.txt)

## Stack
**Next.js 16 (App Router, Turbopack)** + React 19 + TypeScript + Tailwind v4 + **shadcn/ui (base-nova style, built on @base-ui/react)** + recharts + lucide-react + @dnd-kit + @xyflow/react.
Frontend runs on mock data from `src/data/mock.ts` and types in `src/data/types.ts`. Backend lives in `src/server/**` + `src/app/api/**` (Next.js route handlers on the Node runtime + Supabase Postgres with pgmq and pg_cron; docs in `docs/backend/`).

## One uniform UI — hard rules
- Build ONLY from `src/components/ui/*` (shadcn) and `src/components/app/*` (PageHeader, StatCard, ChannelBadge, StatusBadge, ChannelPicker). No other UI kit, no raw-styled buttons/inputs/tables, no custom colours: use theme tokens (`bg-muted`, `text-muted-foreground`, `border`, `bg-primary`…). No hard-coded hex colours except inside user-designed email/pop-up canvases and chart series (use `var(--chart-1..5)`).
- Every page starts with `<PageHeader title description actions />`, content sits in the shell's padded `<main>`. Use `Card` for panels, `Table` for lists, `Tabs` for tabs, `Badge`/`StatusBadge` for status, `Dialog`/`Sheet` for overlays, `sonner` `toast()` for feedback. Same spacing everywhere (`gap-4`/`gap-6`, `space-y-6`), same empty/loading states (`Skeleton`).
- Icons: lucide-react only. Currency: `fmtRs`, numbers: `fmtNum` from `@/data/mock`.
- This shadcn flavour uses **base-ui**: there is no `asChild`; use the `render` prop (e.g. `<DialogTrigger render={<Button/>}>`). `Select`'s onValueChange may pass `null`. Read the component file in `src/components/ui/` before using an unfamiliar one. Need a shadcn component that isn't installed? `npx shadcn@latest add <name> -y` (never `-o` — don't overwrite).
- Import alias `@/` → `src/`. `verbatimModuleSyntax` is on: use `import type` for types. `noUnusedLocals/Parameters` are on.

## Next.js rules
- Route files live in `src/app/(app)/**/page.tsx` and are THIN server wrappers (already created, don't edit): they render a default-exported feature component from `src/features/<area>/<Name>.tsx`. All feature code goes in `src/features/**`.
- Every feature file that uses hooks, state, events, recharts, dnd-kit or xyflow starts with `"use client"`. Navigation: `Link` from `next/link`, `useRouter`/`usePathname`/`useParams`/`useSearchParams` from `next/navigation` (NOT react-router). `useParams()` gives `{ id }`, `{ channel }`, `{ section }`. Use `useSearchParams` only inside a component wrapped in `<Suspense>`. Use `next/image` is optional; plain `<img>` is fine for mock product images.
- Avoid hydration mismatches: no `Date.now()`/`Math.random()`/`new Date()` in render for display — use fixed mock dates (today in the app is 2026-12-20) or compute in `useEffect`. Never read `window`/`localStorage` during render.
- Routes: / ; /reports/{dashboard,channels,events,funnels} ; /audience/{segments,segments/new,segments/[id],profiles,profiles/[id],upload} ; /campaigns ; /campaigns/new/[channel] ; /campaigns/[id] ; /journeys ; /journeys/new ; /journeys/[id] ; /journeys/[id]/edit ; /templates ; /templates/{email,popup,whatsapp}/[id] ; /inbox ; /events ; /settings/[section].

## File ownership (avoid conflicts!)
Each agent edits ONLY its own folders listed in its task. Do not edit `src/app/**`, `src/components/app/*`, `src/components/ui/*`, `src/data/types.ts`, `package.json`. If you need new shared types/mock data, put them in your own folder (e.g. `src/features/campaigns/data.ts`) — you may import from `@/data/*` read-only. Shared helpers you create for others to use are not needed; keep things self-contained.
Do NOT run `npm install`. Required libs are installed. Feature components are default-exported and already routed; stub files exist in `src/features/**` — replace their contents. You may add sibling files in your folder.

## Verifying
`npx tsc --noEmit 2>&1 | grep "src/features/<yourfolder>"` — only fix errors in your own files (others are editing concurrently; ignore their errors). Don't run `npm run build` (it clobbers `.next` for others) or the dev server.
Quality bar: realistic, fully interactive UI (state, forms, validation messages, dialogs, toasts) wired to mock data — not placeholders. Cover every bullet of your area in the requirements doc.

## Design system (owned by the system agent; read before styling anything)
Professional blue, slate neutrals, flat surfaces. Tokens only: `bg-background/card/muted/accent/primary`, `text-foreground/muted-foreground`, `border`, status tokens `text-success bg-success-subtle`, `text-warning bg-warning-subtle`, `text-destructive bg-destructive-subtle`, `text-info bg-info-subtle`, charts `var(--chart-1..5)`. No gradients, glass/blur, glow, tinted icon chips, shadows on static cards, tracked all-caps labels, `transition-all`, raw hex.
Shared helpers in `@/components/app/*`: `PageHeader`, `StatCard` (delta/trend/sparkline/loading), `SectionCard` (title/description/action/footer/flush), `FilterBar` (sticky option), `EmptyState`, `ErrorState` (onRetry), `TableSkeleton`, `Stepper`, `PhoneMockup`, `DataBar`, `Sparkline`, `StatusBadge`, `ChannelBadge`, `Logo`, and charts in `charts.tsx` (`AnimatedAreaChart`, `AnimatedLineChart`, `AnimatedBarChart`, `DonutChart`, `FunnelBars`, `AnimatedNumber`, `useCountUp`). Every list/report needs loading (`Skeleton`/`TableSkeleton`), empty (`EmptyState`) and error (`ErrorState`) states. Tables: `<Table stickyHeader>` for long lists; right-align numeric columns. Urdu text: `<p dir="rtl" lang="ur" className="urdu">` for blocks, `<bdi lang="ur" className="urdu">` inline.
