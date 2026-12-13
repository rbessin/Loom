import { useEffect, useRef, useState } from "react";
import { useLogs } from "../hooks";

/** The session log: prints, warnings, errors (the same log agents read with get_logs). */
export function Output() {
  const app = useLogs();
  const [level, setLevel] = useState<"all" | "warn" | "error">("all");
  const [since, setSince] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const entries = app
    .logEntries()
    .filter((e) => e.seq > since && (level === "all" || (level === "warn" ? e.level !== "info" : e.level === "error")))
    .slice(-500);
  useEffect(() => {
    const el = ref.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  });
  return (
    <div className="panel-body output">
      <div className="panel-tools">
        <select value={level} onChange={(e) => setLevel(e.target.value as typeof level)}>
          <option value="all">All</option>
          <option value="warn">Warnings + errors</option>
          <option value="error">Errors</option>
        </select>
        <button onClick={() => setSince(app.session.logger.lastSeq)}>Clear</button>
      </div>
      <div
        className="log"
        ref={ref}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 20;
        }}
      >
        {entries.map((e) => (
          <div key={e.seq} className={`log-line ${e.level}`}>
            <span className="muted">f{e.frame}</span> {e.source && <span className="src">{e.source}</span>} {e.message}
            {e.count > 1 && <span className="count">×{e.count}</span>}
          </div>
        ))}
      </div>
    </div>
  );
}
