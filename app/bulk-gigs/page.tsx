"use client";

// Bulk Open Gigs: the map fills the page (BulkMap); everything the page did
// before (hosts, generate, upload / edit / delete) is in the settings panel
// laid over it. The panel stays mounted while closed, so nothing is lost.

import { useState } from "react";
import { Megaphone, Sparkles, X } from "lucide-react";
import AdminLayout from "@/components/layout/AdminLayout";
import { useAuthGuard } from "@/hooks/useAuthGuard";
import GigWorkbook from "./GigWorkbook";
import BulkMap from "./BulkMap";
import SimCards from "./SimCards";
import GigDrawer from "./GigDrawer";
import HireDrawer from "./HireDrawer";
import { MapAreaProvider, useMapArea } from "./mapArea";
import { BulkStyles } from "./bulkUi";

export default function BulkGigsPage() {
  useAuthGuard({ module: "bulk-gigs" });
  const [panel, setPanel] = useState(false);

  return (
    <AdminLayout
      title="Bulk Open Gigs"
      subtitle="Draw where the gigs go on the map; the settings panel posts, changes and deletes them."
    >
      <BulkStyles />
      <style>{`
        .bg-shell { position: relative; margin: -28px -28px -40px; height: calc(100dvh - var(--topbar-height)); overflow: hidden; }
        @media (max-width: 768px) { .bg-shell { margin: -20px -16px; } }
        .bg-fabs { position: absolute; top: 14px; right: 14px; z-index: 6; display: flex; flex-direction: column; align-items: flex-end; gap: 8px; }
        .bg-fab { display: inline-flex; align-items: center; gap: 6px; font: inherit; font-size: 13px; font-weight: 600;
          padding: 9px 14px; border-radius: 10px; border: 1px solid var(--border); background: var(--bg-surface); color: var(--text-primary); cursor: pointer; box-shadow: 0 6px 24px rgba(0,0,0,.16); }
        .bg-fab:hover { border-color: var(--blue); color: var(--blue); }
        .bg-panel { position: absolute; top: 0; right: 0; bottom: 0; z-index: 7; width: min(760px, 100%); background: var(--bg-base); border-left: 1px solid var(--border);
          box-shadow: -10px 0 30px rgba(0,0,0,.18); display: flex; flex-direction: column; transition: transform .22s ease; }
        .bg-panel.closed { transform: translateX(105%); pointer-events: none; }
        .bg-panel-head { display: flex; align-items: center; justify-content: space-between; padding: 12px 16px; border-bottom: 1px solid var(--border); background: var(--bg-surface); }
        .bg-panel-head b { font-size: 14px; color: var(--text-primary); }
        .bg-panel-body { flex: 1; overflow: auto; padding: 16px; display: flex; flex-direction: column; gap: 16px; }
        .bg-x { display: inline-flex; padding: 6px; border-radius: 8px; border: 0; background: transparent; color: var(--text-secondary); cursor: pointer; }
        .bg-x:hover { background: var(--bg-elevated); color: var(--text-primary); }
      `}</style>
      <MapAreaProvider>
        <div className="bg-shell">
          <BulkMap />
          <SimCards />
          <GigDrawer />
          <HireDrawer />
          {!panel && (
            <Fabs onOpen={() => setPanel(true)} />
          )}
          <aside className={`bg-panel${panel ? "" : " closed"}`} aria-hidden={!panel}>
            <div className="bg-panel-head">
              <PanelTitle />
              <button type="button" className="bg-x" onClick={() => setPanel(false)} aria-label="Close settings"><X size={18} /></button>
            </div>
            <div className="bg-panel-body">
              {/* The map's area tools (BulkMap) appear here. */}
              <div id="bg-area-slot" />
              <GigWorkbook />
            </div>
          </aside>
        </div>
      </MapAreaProvider>
    </AdminLayout>
  );
}

/** The two map buttons: gig tools, or only Create Post to Hire. */
function Fabs({ onOpen }: { onOpen: () => void }) {
  const ctx = useMapArea();
  return (
    <div className="bg-fabs">
      <button type="button" className="bg-fab" onClick={() => { ctx?.setPanelMode("gigs"); onOpen(); }} aria-label="Create gig simulation">
        <Sparkles size={16} /> Create gig simulation
      </button>
      <button type="button" className="bg-fab" onClick={() => { ctx?.openHire(); onOpen(); }} aria-label="Create Post to Hire">
        <Megaphone size={16} /> Create Post to Hire
      </button>
    </div>
  );
}

function PanelTitle() {
  const ctx = useMapArea();
  return <b>{ctx?.panelMode === "hire" ? "Create Post to Hire" : "Gig simulation"}</b>;
}
