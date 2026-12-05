<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `add_connector` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->

## Project rules

- The game UI is the original vanilla client in `public/caserace/` (entry `game.html`), shown in an iframe by `src/routes/index.tsx`. Why: it keeps its own global CSS and DOM code intact; change the game's look or screens there, not in React.
- The client talks to the app only through `window.parent.CaseRaceBridge` (`src/lib/caserace/bridge.ts`), which replaces the old WebSocket and `/api/*` auth calls. Why: one seam between legacy code and the app.
- Game rules live in `src/lib/caserace/engine.server.ts` as pure functions over a JSON match state; database access lives in `game.server.ts`. Why: the server is stateless, so timers are due-times checked on each poll (`tick`), never `setTimeout`.
- Match writes use the `version` column (optimistic update, replay on conflict), and profile/leaderboard side effects run only after the match write succeeds. Why: both players poll the same match concurrently.
- Password reset: the game's sign-in window only requests the e-mail (bridge `/api/forgot`); the new password is set on the React page `src/routes/reset-password.tsx`, which accepts only a session opened from a recovery link. Why: the recovery link must land on a public app route, and a normal signed-in session must not be able to change the password there.
- Game tables are closed to browsers (no RLS policies, service-role only); all access goes through `gameCall`/`gamePublic` server functions. Why: answers and scores must never be writable from the client.
- `engine.server.ts`, `game.server.ts` and `reasoning.server.ts` are `@ts-nocheck` ports; cover rule changes with `src/test/caserace-scoring.test.ts`.
- Case answers (`src/lib/caserace/data/cases.json`) are imported only by `*.server.ts`. Why: they must not reach the browser bundle.
- 3D models are CDN asset pointers in `src/assets/models/`, mapped by the bridge. Why: ~150 MB of binaries stay out of the repo.
- A case's specialty (bot "branş nöbeti") is derived in the engine from the first step of its diagnosis funnel (`caseBranchId`), never stored on the case; the client only sends a branch id. Why: one source of truth with the funnel, and new cases need no extra field.
