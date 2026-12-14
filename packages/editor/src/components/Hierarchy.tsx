import { useEffect, useRef, useState } from "react";
import type { Node } from "@loom/runtime";
import { useApp } from "../hooks";
import type { EditorApp } from "../engine";
import { Icon, TypeIcon } from "./icons";
import { AddNodeDialog } from "./AddNodeDialog";

type DropPos = "before" | "after" | "inside";

export function Hierarchy() {
  const app = useApp();
  const s = app.session;
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [adding, setAdding] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number; node: Node } | null>(null);
  const [drop, setDrop] = useState<{ id: string; pos: DropPos } | null>(null);
  const dragId = useRef<string | null>(null);

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    window.addEventListener("pointerdown", close);
    return () => window.removeEventListener("pointerdown", close);
  }, [menu]);

  if (!s.hasScene) {
    return (
      <div className="panel-body">
        <div className="empty-state">
          <Icon name="sceneFile" size={22} />
          <div className="empty-title">No scene open</div>
          <div className="empty-text">Open one from Files, or start a fresh one.</div>
          <button className="primary" onClick={() => void app.newScene()}>
            <Icon name="plus" /> New scene
          </button>
        </div>
      </div>
    );
  }

  const toggle = (id: string) => {
    const next = new Set(collapsed);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setCollapsed(next);
  };

  const onDropOn = (target: Node, pos: DropPos, e: React.DragEvent) => {
    e.preventDefault();
    setDrop(null);
    const res = e.dataTransfer.getData("application/x-loom-res");
    const parent = pos === "inside" ? target : (target.getParent() ?? target);
    const index = pos === "inside" ? undefined : target.getIndex() + (pos === "after" ? 1 : 0);
    if (res) {
      if (res.endsWith(".scene.json")) app.edit(() => app.select(s.instanceScene(app.pathOf(parent), res, undefined, {}, index)));
      return;
    }
    const id = dragId.current;
    dragId.current = null;
    const node = id ? app.nodeById(id) : null;
    if (!node || node === target) return;
    let i = index;
    // Moving down within the same parent: the node's own slot disappears first.
    if (i !== undefined && node.getParent() === parent && node.getIndex() < i) i--;
    app.edit(() => s.reparentNode(app.pathOf(node), app.pathOf(parent), i));
  };

  const row = (node: Node, depth: number): React.ReactNode => {
    const kids = node.getChildren();
    const isCollapsed = collapsed.has(node.id) || (node._instanceOf !== null && node !== s.sceneRoot && !collapsed.has(`open:${node.id}`));
    const selected = app.selectedId === node.id;
    const internal = node._instanceOwner !== null;
    const info = s.registry.infoForNode(node);
    const dropHere = drop?.id === node.id ? drop.pos : null;
    const toggleOpen = () => {
      if (node._instanceOf && node !== s.sceneRoot) toggle(`open:${node.id}`);
      else toggle(node.id);
    };
    return (
      <div key={node.id}>
        <div
          className={`tree-row${selected ? " selected" : ""}${internal ? " internal" : ""}${dropHere ? ` drop-${dropHere}` : ""}`}
          style={{ paddingLeft: 6 + depth * 14 }}
          draggable={node !== s.sceneRoot && !internal}
          onDragStart={(e) => {
            dragId.current = node.id;
            e.dataTransfer.setData("text/plain", node.name);
            e.dataTransfer.effectAllowed = "move";
          }}
          onDragOver={(e) => {
            const ext = e.dataTransfer.types.includes("application/x-loom-res");
            if (!dragId.current && !ext) return;
            e.preventDefault();
            const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
            const y = (e.clientY - r.top) / r.height;
            const pos: DropPos = node === s.sceneRoot ? "inside" : y < 0.25 ? "before" : y > 0.75 ? "after" : "inside";
            if (drop?.id !== node.id || drop.pos !== pos) setDrop({ id: node.id, pos });
          }}
          onDragLeave={() => setDrop(null)}
          onDrop={(e) => onDropOn(node, drop?.id === node.id ? drop.pos : "inside", e)}
          onClick={() => app.select(node)}
          onDoubleClick={() => {
            if (!internal) {
              app.renamingId = node.id;
              app.bump();
            }
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            app.select(node);
            setMenu({ x: e.clientX, y: e.clientY, node });
          }}
          data-testid={`tree-${app.pathOf(node)}`}
        >
          <span className="twisty" onClick={(e) => (e.stopPropagation(), toggleOpen())}>
            {kids.length ? <Icon name={isCollapsed ? "chevronRight" : "chevronDown"} size={12} /> : null}
          </span>
          <TypeIcon type={info.nativeType} />
          {app.renamingId === node.id ? (
            <RenameInput app={app} node={node} />
          ) : (
            <span className="node-name">{node.name}</span>
          )}
          {info.script && (
            <span className="badge script" title={info.script}>
              <Icon name="script" size={11} />
              {info.name}
            </span>
          )}
          {node._instanceOf && node !== s.sceneRoot && (
            <span className="badge instance" title={`Instance of ${node._instanceOf}`}>
              <Icon name="instance" size={12} />
            </span>
          )}
          {node.getGroups().length > 0 && (
            <span className="badge group" title={`Groups: ${node.getGroups().join(", ")}`}>
              <Icon name="hash" size={12} />
            </span>
          )}
        </div>
        {!isCollapsed && kids.map((c) => row(c, depth + 1))}
      </div>
    );
  };

  const sel = app.selected;
  return (
    <div className="panel-body hierarchy">
      <div className="panel-tools">
        <button className="primary" onClick={() => setAdding(true)} title="Add a child node to the selection (Ctrl+A)" data-testid="add-node">
          <Icon name="plus" /> Add node
        </button>
        <span className="grow" />
        <button className="icon-btn" disabled={!sel || sel === s.sceneRoot} onClick={() => app.duplicateSelected()} title="Duplicate (Ctrl+D)" aria-label="Duplicate">
          <Icon name="duplicate" />
        </button>
        <button className="icon-btn danger" disabled={!sel || sel === s.sceneRoot} onClick={() => app.deleteSelected()} title="Delete (Del)" aria-label="Delete">
          <Icon name="trash" />
        </button>
      </div>
      <div className="tree">{row(s.sceneRoot, 0)}</div>
      {adding && <AddNodeDialog onClose={() => setAdding(false)} />}
      {menu && (
        <div className="context-menu" style={{ left: menu.x, top: menu.y }} onPointerDown={(e) => e.stopPropagation()}>
          <MenuItem label="Add child node…" onClick={() => (setMenu(null), setAdding(true))} />
          {menu.node !== s.sceneRoot && !menu.node._instanceOwner && (
            <>
              <MenuItem label="Rename (F2)" onClick={() => (setMenu(null), (app.renamingId = menu.node.id), app.bump())} />
              <MenuItem label="Duplicate (Ctrl+D)" onClick={() => (setMenu(null), app.duplicateSelected())} />
              <MenuItem label="Delete (Del)" onClick={() => (setMenu(null), app.deleteSelected())} />
            </>
          )}
          <MenuItem label="Copy path" onClick={() => (setMenu(null), void navigator.clipboard?.writeText(app.pathOf(menu.node)))} />
          <MenuItem label="Frame in viewport (F)" onClick={() => (setMenu(null), app.frameSelected())} />
        </div>
      )}
    </div>
  );
}

function MenuItem({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <div className="menu-item" onClick={onClick}>
      {label}
    </div>
  );
}

function RenameInput({ app, node }: { app: EditorApp; node: Node }) {
  const [value, setValue] = useState(node.name);
  const done = useRef(false);
  const commit = (ok: boolean) => {
    if (done.current) return;
    done.current = true;
    app.renamingId = null;
    if (ok && value.trim() && value !== node.name) app.edit(() => app.session.renameNode(app.pathOf(node), value.trim()));
    else app.bump();
  };
  return (
    <input
      className="rename"
      autoFocus
      value={value}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setValue(e.target.value)}
      onClick={(e) => e.stopPropagation()}
      onBlur={() => commit(true)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") commit(true);
        if (e.key === "Escape") commit(false);
      }}
      data-testid="rename-input"
    />
  );
}
