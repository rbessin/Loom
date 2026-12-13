import { useState } from "react";
import { useApp } from "../hooks";
import type { Modal } from "../engine";

export function Toasts() {
  const app = useApp();
  return (
    <div className="toasts">
      {app.toasts.map((t) => (
        <div key={t.id} className={`toast ${t.level}`} data-testid="toast">
          {t.text}
        </div>
      ))}
    </div>
  );
}

export function ModalHost() {
  const app = useApp();
  return app.modal ? <ModalView modal={app.modal} key={app.modal.title} /> : null;
}

function ModalView({ modal }: { modal: Modal }) {
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries((modal.fields ?? []).map((f) => [f.key, f.value])));
  const primary = modal.buttons.find((b) => b.primary) ?? modal.buttons[modal.buttons.length - 1]!;
  const cancel = modal.buttons.find((b) => b.value === "cancel");
  return (
    <div className="modal-backdrop" onPointerDown={() => cancel && modal.resolve({ button: "cancel", values })}>
      <form
        className="modal"
        onPointerDown={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          modal.resolve({ button: primary.value, values });
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape" && cancel) modal.resolve({ button: "cancel", values });
        }}
      >
        <div className="modal-title">{modal.title}</div>
        {modal.message && <p>{modal.message}</p>}
        {(modal.fields ?? []).map((f, i) => (
          <label key={f.key} className="field">
            <span>{f.label}</span>
            {f.options ? (
              <select value={values[f.key]} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })}>
                {f.options.map((o) => (
                  <option key={o}>{o}</option>
                ))}
              </select>
            ) : (
              <input autoFocus={i === 0} value={values[f.key]} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })} data-testid={`modal-${f.key}`} />
            )}
          </label>
        ))}
        <div className="modal-buttons">
          {modal.buttons.map((b) => (
            <button
              key={b.value}
              type={b === primary ? "submit" : "button"}
              className={b.primary ? "primary" : ""}
              autoFocus={!modal.fields?.length && b === primary}
              onClick={b === primary ? undefined : () => modal.resolve({ button: b.value, values })}
              data-testid={`modal-${b.value}`}
            >
              {b.label}
            </button>
          ))}
        </div>
      </form>
    </div>
  );
}
