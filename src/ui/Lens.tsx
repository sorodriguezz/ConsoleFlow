import { ArrowDown, ArrowLeft, ArrowUp, ArrowUpDown, CircleAlert, Search, Terminal } from "lucide-react";
import { type CSSProperties, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { readCsv } from "../lib/csv";
import { lang, t } from "../lib/i18n";
import { csvIndex, csvView, type CsvOrder, locate, testReport, type TestReport } from "../lib/lens";
import { focusPane, openDialog, useWorkspace } from "../state/workspace";
import { type Block, terms } from "../term/term";
import { Button, Modal, Segmented } from "./bits";
import { Rows } from "./Rows";
import { Select } from "./Select";

const close = () => openDialog(null);
const OUTPUT_LINES = 20_000;
const OUTPUT_CHARS = 1_000_000;
const FAILURES_SHOWN = 200;

export function seeOutput(pane: string, block: Block) {
  const term = terms.get(pane);
  if (!term) return;
  // Whole lines are counted, not rows: how much is kept does not depend on the width.
  const raw = term.textOf(block, Infinity);
  const lines = raw.split("\n");
  const long = lines.length > OUTPUT_LINES;
  const kept = long ? lines.slice(-OUTPUT_LINES).join("\n") : raw;
  const truncated = long || kept.length > OUTPUT_CHARS || block.output.isDisposed;
  openDialog({ type: "lens", pane, block: block.id, command: block.command, output: kept.slice(-OUTPUT_CHARS), truncated });
}

type Json = null | boolean | number | string | Json[] | { [name: string]: Json };

function JsonTree({ name, value, depth = 0 }: { name?: string; value: Json; depth?: number }) {
  const [expanded, setExpanded] = useState(depth === 0);
  if (value === null || typeof value !== "object") return <div><code>{name === undefined ? "" : `${name}: `}{JSON.stringify(value)}</code></div>;
  const array = Array.isArray(value);
  const entries = Object.entries(value);
  return (
    <details open={expanded} onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary><code>{name === undefined ? "" : `${name}: `}{array ? `[${entries.length}]` : `{${entries.length}}`}</code></summary>
      {expanded && depth < 60 && entries.slice(0, 250).map(([key, child]) => <JsonTree key={key} name={key} value={child} depth={depth + 1} />)}
      {expanded && (depth >= 60 || entries.length > 250) && <small>{t("Vista parcial. El texto conserva el contenido.", "Partial view. Switch to text for the content.")}</small>}
    </details>
  );
}

function CsvLens({ rows }: { rows: string[][] }) {
  const [head, ...body] = rows;
  const headers = useMemo(() => head.slice(0, 60).map((value, index) =>
    value.trim() || t(`Columna ${index + 1}`, `Column ${index + 1}`)), [head]);
  const indexed = useMemo(() => csvIndex(body), [rows]);
  const [query, setQuery] = useState("");
  const [column, setColumn] = useState<number | null>(null);
  const [value, setValue] = useState("");
  const [order, setOrder] = useState<CsvOrder | null>(null);
  const wanted = useDeferredValue(query);
  const columnValue = useDeferredValue(value);
  const locale = lang();
  const number = useMemo(() => new Intl.NumberFormat(locale), [locale]);
  const shown = useMemo(() => csvView(indexed, { query: wanted, column, value: columnValue, order }, locale), [indexed, wanted, column, columnValue, order, locale]);
  const clear = () => { setQuery(""); setColumn(null); setValue(""); setOrder(null); };
  const sort = (index: number) => setOrder((old) => old?.column !== index ? { column: index, descending: false } : old.descending ? null : { column: index, descending: true });
  return (
    <section className="lens-csv" aria-label={t("Tabla CSV", "CSV table")} style={{ "--lens-columns": headers.length } as CSSProperties}>
      <div className="lens-csv-tools">
        <label className="lens-search">
          <Search size={15} aria-hidden="true" />
          <input type="search" aria-label={t("Buscar en todas las columnas", "Search all columns")} placeholder={t("Buscar en la tabla…", "Search the table…")} value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
        <Select label={t("Columna para filtrar", "Column to filter")} value={column === null ? "" : String(column)}
          options={[{ value: "", label: t("Filtrar por columna", "Filter by column") }, ...headers.map((header, index) => ({ value: String(index), label: header }))]}
          onChange={(index) => setColumn(index === "" ? null : Number(index))} />
        {column !== null && <input type="search" className="lens-column-filter"
          aria-label={t(`Filtrar ${headers[column]}`, `Filter ${headers[column]}`)} placeholder={t("Contiene…", "Contains…")}
          value={value} onChange={(e) => setValue(e.target.value)} />}
        {(query || column !== null || order) && <Button kind="quiet" onClick={clear}>{t("Limpiar", "Clear")}</Button>}
      </div>
      <div className="lens-table-status">
        <small role="status">{t(`${number.format(shown.length)} de ${number.format(body.length)} filas`, `${number.format(shown.length)} of ${number.format(body.length)} rows`)}</small>
        {head.length > headers.length && <small>{t(`Vista de las primeras ${headers.length} columnas`, `Showing the first ${headers.length} columns`)}</small>}
      </div>
      <Rows count={shown.length} at={null} rowHeight={32} reset={shown} table={{
        label: t("Resultados CSV", "CSV results"), columns: headers.length,
        header: (
          <div className="lens-table-row lens-table-head" role="row" aria-rowindex={1}>
            {headers.map((header, index) => {
              const direction = order?.column === index ? (order.descending ? "descending" : "ascending") : undefined;
              const Icon = direction === "ascending" ? ArrowUp : direction === "descending" ? ArrowDown : ArrowUpDown;
              return <div key={index} role="columnheader" aria-sort={direction}>
                <button type="button" title={header} onClick={() => sort(index)}>
                  <span>{header}</span><Icon size={13} aria-hidden="true" />
                </button>
              </div>;
            })}
          </div>
        ),
      }} render={(index) => (
        <div className="lens-table-row" role="row" aria-rowindex={index + 2}>
          {headers.map((_, columnIndex) => <span role="cell" key={columnIndex} title={shown[index].cells[columnIndex]}>{shown[index].cells[columnIndex]}</span>)}
        </div>
      )} />
      {!shown.length && <p className="lens-empty">{body.length ? t("Ninguna fila coincide con el filtro.", "No rows match the filter.") : t("La tabla solo tiene encabezados.", "The table has headers only.")}</p>}
    </section>
  );
}

function TestLens({ report, go }: { report: TestReport; go: (line: number) => void }) {
  const { counts, failures, broken } = report;
  const number = new Intl.NumberFormat(lang());
  const first = failures[0];
  return (
    <section className="lens-results" aria-label={t("Resultados de pruebas", "Test results")}>
      <header className="lens-results-head">
        <div><h3>{t("Resultados de pruebas", "Test results")}</h3><small>{report.runner}</small></div>
        {first && <Button kind="main" onClick={() => go(first.line)}><Terminal size={15} />{t("Ir al primer fallo", "Go to first failure")}</Button>}
      </header>
      <dl className="lens-metrics">
        {[
          [t("Total", "Total"), counts.total, ""],
          [t("Aprobadas", "Passed"), counts.passed, "pass"],
          [t("Fallidas", "Failed"), counts.failed, "fail"],
          [t("Omitidas", "Skipped"), counts.skipped, ""],
          ...(broken ? [[t("Archivos sin cargar", "Files not loaded"), broken, "fail"]] : []),
        ].map(([label, count, status]) => <div key={label} data-status={Number(count) ? status : ""}><dt>{label}</dt><dd>{number.format(Number(count))}</dd></div>)}
      </dl>
      {failures.length > 0 ? (
        <div className="lens-failures">
          <h4>{t("Detalle de fallos", "Failure details")}</h4>
          <ul>{failures.slice(0, FAILURES_SHOWN).map((failure) => (
            <li key={failure.line}>
              <button type="button" title={failure.name} onClick={() => go(failure.line)}>
                <CircleAlert size={15} aria-hidden="true" /><code>{failure.name}</code>
                <span>{t("Ver salida", "Show output")}</span>
              </button>
            </li>
          ))}</ul>
          {failures.length > FAILURES_SHOWN && <small>{t(`Se muestran los primeros ${FAILURES_SHOWN} de ${number.format(failures.length)}. El texto los tiene todos.`, `Showing the first ${FAILURES_SHOWN} of ${number.format(failures.length)}. The text has them all.`)}</small>}
        </div>
      ) : counts.failed > 0 ? <p className="lens-empty">{t("El resumen indica fallos, pero esta salida no incluye sus detalles.", "The summary reports failures, but their details are missing from this output.")}</p> : null}
    </section>
  );
}

/** The captured text, at the line that was asked for. */
function Captured({ output, at }: { output: string; at: number | null }) {
  const mark = useRef<HTMLElement>(null);
  useEffect(() => void mark.current?.scrollIntoView({ block: "center" }), [at]);
  if (at === null) return <pre className="flow-original" tabIndex={0}>{output || t("Este bloque no tiene salida.", "This block has no output.")}</pre>;
  const lines = output.split("\n");
  const before = lines.slice(0, at).join("\n"), after = lines.slice(at + 1).join("\n");
  return <pre className="flow-original" tabIndex={0}>{before && before + "\n"}<mark ref={mark}>{lines[at] || " "}</mark>{after && "\n" + after}</pre>;
}

export function Lens({ pane, block, command, output, truncated }: {
  pane: string; block: string; command: string; output: string; truncated: boolean;
}) {
  const json = useMemo((): { value: Json } | null => {
    if (truncated) return null;
    try { return { value: JSON.parse(output.trimStart()) }; } catch { return null; }
  }, [output, truncated]);
  const report = useMemo(() => json ? null : testReport(output), [output, json]);
  const rows = useMemo(() => {
    if (truncated || json || report || !output.trim()) return null;
    const csv = readCsv(output.replace(/^\uFEFF/, ""));
    const width = csv[0]?.length ?? 0;
    return width > 1 && csv.every((row) => row.length === width) ? csv : null;
  }, [output, truncated, json, report]);
  const format = report ? t("Pruebas", "Tests") : json ? "JSON" : rows ? "CSV" : null;
  const [view, setView] = useState<"visual" | "text">(format ? "visual" : "text");
  const [missing, setMissing] = useState<number | null>(null);
  const original = (at?: number) => {
    const term = terms.get(pane);
    const found = term?.snapshot().blocks.find((one) => one.id === block);
    let line: number | undefined;
    if (at !== undefined) {
      if (term && found && !found.output.isDisposed && !term.snapshot().alternate) {
        line = locate(output.split("\n"), term.rowsOf(found), at) ?? undefined;
      }
      if (line === undefined) {
        setMissing(at);
        return setView("text");
      }
    }
    close();
    const { filtering, folded } = useWorkspace.getState();
    if (filtering?.pane === pane) useWorkspace.setState({ filtering: null });
    if (folded === pane) useWorkspace.setState({ folded: null });
    focusPane(pane);
    if (line !== undefined) term?.goToLine(line);
    else if (found) term?.goTo(found.id);
  };
  const apparent = view === "visual" && !!format;
  return (
    <Modal title="Flow Lens" className="view flow-lens" onClose={close} footer={
      <Button kind="main" onClick={() => original()}><ArrowLeft size={15} />{t("Volver a la terminal", "Back to terminal")}</Button>
    }>
      <div className="lens-bar">
        <code title={command}>{command}</code>
        {format && <Segmented label={t("Formato de la salida", "Output format")} value={view} onChange={setView} options={[
          { value: "visual", text: format }, { value: "text", text: t("Texto", "Text") },
        ]} />}
      </div>
      {truncated && <p className="dim">{t("Vista parcial de la salida disponible.", "Partial view of the available output.")}</p>}
      {missing !== null && <p role="alert" className="flow-problem">{t("Esa línea ya no está disponible en la terminal. Está marcada en el texto capturado.", "That line is no longer available in the terminal. It is marked in the captured text.")}</p>}
      <div className="lens-body">
        {apparent && report ? <TestLens report={report} go={original} />
          : apparent && json ? <div className="flow-tree" tabIndex={0}><JsonTree value={json.value} /></div>
            : apparent && rows ? <CsvLens rows={rows} />
              : <Captured output={output} at={missing} />}
      </div>
    </Modal>
  );
}
