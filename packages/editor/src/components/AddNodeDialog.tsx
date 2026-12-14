import { useMemo, useState } from "react";
import { useApp } from "../hooks";
import { Icon, TypeIcon } from "./icons";

interface Choice {
  label: string;
  type: string;
  script: string | null;
  base: string;
  description: string;
}

/** Searchable list of node types and script classes; adds the pick under the selected node. */
export function AddNodeDialog({ onClose }: { onClose: () => void }) {
  const app = useApp();
  const s = app.session;
  const [q, setQ] = useState("");
  const [index, setIndex] = useState(0);
  const choices = useMemo<Choice[]>(() => {
    const out: Choice[] = s.registry.typeNames().map((t) => {
      const info = s.registry.info(t);
      return { label: t, type: t, script: null, base: info.base ?? "", description: info.description };
    });
    for (const p of s.registry.scriptPaths()) {
      try {
        const info = s.registry.infoForClass(s.registry.getScript(p));
        out.push({ label: info.name, type: info.nativeType, script: p, base: info.base ?? info.nativeType, description: p });
      } catch {
        // Broken script: skip.
      }
    }
    return out;
  }, [s.registry, s.registry.scriptPaths().join()]);
  const filtered = choices.filter((c) => (c.label + " " + c.base + " " + c.description).toLowerCase().includes(q.toLowerCase()));
  const pick = (c: Choice | undefined) => {
    if (!c) return;
    const sel = app.selected ?? s.sceneRoot;
    // Instances can't get children; add next to them instead.
    const parent = sel._instanceOwner || (sel._instanceOf && sel !== s.sceneRoot) ? (sel.getParent() ?? s.sceneRoot) : sel;
    const ok = app.edit(() => {
      const n = s.addNode(app.pathOf(parent), c.type, c.script ? c.label : undefined, {}, c.script ? { script: c.script } : {});
      app.select(n);
    });
    if (ok) onClose();
  };
  return (
    <div className="modal-backdrop" onPointerDown={onClose}>
      <div className="modal add-node" onPointerDown={(e) => e.stopPropagation()}>
        <div className="modal-title">Add node</div>
        <div className="search-box">
          <Icon name="search" />
          <input
          autoFocus
          placeholder="Search types and scripts…"
          value={q}
          onChange={(e) => (setQ(e.target.value), setIndex(0))}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "ArrowDown") setIndex((i) => Math.min(filtered.length - 1, i + 1));
            else if (e.key === "ArrowUp") setIndex((i) => Math.max(0, i - 1));
            else if (e.key === "Enter") pick(filtered[index]);
            else if (e.key === "Escape") onClose();
          }}
          data-testid="add-node-search"
          />
        </div>
        <div className="choice-list">
          {filtered.map((c, i) => (
            <div key={c.label + (c.script ?? "")} className={`choice${i === index ? " active" : ""}`} onMouseEnter={() => setIndex(i)} onClick={() => pick(c)}>
              <TypeIcon type={c.type} />
              <span className="choice-name">{c.label}</span>
              <span className="muted">{c.script ? `script · extends ${c.base}` : c.base}</span>
              {c.description && !c.script && <div className="choice-desc">{c.description}</div>}
            </div>
          ))}
          {!filtered.length && <div className="muted pad">No node type or script matches “{q}”.</div>}
        </div>
      </div>
    </div>
  );
}
