import React, { useEffect, useState } from "react";
import { Icon } from "./icons";
import "./cell-execution-status.css";

type Runtime =
  | { state: "running"; startedAt: number }
  | { state: "failed" | "interrupted"; durationMs: number };

type CellData = {
  metadata?: { execution?: Record<string, unknown> };
  execution_count?: number | null;
  outputs?: { output_type?: string; ename?: string }[];
};

function elapsedText(ms: number) {
  const tenths = Math.floor(Math.max(0, ms) / 100);
  const minutes = Math.floor(tenths / 600);
  const seconds = Math.floor(tenths / 10) % 60;
  return (minutes ? minutes + "m " : "") + seconds + "." + (tenths % 10) + "s";
}

function RunningTime({ startedAt }: { startedAt: number }) {
  const readClock = () => performance.now() - startedAt;
  const [elapsed, setElapsed] = useState(readClock);
  useEffect(() => {
    const timer = window.setInterval(() => setElapsed(performance.now() - startedAt), 100);
    return () => window.clearInterval(timer);
  }, [startedAt]);
  return <span className="cell-execution-duration" role="timer" title="Elapsed since sending the cell to the kernel">{elapsedText(elapsed)}</span>;
}

function recordedDuration(times: Record<string, unknown> = {}) {
  const timestamp = (key: string) => {
    const value = times[key];
    return typeof value === "string" ? Date.parse(value) : NaN;
  };
  const starts = [timestamp("iopub.status.busy"), timestamp("iopub.execute_input")];
  const ends = [timestamp("iopub.status.idle"), timestamp("shell.execute_reply")];
  for (const start of starts) {
    for (const end of ends) {
      if (end >= start) return end - start;
    }
  }
}

const labels = {
  running: "Cell execution in progress",
  success: "Cell execution succeeded",
  failed: "Cell execution failed",
  interrupted: "Cell execution interrupted",
};

export function CellExecutionStatus({ cell, runtime }: { cell: CellData; runtime?: Runtime }) {
  let duration: number | undefined;
  let state: keyof typeof labels;
  if (runtime) {
    state = runtime.state;
    if (runtime.state !== "running") duration = runtime.durationMs;
  } else {
    duration = recordedDuration(cell.metadata?.execution ?? {});
    const outputs = Array.isArray(cell.outputs) ? cell.outputs : [];
    if (duration === undefined && cell.execution_count == null && !outputs.length) return null;
    const error = outputs.find(output => output?.output_type === "error");
    state = error?.ename === "KeyboardInterrupt" ? "interrupted" : error ? "failed" : "success";
  }

  return (
    <div className="cell-execution-status" data-state={state} title={labels[state]}>
      <span className="cell-execution-label" role="status">{labels[state]}</span>
      {state === "success" ? (
        <svg className="cell-execution-check" aria-hidden="true" viewBox="0 0 16 16">
          <path d="m2 8 4 4 8-8" fill="none" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      ) : (
        <Icon name={state === "running" ? "goToRunning" : state === "interrupted" ? "interrupt" : "goToFailed"} />
      )}
      {runtime?.state === "running"
        ? <RunningTime key={runtime.startedAt} startedAt={runtime.startedAt} />
        : duration !== undefined && Number.isFinite(duration) &&
          <span className="cell-execution-duration" title={runtime ? "Elapsed until the run stopped" : "Execution time reported by the kernel"}>{elapsedText(duration)}</span>}
    </div>
  );
}
