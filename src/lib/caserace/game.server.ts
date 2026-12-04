// @ts-nocheck -- transport + storage for the ported game server; payloads are untyped JSON by design.
// Replaces the original WebSocket server: the browser polls, and everything that used to live in
// server memory (queue, rooms, matches) lives in the database.
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  abandonMatch,
  ACCOUNT_TYPES,
  LOBBY_TYPES,
  MATCH_TYPES,
  CATALOG_MARK,
  LB_MARK,
  catalog,
  cleanNick,
  createMatch,
  getPremTier,
  handleAccountMessage,
  handleMatchMessage,
  helloPayload,
  buildPracticeQuestion,
  syncHearts,
  tick,
} from "./engine.server";

const ONLINE_WINDOW_MS = 20000;
const MAX_MSGS = 40;

function parseBody(raw) {
  let b;
  try {
    b = JSON.parse(raw);
  } catch {
    b = {};
  }
  const msgs = Array.isArray(b?.msgs) ? b.msgs.filter((m) => m && typeof m.t === "string").slice(0, MAX_MSGS) : [];
  return { msgs, ack: Number(b?.ack) || 0, mid: typeof b?.mid === "string" ? b.mid : "", hello: !!b?.hello, online: !!b?.online };
}

async function topLB() {
  const { data } = await supabaseAdmin
    .from("leaderboard")
    .select("name, score, wins, games, premium_tier")
    .order("score", { ascending: false })
    .limit(20);
  return (data || []).map((r) => ({
    name: r.name,
    score: r.score,
    wins: r.wins,
    games: r.games,
    isPremium: r.premium_tier > 0,
    premiumTier: r.premium_tier,
    points: r.score,
  }));
}

async function onlineCount() {
  const since = new Date(Date.now() - ONLINE_WINDOW_MS).toISOString();
  const { count } = await supabaseAdmin
    .from("game_sessions")
    .select("user_id", { count: "exact", head: true })
    .gt("last_seen", since);
  return count || 0;
}

/* ---------------------------------------------------------------- signed-out visitors */
export async function handlePublic(raw) {
  const body = parseBody(raw);
  const out = [];
  let lb = null;
  const getLB = async () => (lb ??= await topLB());
  if (body.hello) out.push({ m: helloPayload((await onlineCount()) + 1, await getLB()) });
  for (const m of body.msgs) {
    if (m.t === "lb") out.push({ m: { t: "lb", leaderboard: await getLB() } });
    else if (m.t === "practiceQuestion") out.push({ m: { t: "practiceQuestion", q: buildPracticeQuestion() } });
    else if (m.t === "auth") out.push({ m: { t: "auth", ok: false } });
  }
  if (body.online && !body.hello) out.push({ m: { t: "online", n: (await onlineCount()) + 1 } });
  return JSON.stringify({ msgs: out, active: false });
}

/* ---------------------------------------------------------------- profiles */
function rowToUser(r) {
  return {
    id: r.id,
    name: r.name,
    email: r.email,
    google: r.google,
    avatar: r.avatar,
    premiumUntil: Number(r.premium_until) || 0,
    premiumTier: r.premium_tier || 0,
    usedFreeTrial: r.used_free_trial,
    stats: r.stats || null,
    __dirty: false,
  };
}

async function saveUser(u) {
  if (!u || !u.__dirty) return;
  u.__dirty = false;
  const { error } = await supabaseAdmin
    .from("profiles")
    .update({
      name: u.name,
      avatar: u.avatar,
      premium_until: u.premiumUntil || 0,
      premium_tier: u.premiumTier || 0,
      used_free_trial: !!u.usedFreeTrial,
      stats: u.stats,
      updated_at: new Date().toISOString(),
    })
    .eq("id", u.id);
  if (error) console.error("[caserace] profile save failed", error.message);
}

async function loadUser(uid) {
  const { data } = await supabaseAdmin.from("profiles").select("*").eq("id", uid).maybeSingle();
  return data ? rowToUser(data) : null;
}

// First visit of a signed-in account: create its profile. An account whose VERIFIED email matches
// a player carried over from the old game takes over that player's name, premium and statistics.
async function ensureUser(uid) {
  const existing = await loadUser(uid);
  if (existing) return existing;

  const { data: au, error } = await supabaseAdmin.auth.admin.getUserById(uid);
  if (error || !au?.user) throw new Error("Unauthorized");
  const user = au.user;
  const email = String(user.email || "").trim().toLowerCase();
  const meta = user.user_metadata || {};
  const isGoogle = (user.app_metadata?.providers || [user.app_metadata?.provider]).includes("google");
  let row = {
    id: uid,
    email,
    google: !!isGoogle,
    name:
      String(meta["name"] || meta["given_name"] || meta["full_name"] || email.split("@")[0] || "Doktor")
        .replace(/[\u0000-\u001f<>]/g, "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 20) || "Doktor",
  };

  if (email && user.email_confirmed_at) {
    const { data: claimed } = await supabaseAdmin
      .from("legacy_users")
      .update({ claimed_by: uid, claimed_at: new Date().toISOString() })
      .eq("email", email)
      .is("claimed_by", null)
      .select("*")
      .maybeSingle();
    if (claimed) {
      row = {
        ...row,
        name: claimed.name || row.name,
        avatar: claimed.avatar,
        premium_until: claimed.premium_until,
        premium_tier: claimed.premium_tier,
        used_free_trial: claimed.used_free_trial,
        stats: claimed.stats,
        legacy_id: claimed.legacy_id,
      };
    }
  }
  await supabaseAdmin.from("profiles").upsert(row, { onConflict: "id", ignoreDuplicates: true });
  const created = await loadUser(uid);
  if (!created) throw new Error("Profile could not be created");
  return created;
}

/* ---------------------------------------------------------------- signed-in players */
export async function handleAuthed(userId, raw) {
  const body = parseBody(raw);
  const now = Date.now();
  const out = [];
  const me = await ensureUser(userId);

  let lb = null;
  const getLB = async () => (lb ??= await topLB());

  // session row: queue / room / current match
  let { data: session } = await supabaseAdmin.from("game_sessions").select("*").eq("user_id", userId).maybeSingle();
  if (!session) {
    const ins = await supabaseAdmin
      .from("game_sessions")
      .upsert({ user_id: userId, name: me.name }, { onConflict: "user_id" })
      .select("*")
      .single();
    session = ins.data;
  }
  const patch = {};
  if (now - new Date(session.last_seen).getTime() > 4000) patch.last_seen = new Date(now).toISOString();
  const setS = (k, v) => {
    session[k] = v;
    patch[k] = v;
  };

  // "hello" means a fresh page: like the old socket closing, whatever this player was in ends.
  if (body.hello) {
    if (session.match_id) {
      for (let attempt = 0; attempt < 5; attempt++) {
        const { data: row } = await supabaseAdmin
          .from("game_matches")
          .select("state, version")
          .eq("id", session.match_id)
          .maybeSingle();
        if (!row || !abandonMatch(row.state, userId)) break;
        const { data: upd } = await supabaseAdmin
          .from("game_matches")
          .update({ state: row.state, version: row.version + 1, finished: true, updated_at: new Date(now).toISOString() })
          .eq("id", session.match_id)
          .eq("version", row.version)
          .select("id");
        if (upd && upd.length) break;
      }
      setS("match_id", null);
    }
    if (session.queued_at) setS("queued_at", null);
    if (session.room_code) setS("room_code", null);
    out.push({ m: helloPayload(Math.max(1, await onlineCount()), await getLB()) });
  }

  const deliver = (m) => {
    if (m.t === "round" && m.catalog === CATALOG_MARK) return { ...m, catalog };
    return m;
  };

  // Applies in-match messages + timers to the stored match, retrying if the other player wrote first.
  const runMatch = async (msgs) => {
    for (let attempt = 0; attempt < 5; attempt++) {
      const { data: row } = await supabaseAdmin
        .from("game_matches")
        .select("state, version")
        .eq("id", session.match_id)
        .maybeSingle();
      if (!row) {
        setS("match_id", null);
        return;
      }
      const match = row.state;
      const p = match.players.find((x) => x.uid === userId);
      if (!p) {
        setS("match_id", null);
        return;
      }
      const before = JSON.stringify(match);
      const users = new Map([[userId, { ...me, stats: me.stats ? structuredClone(me.stats) : null }]]);
      const ctx = {
        lb: [],
        getUser: async (uid) => {
          if (!users.has(uid)) users.set(uid, await loadUser(uid));
          return users.get(uid);
        },
      };
      // acknowledgements only count for the match they were issued in
      if (body.mid === session.match_id) p.outbox = p.outbox.filter((e) => e.s > body.ack);
      if (now - p.lastSeen > 5000) p.lastSeen = now;

      const direct = [];
      let detach = false;
      for (const m of msgs) {
        const r = await handleMatchMessage(match, p, m, now, ctx);
        direct.push(...r.direct);
        if (r.detach) detach = true;
      }
      await tick(match, now, ctx);

      if (JSON.stringify(match) !== before) {
        const { data: upd } = await supabaseAdmin
          .from("game_matches")
          .update({
            state: match,
            version: row.version + 1,
            finished: !!match.finished,
            updated_at: new Date(now).toISOString(),
          })
          .eq("id", session.match_id)
          .eq("version", row.version)
          .select("id");
        if (!upd || !upd.length) continue; // lost the race: reload and replay
      }

      // committed: now the side effects
      for (const u of users.values()) {
        if (u && u.__dirty) {
          if (u.id === userId) Object.assign(me, u, { __dirty: false });
          await saveUser(u);
        }
      }
      for (const r of ctx.lb) {
        await supabaseAdmin.rpc("record_leaderboard", { _name: r.name, _score: r.score, _won: r.won, _tier: r.tier });
      }
      if (ctx.lb.length) lb = null;

      for (const m of direct) out.push({ m });
      for (const e of p.outbox) {
        let m = deliver(e.m);
        if (m.t === "end" && m.leaderboard === LB_MARK) m = { ...m, leaderboard: await getLB() };
        out.push({ mid: session.match_id, s: e.s, m });
      }
      if (detach || (match.finished && p.outbox.length === 0)) setS("match_id", null);
      return;
    }
    console.error("[caserace] match update kept conflicting", session.match_id);
  };

  const startMatch = async (host, guest, ranked, botLevel, branch = null) => {
    const { match, pickedKeys } = createMatch(host, guest, ranked, botLevel, now, branch);
    await supabaseAdmin
      .from("game_matches")
      .delete()
      .lt("updated_at", new Date(now - 24 * 3600 * 1000).toISOString());
    const { data: created, error } = await supabaseAdmin.from("game_matches").insert({ state: match }).select("id").single();
    if (error || !created) throw new Error("Match could not be created");
    for (const c of [host, guest]) {
      if (!c) continue;
      const keys = [...(c.recentCaseKeys || []), ...pickedKeys].slice(-6);
      if (c.uid === userId) {
        setS("match_id", created.id);
        setS("queued_at", null);
        setS("room_code", null);
        setS("recent_case_keys", keys);
      } else {
        await supabaseAdmin
          .from("game_sessions")
          .update({ match_id: created.id, queued_at: null, room_code: null, recent_case_keys: keys })
          .eq("user_id", c.uid);
      }
    }
  };

  const asEntrant = (uid, name, u, keys) => ({ uid, name, tier: u ? getPremTier(u) : 0, recentCaseKeys: keys || [] });
  const mine = () => asEntrant(userId, session.name || me.name, me, session.recent_case_keys);

  const handleLobby = async (m) => {
    if (typeof m.name === "string" && m.name.length > 100) return;
    switch (m.t) {
      case "play": {
        const nick = cleanNick(m.name) || session.name || me.name || `Doktor-${Math.floor(100 + Math.random() * 900)}`;
        setS("name", nick);
        const s = syncHearts(me);
        if (s.hearts <= 0) return void out.push({ m: { t: "noHearts", stats: s } });
        if (session.match_id || session.queued_at) return;
        const { data: opps } = await supabaseAdmin.rpc("claim_queue_opponent", { _me: userId });
        const opp = opps && opps[0];
        if (opp) {
          const oppU = await loadUser(opp.user_id);
          await startMatch(asEntrant(opp.user_id, opp.name || oppU?.name, oppU, opp.recent_case_keys), mine(), true, null);
        } else {
          setS("queued_at", new Date(now).toISOString());
          out.push({ m: { t: "queued" } });
        }
        return;
      }
      case "cancel":
        if (session.queued_at) setS("queued_at", null);
        return;
      case "playBot": {
        if (session.queued_at) setS("queued_at", null);
        setS("name", cleanNick(m.name) || me.name || "Doktor");
        const s = syncHearts(me);
        if (s.hearts <= 0) return void out.push({ m: { t: "noHearts", stats: s } });
        if (session.match_id) return;
        await startMatch(mine(), null, false, m.level || "asistan", typeof m.branch === "string" ? m.branch : null);
        return;
      }
      case "createRoom": {
        if (session.match_id) return;
        setS("name", cleanNick(m.name) || session.name || me.name || `Doktor-${Math.floor(100 + Math.random() * 900)}`);
        const code = String(Math.floor(100000 + Math.random() * 900000));
        setS("room_code", code);
        setS("queued_at", null);
        out.push({ m: { t: "roomCreated", code } });
        return;
      }
      case "joinRoom": {
        if (session.match_id) return;
        const code = String(m.code || "").trim().slice(0, 12);
        const { data: hosts } = code ? await supabaseAdmin.rpc("claim_room_host", { _me: userId, _code: code }) : { data: [] };
        const host = hosts && hosts[0];
        if (!host) return void out.push({ m: { t: "roomError", msg: "Oda bulunamadı veya süresi doldu." } });
        setS("name", cleanNick(m.name) || me.name || "Misafir");
        const hostU = await loadUser(host.user_id);
        await startMatch(asEntrant(host.user_id, host.name || hostU?.name, hostU, host.recent_case_keys), mine(), false, null);
        return;
      }
      case "cancelRoom":
        if (session.room_code) {
          setS("room_code", null);
          out.push({ m: { t: "roomCancelled" } });
        }
        return;
    }
  };

  let pending = [];
  for (const m of body.msgs) {
    if (ACCOUNT_TYPES.has(m.t)) {
      const replies = handleAccountMessage(me, m, m.t === "lb" ? await getLB() : null);
      for (const r of replies) out.push({ m: r });
    } else if (LOBBY_TYPES.has(m.t)) {
      if (session.match_id) {
        await runMatch(pending);
        pending = [];
      }
      await handleLobby(m);
    } else if (MATCH_TYPES.has(m.t)) {
      if (session.match_id) pending.push(m);
    } else {
      out.push({ m: { t: "error", code: "INVALID_TYPE" } });
    }
  }
  if (session.match_id) await runMatch(pending);

  await saveUser(me);
  if (Object.keys(patch).length) await supabaseAdmin.from("game_sessions").update(patch).eq("user_id", userId);
  if (body.online && !body.hello) out.push({ m: { t: "online", n: Math.max(1, await onlineCount()) } });

  const active = !!(session.match_id || session.queued_at || session.room_code);
  return JSON.stringify({ msgs: out, active });
}
