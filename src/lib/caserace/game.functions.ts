import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { handleAuthed, handlePublic } from "./game.server";

// The game client speaks its original JSON message protocol; `body` is that JSON, parsed and
// checked message by message on the server.
const input = z.object({ body: z.string().max(400_000) });

/** Lobby data for visitors who are not signed in (leaderboard, warm-up quiz). */
export const gamePublic = createServerFn({ method: "POST" })
  .inputValidator((d) => input.parse(d))
  .handler(async ({ data }) => ({ payload: (await handlePublic(data.body)) as string }));

/** Everything a signed-in player does: profile, matchmaking and the match itself. */
export const gameCall = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => input.parse(d))
  .handler(async ({ data, context }) => ({
    payload: (await handleAuthed(context.userId, data.body)) as string,
  }));
