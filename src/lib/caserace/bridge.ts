// Browser-side bridge between the original game client (served unchanged inside an iframe from
// /caserace/game.html) and the app: it stands in for the old WebSocket and the old /api/* auth
// endpoints. The game reaches it as window.parent.CaseRaceBridge.
import { supabase } from "@/integrations/supabase/client";
import { lovable } from "@/integrations/lovable/index";
import cocukKiz from "@/assets/models/cocuk_kiz.glb.asset.json";
import erkek from "@/assets/models/erkek.glb.asset.json";
import erkekCocuk from "@/assets/models/erkek_cocuk.glb.asset.json";
import kadin from "@/assets/models/kadin.glb.asset.json";
import komidin from "@/assets/models/komidin.glb.asset.json";
import yasliErkek from "@/assets/models/yasli_erkek.glb.asset.json";
import yasliKadin from "@/assets/models/yasli_kadin.glb.asset.json";
import yatak from "@/assets/models/yatak.glb.asset.json";

type Call = (opts: { data: { body: string } }) => Promise<{ payload: string }>;
type AuthResult = { ok: boolean; token?: string; user?: null; error?: string; pending?: boolean };
type Envelope = { mid?: string; s?: number; m: { t: string } };

const ACTIVE_POLL_MS = 1000;
const IDLE_POLL_MS = 8000;
const ONLINE_EVERY_MS = 10000;

const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;

const fail = (error: string): AuthResult => ({ ok: false, error });

export interface CaseRaceBridge {
  hasSession: boolean;
  models: Record<string, string>;
  createSocket(): unknown;
  auth(url: string, body: { email?: string; password?: string; name?: string }): Promise<AuthResult>;
  google(): Promise<AuthResult>;
  logout(): Promise<void>;
}

export function createBridge(callPublic: Call, callAuthed: Call): CaseRaceBridge {
  const bridge: CaseRaceBridge = {
    hasSession: false,
    models: {
      "models/cocuk_kiz.glb": cocukKiz.url,
      "models/erkek.glb": erkek.url,
      "models/erkek_cocuk.glb": erkekCocuk.url,
      "models/kadin.glb": kadin.url,
      "models/komidin.glb": komidin.url,
      "models/yasli_erkek.glb": yasliErkek.url,
      "models/yasli_kadin.glb": yasliKadin.url,
      "models/yatak.glb": yatak.url,
    },

    createSocket() {
      // Same surface the game used on a WebSocket: readyState, send(), onopen/onmessage/onclose.
      const sock = {
        readyState: 0,
        onopen: null as null | (() => void),
        onmessage: null as null | ((e: { data: string }) => void),
        onclose: null as null | (() => void),
        send(text: string) {
          try {
            queue.push(JSON.parse(text));
          } catch {
            return;
          }
          schedule(0);
        },
        close() {
          shutdown(false);
        },
      };
      let queue: unknown[] = [];
      let lastSeq = 0;
      let matchId = "";
      let needHello = true;
      let busy = false;
      let again = false;
      let fails = 0;
      let active = false;
      let lastOnline = Date.now();
      let timer: ReturnType<typeof setTimeout> | undefined;
      let dead = false;

      const emit = (m: unknown) => sock.onmessage?.({ data: JSON.stringify(m) });

      function shutdown(notify: boolean) {
        if (dead) return;
        dead = true;
        clearTimeout(timer);
        sock.readyState = 3;
        if (notify) sock.onclose?.();
      }

      function schedule(ms: number) {
        if (dead) return;
        clearTimeout(timer);
        timer = setTimeout(flush, ms);
      }

      async function flush() {
        if (dead) return;
        if (busy) {
          again = true;
          return;
        }
        busy = true;
        const msgs = queue;
        queue = [];
        const wantOnline = Date.now() - lastOnline > ONLINE_EVERY_MS;
        const body = JSON.stringify({ msgs, ack: lastSeq, mid: matchId, hello: needHello, online: wantOnline });
        try {
          let res: { payload: string };
          if (bridge.hasSession) {
            try {
              res = await callAuthed({ data: { body } });
            } catch (err) {
              if (!/unauthorized/i.test(String(err instanceof Error ? err.message : err))) throw err;
              // the session ended: fall back to the signed-out lobby
              bridge.hasSession = false;
              res = await callPublic({ data: { body } });
              emit({ t: "auth", ok: false });
            }
          } else {
            res = await callPublic({ data: { body } });
          }
          const parsed = JSON.parse(res.payload) as { msgs: Envelope[]; active: boolean };
          fails = 0;
          if (wantOnline) lastOnline = Date.now();
          active = parsed.active;
          if (sock.readyState === 0) {
            sock.readyState = 1;
            sock.onopen?.();
          }
          for (const e of parsed.msgs) {
            if (typeof e.s === "number") {
              // each match numbers its messages from 1; skip ones already shown
              if (e.mid !== matchId) {
                matchId = e.mid ?? "";
                lastSeq = 0;
              }
              if (e.s <= lastSeq) continue;
              lastSeq = e.s;
            }
            if (e.m.t === "hello") needHello = false;
            emit(e.m);
          }
        } catch (err) {
          console.warn("[CaseRace] bağlantı hatası", err);
          queue = [...msgs, ...queue];
          fails += 1;
          if (fails >= 4) {
            busy = false;
            shutdown(true);
            return;
          }
        }
        busy = false;
        const next = again || queue.length ? 0 : fails ? 1500 : active ? ACTIVE_POLL_MS : IDLE_POLL_MS;
        again = false;
        schedule(next);
      }
      schedule(0);
      return sock;
    },

    async auth(url, body) {
      const email = String(body.email ?? "").trim().toLowerCase();
      const password = String(body.password ?? "");
      if (url === "/api/register") {
        const name = String(body.name ?? "").replace(/[\u0000-\u001f<>]/g, "").replace(/\s+/g, " ").trim().slice(0, 20);
        if (!EMAIL_RE.test(email)) return fail("Geçerli bir e-posta adresi yaz.");
        if (name.length < 2) return fail("Adın en az 2 karakter olmalı.");
        if (password.length < 8 || password.length > 200) return fail("Şifre en az 8 karakter olmalı.");
        const { data, error } = await supabase.auth.signUp({
          email,
          password,
          options: { emailRedirectTo: window.location.origin, data: { name } },
        });
        if (error) {
          if (/already|registered/i.test(error.message)) return fail("Bu e-posta ile zaten bir hesap var.");
          if (/rate|too many/i.test(error.message)) return fail("Çok fazla deneme. Biraz bekleyip tekrar dene.");
          if (/password/i.test(error.message)) return fail("Bu şifre kabul edilmedi. Daha güçlü bir şifre seç.");
          return fail("Hesap açılamadı. Lütfen tekrar dene.");
        }
        if (data.user && data.user.identities && data.user.identities.length === 0) {
          return fail("Bu e-posta ile zaten bir hesap var.");
        }
        if (!data.session) {
          return fail("Hesabın oluşturuldu! E-postana gönderdiğimiz doğrulama bağlantısına tıkla, ardından giriş yap.");
        }
        bridge.hasSession = true;
        return { ok: true, token: "session", user: null };
      }
      if (url === "/api/forgot") {
        if (!EMAIL_RE.test(email)) return fail("Geçerli bir e-posta adresi yaz.");
        const { error } = await supabase.auth.resetPasswordForEmail(email, {
          redirectTo: `${window.location.origin}/reset-password`,
        });
        if (error) {
          if (/rate|too many|security purposes/i.test(error.message)) {
            return fail("Çok fazla deneme. Biraz bekleyip tekrar dene.");
          }
          if (/not allowed|invalid/i.test(error.message)) return fail("Geçerli bir e-posta adresi yaz.");
          return fail("Bağlantı gönderilemedi. Lütfen tekrar dene.");
        }
        // Same answer whether or not the address has an account, so it cannot be used to probe.
        return { ok: true };
      }
      if (url === "/api/login") {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) {
          if (/not confirmed/i.test(error.message)) {
            return fail("E-posta adresin henüz doğrulanmadı. Gelen kutundaki bağlantıya tıkla.");
          }
          if (/rate|too many/i.test(error.message)) return fail("Çok fazla deneme. Biraz bekleyip tekrar dene.");
          return fail("E-posta ya da şifre hatalı.");
        }
        bridge.hasSession = true;
        return { ok: true, token: "session", user: null };
      }
      return fail("Bir hata oluştu.");
    },

    async google() {
      const result = await lovable.auth.signInWithOAuth("google", { redirect_uri: window.location.origin });
      if (result.error) return fail("Google girişi doğrulanamadı.");
      if ("redirected" in result && result.redirected) return { ok: false, pending: true };
      bridge.hasSession = true;
      return { ok: true, token: "session", user: null };
    },

    async logout() {
      bridge.hasSession = false;
      await supabase.auth.signOut();
    },
  };

  return bridge;
}

/** Reads the stored sign-in once, before the game loads. */
export async function initBridgeSession(bridge: CaseRaceBridge): Promise<void> {
  const { data } = await supabase.auth.getSession();
  bridge.hasSession = !!data.session;
}
