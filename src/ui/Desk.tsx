import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { t } from "../lib/i18n";
import { beside, restore, useEditor } from "../state/editor";
import { useSettings } from "../state/settings";
import { activePane, rootInFront, useWorkspace } from "../state/workspace";
import { Divider } from "./bits";
import { Panes } from "./Panes";

const Editor = lazy(() => import("./Editor"));

/** What is worked on: the terminals, and at their right the files that are open. */
export function Desk() {
  const root = useWorkspace((s) => rootInFront(s) || undefined);
  const focus = useWorkspace((s) => s.focusMode);
  const pane = useWorkspace((s) => activePane(s)?.id);
  const any = useEditor((s) => root !== undefined && beside(root, pane, s).file !== undefined);
  const large = useEditor((s) => s.large) && any;
  const share = useSettings((s) => s.settings.editorShare);
  const box = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    if (root) restore(root);
  }, [root]);
  useEffect(() => {
    if (!box.current) return;
    const watch = new ResizeObserver(([one]) => setNarrow(one.contentRect.width < 720));
    watch.observe(box.current);
    return () => watch.disconnect();
  }, []);
  const editing = any && !focus && root !== undefined;
  const dir = narrow ? "column" : "row";
  // The terminals keep their place in the list: opening a file must not make them again.
  return (
    <div ref={box} className={`desk to-${dir}`}>
      {!(editing && large) && (
        <div key="panes" className="desk-panes" style={{ flex: editing ? `${1 - share} 1 0` : "1 1 0" }}>
          <Panes />
        </div>
      )}
      {editing && !large && (
        <Divider
          dir={dir}
          label={t("Separación entre el editor y las terminales", "Divider between the editor and the terminals")}
          value={(1 - share) * 100}
          onMove={(delta, event) => {
            const size = box.current?.getBoundingClientRect();
            if (!size) return;
            const [whole, from] = narrow ? [size.height, event && size.bottom - event.clientY] : [size.width, event && size.right - event.clientX];
            useSettings.getState().set("editorShare", Math.min(0.8, Math.max(0.2, from === null ? useSettings.getState().settings.editorShare - delta / whole : from / whole)));
          }}
        />
      )}
      {editing && (
        <div className="desk-editor" style={{ flex: large ? "1 1 0" : `${share} 1 0` }}>
          <Suspense fallback={<section className="editor" />}>
            <Editor root={root} pane={pane} />
          </Suspense>
        </div>
      )}
    </div>
  );
}
