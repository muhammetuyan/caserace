import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";

import { createBridge, initBridgeSession, type CaseRaceBridge } from "@/lib/caserace/bridge";
import { gameCall, gamePublic } from "@/lib/caserace/game.functions";

declare global {
  interface Window {
    CaseRaceBridge?: CaseRaceBridge;
  }
}

const TITLE = "CaseRace // Klinik Vaka Düellosu";
const DESCRIPTION =
  "CaseRace: Rastgele bir rakiple eşleş, kendi odandaki hastayı incele, tanıyı önce sen koy.";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: TITLE },
      { name: "description", content: DESCRIPTION },
      { property: "og:title", content: TITLE },
      { property: "og:description", content: DESCRIPTION },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    // The game frame opens only after the session check; fetching its heaviest scripts
    // meanwhile lets the 3D room start sooner.
    links: [
      { rel: "modulepreload", href: "/caserace/vendor/three.core.js" },
      { rel: "modulepreload", href: "/caserace/vendor/three.module.js" },
    ],
  }),
  component: Index,
});

// The game itself is the original client, served as-is from /caserace/game.html so its own
// styles and scripts stay untouched. This page only hosts it and provides the bridge it talks to.
function Index() {
  const callPublic = useServerFn(gamePublic);
  const callAuthed = useServerFn(gameCall);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const bridge = createBridge(callPublic, callAuthed);
    window.CaseRaceBridge = bridge;
    initBridgeSession(bridge)
      .catch(() => undefined)
      .then(() => {
        if (!cancelled) setReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, [callPublic, callAuthed]);

  return (
    <main className="fixed inset-0 bg-[#07141a]">
      <h1 className="sr-only">{TITLE}</h1>
      {ready ? (
        <iframe
          src="/caserace/game.html"
          title="CaseRace oyunu"
          className="h-full w-full border-0"
          allow="clipboard-write; fullscreen; autoplay"
        />
      ) : (
        <p role="status" className="flex h-full items-center justify-center text-sm text-white/70">
          CaseRace yükleniyor…
        </p>
      )}
    </main>
  );
}
