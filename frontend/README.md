# FlowBoard frontend

React 18 + TypeScript + Vite, Tailwind + shadcn/ui (Radix). Requires Node ≥ 18.18.

```bash
npm install
npm run dev        # http://localhost:5173  (proxies /api and /ws to :8000)
npm test           # Vitest (incl. WCAG contrast checks on every colour token)
npm run lint
npm run typecheck
npm run build
```

## Design system

* Tokens: `src/styles/tokens.css` (theme colours, shadows) and `src/styles/labels.css`
  (10-colour label palette). Mapped to Tailwind classes in `tailwind.config.ts`:
  `bg-surface`, `text-secondary`, `bg-brand-600`, `bg-label-green-bg`, `z-modal`, …
  Never use raw colours in components.
* Components: `src/components/ui/`.
* Living style guide: **http://localhost:5173/design** (dev builds only).
