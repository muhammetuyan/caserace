import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState, type FormEvent } from "react";

import { supabase } from "@/integrations/supabase/client";
import { newPasswordError, PASSWORD_MAX } from "@/lib/caserace/password";

const TITLE = "Şifreni yenile // CaseRace";
const DESCRIPTION = "CaseRace hesabın için e-postana gelen bağlantıyla yeni bir şifre belirle.";
// Survives a reload of this tab only; set when the page is opened from a reset e-mail.
const RECOVERY_FLAG = "caserace-recovery";

export const Route = createFileRoute("/reset-password")({
  head: () => ({
    meta: [
      { title: TITLE },
      { name: "description", content: DESCRIPTION },
      { name: "robots", content: "noindex" },
      { property: "og:title", content: TITLE },
      { property: "og:description", content: DESCRIPTION },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ResetPassword,
});

type Phase = "checking" | "form" | "invalid" | "done";

function ResetPassword() {
  const [phase, setPhase] = useState<Phase>("checking");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    // Read the link's parameters before the sign-in client consumes and clears them.
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    const query = new URLSearchParams(window.location.search);
    const linkFailed = hash.has("error") || hash.has("error_code") || query.has("error");
    const fromLink = hash.get("type") === "recovery" || query.has("code");
    if (fromLink && !linkFailed) sessionStorage.setItem(RECOVERY_FLAG, "1");

    supabase.auth
      .getSession()
      .then(({ data }) => {
        if (cancelled) return;
        const allowed = !linkFailed && sessionStorage.getItem(RECOVERY_FLAG) === "1" && !!data.session;
        if (!allowed) sessionStorage.removeItem(RECOVERY_FLAG);
        setPhase(allowed ? "form" : "invalid");
      })
      .catch(() => {
        if (!cancelled) setPhase("invalid");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const problem = newPasswordError(password, confirm);
    if (problem) {
      setError(problem);
      return;
    }
    setError("");
    setSaving(true);
    const { error: updateError } = await supabase.auth.updateUser({ password });
    if (updateError) {
      setSaving(false);
      const msg = updateError.message;
      if (/different from the old|same/i.test(msg)) setError("Yeni şifren eskisinden farklı olmalı.");
      else if (/session|jwt|expired/i.test(msg)) {
        sessionStorage.removeItem(RECOVERY_FLAG);
        setPhase("invalid");
      } else if (/weak|pwned|password/i.test(msg)) setError("Bu şifre kabul edilmedi. Daha güçlü bir şifre seç.");
      else setError("Şifre güncellenemedi. Lütfen tekrar dene.");
      return;
    }
    sessionStorage.removeItem(RECOVERY_FLAG);
    // The old password may be known to someone else: close every other signed-in device.
    await supabase.auth.signOut({ scope: "others" }).catch(() => undefined);
    setSaving(false);
    setPassword("");
    setConfirm("");
    setPhase("done");
  }

  const field =
    "mt-1.5 w-full rounded-[10px] border-[1.5px] border-white/25 bg-white/10 px-3 py-2.5 text-base text-white placeholder:text-white/45 focus:border-[#5EEAC4] focus:ring-3 focus:ring-[#5EEAC4]/20 focus:outline-hidden";
  const cta =
    "inline-flex w-full items-center justify-center rounded-xl bg-[#5EEAC4] px-4 py-3 text-base font-bold text-[#07141a] transition-colors hover:bg-[#8AF2D6] disabled:opacity-60";

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#07141a] px-4 py-10 text-white">
      <div className="w-full max-w-md rounded-2xl border border-white/15 bg-[#0d2430] p-6 shadow-2xl sm:p-8">
        <p className="text-xs font-bold tracking-[0.18em] text-[#5EEAC4] uppercase">Doktor Hesabı</p>
        <h1 className="mt-1 text-2xl font-bold">Şifreni yenile</h1>

        {phase === "checking" && (
          <p role="status" className="mt-5 text-sm text-white/70">
            Bağlantı doğrulanıyor…
          </p>
        )}

        {phase === "invalid" && (
          <>
            <p role="alert" className="mt-4 text-sm leading-relaxed text-[#FFA59B]">
              Bu sıfırlama bağlantısı geçersiz ya da süresi dolmuş. Giriş penceresindeki “Şifremi unuttum” ile yeni
              bir bağlantı iste.
            </p>
            <Link to="/" className={`${cta} mt-6`}>
              Oyuna dön
            </Link>
          </>
        )}

        {phase === "form" && (
          <form onSubmit={onSubmit} noValidate className="mt-5">
            <label className="block text-sm font-semibold text-white/90">
              Yeni şifre
              <input
                type="password"
                autoComplete="new-password"
                placeholder="En az 8 karakter"
                maxLength={PASSWORD_MAX}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className={field}
                autoFocus
              />
            </label>
            <label className="mt-4 block text-sm font-semibold text-white/90">
              Yeni şifre (tekrar)
              <input
                type="password"
                autoComplete="new-password"
                maxLength={PASSWORD_MAX}
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                className={field}
              />
            </label>
            <p role="alert" className="mt-3 min-h-5 text-sm text-[#FFA59B]">
              {error}
            </p>
            <button type="submit" disabled={saving} className={`${cta} mt-2`}>
              {saving ? "Kaydediliyor…" : "Şifreyi kaydet"}
            </button>
          </form>
        )}

        {phase === "done" && (
          <>
            <p role="status" className="mt-4 text-sm leading-relaxed text-white/85">
              Şifren güncellendi ve giriş yaptın. Diğer cihazlardaki oturumların kapatıldı.
            </p>
            <Link to="/" className={`${cta} mt-6`}>
              Oyuna dön
            </Link>
          </>
        )}
      </div>
    </main>
  );
}
