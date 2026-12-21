"use client";

import { createLibrary, defineComponent } from "@openuidev/react-lang";
import { AlertTriangle, Check, CheckCircle2, Info, Radio, Send } from "lucide-react";
import { createContext, useContext, useEffect, useState } from "react";
import { z } from "zod/v4";

export type AcousticUiContextValue = {
  onChirpBack: (label: string, actionId: string) => void;
  busy: boolean;
};

export const AcousticUiContext = createContext<AcousticUiContextValue>({
  onChirpBack: () => {},
  busy: false,
});

const Deck = defineComponent({
  name: "Deck",
  description: "Top-level acoustic terminal dashboard card.",
  props: z.object({
    title: z.string(),
    subtitle: z.string(),
    children: z.array(z.any()),
  }),
  component: function Deck({ props, renderNode }) {
    return (
      <div className="space-y-4 rounded-2xl border border-[#38f29c]/35 bg-[#0b1118] p-5 shadow-[0_0_30px_rgba(56,242,156,0.08)]">
        <div className="flex items-start justify-between gap-2 border-b border-[#1f2a38] pb-3">
          <div>
            <div className="font-mono-code flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#38f29c]">
              <Radio className="h-3.5 w-3.5 animate-pulse" />
              ACOUSTIC STREAM DECODED
            </div>
            <h3 className="mt-1 text-xl font-bold text-white">{props.title}</h3>
            <p className="text-xs text-slate-400">{props.subtitle}</p>
          </div>
        </div>
        <div className="space-y-3">{renderNode(props.children)}</div>
      </div>
    );
  },
});

const Row = defineComponent({
  name: "Row",
  description: "Horizontal row of metrics or action buttons.",
  props: z.object({ items: z.array(z.any()) }),
  component: function Row({ props, renderNode }) {
    return <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{renderNode(props.items)}</div>;
  },
});

const Metric = defineComponent({
  name: "Metric",
  description: "Compact telemetry KPI tile.",
  props: z.object({ label: z.string(), value: z.string(), delta: z.string().optional() }),
  component: function Metric({ props }) {
    return (
      <div className="rounded-xl border border-[#1f2a38] bg-[#111924] p-3.5">
        <div className="font-mono-code text-[11px] uppercase tracking-wider text-slate-400">
          {props.label}
        </div>
        <div className="font-mono-code mt-1 text-xl font-bold text-[#38f29c]">{props.value}</div>
        {props.delta && <div className="mt-0.5 text-xs text-[#ffb020]">{props.delta}</div>}
      </div>
    );
  },
});

const Banner = defineComponent({
  name: "Banner",
  description: "Status alert banner.",
  props: z.object({
    level: z.enum(["critical", "ok", "info"]),
    message: z.string(),
  }),
  component: function Banner({ props }) {
    const isCrit = props.level === "critical";
    const isInfo = props.level === "info";
    return (
      <div
        role={isCrit ? "alert" : "status"}
        className={`flex items-center gap-2.5 rounded-xl border p-3 text-xs font-medium ${
          isCrit
            ? "border-[#fb7185]/40 bg-[#fb7185]/10 text-[#fecdd3]"
            : isInfo
              ? "border-[#38bdf8]/40 bg-[#38bdf8]/10 text-[#bae6fd]"
              : "border-[#38f29c]/40 bg-[#38f29c]/10 text-[#bbf7d0]"
        }`}
      >
        {isCrit ? (
          <AlertTriangle className="h-4 w-4 shrink-0" />
        ) : isInfo ? (
          <Info className="h-4 w-4 shrink-0" />
        ) : (
          <CheckCircle2 className="h-4 w-4 shrink-0" />
        )}
        <span>{props.message}</span>
      </div>
    );
  },
});

const Bar = defineComponent({
  name: "Bar",
  description: "Compact bar chart built for ultra-low-baud OpenUI streaming.",
  props: z.object({
    title: z.string(),
    labels: z.array(z.string()),
    values: z.array(z.number()),
  }),
  component: function Bar({ props }) {
    const safeLabels = Array.isArray(props.labels) ? props.labels : [];
    const safeValues = Array.isArray(props.values) ? props.values : [];
    const finiteVals = safeValues.filter((v) => Number.isFinite(v));
    const max = Math.max(...(finiteVals.length ? finiteVals : [1]), 1);
    return (
      <div className="rounded-xl border border-[#1f2a38] bg-[#111924] p-4">
        <div className="font-mono-code mb-3 text-xs font-semibold text-slate-300">{props.title}</div>
        <div className="space-y-2">
          {safeLabels.map((lbl, idx) => {
            const rawVal = safeValues[idx] ?? 0;
            const val = Number.isFinite(rawVal) ? rawVal : 0;
            return (
              <div key={`${lbl}-${idx}`} className="grid grid-cols-[64px_1fr_56px] items-center gap-2 text-xs">
                <span className="font-mono-code truncate text-slate-400">{lbl}</span>
                <div className="h-3 overflow-hidden rounded-full bg-[#1f2a38]">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-[#38bdf8] to-[#38f29c] transition-all duration-300"
                    style={{ width: `${Math.max(4, Math.min(100, (val / max) * 100))}%` }}
                  />
                </div>
                <span className="font-mono-code text-right text-[#38bdf8]">{val}</span>
              </div>
            );
          })}
        </div>
      </div>
    );
  },
});

const Sparkline = defineComponent({
  name: "Sparkline",
  description: "Ultra-compact vector trend sparkline optimized for low-baud acoustic links.",
  props: z.object({
    title: z.string(),
    values: z.array(z.number()),
  }),
  component: function Sparkline({ props }) {
    const cleanVals = (Array.isArray(props.values) ? props.values : []).filter((v) => Number.isFinite(v));
    const vals = cleanVals.length ? cleanVals : [0];
    const min = Math.min(...vals);
    const max = Math.max(...vals, min + 1);
    const w = 260;
    const h = 44;
    const pts = vals
      .map((v, i) => {
        const x = vals.length === 1 ? w / 2 : (i / (vals.length - 1)) * w;
        const y = h - 4 - ((v - min) / (max - min)) * (h - 8);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(" ");
    const latest = vals[vals.length - 1] ?? 0;

    return (
      <div className="rounded-xl border border-[#1f2a38] bg-[#111924] p-4">
        <div className="flex items-center justify-between text-xs">
          <span className="font-mono-code font-semibold text-slate-300">{props.title}</span>
          <span className="font-mono-code font-bold text-[#38f29c]">latest: {latest}</span>
        </div>
        <svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label={`${props.title} trend sparkline, latest ${latest}`} className="mt-2 h-11 w-full overflow-visible">
          {vals.length > 1 && (
            <polyline fill="none" stroke="#38f29c" strokeWidth="2.5" strokeLinejoin="round" points={pts} />
          )}
          {vals.length > 0 && (() => {
            const last = vals[vals.length - 1]!;
            const lx = vals.length === 1 ? w / 2 : w;
            const ly = h - 4 - ((last - min) / (max - min)) * (h - 8);
            return <circle cx={lx} cy={ly} r="3.5" fill="#38f29c" />;
          })()}
        </svg>
      </div>
    );
  },
});

const ChirpBtn = defineComponent({
  name: "ChirpBtn",
  description: "Button on the receiver that chirps an acoustic action packet back to the sender over sound.",
  props: z.object({
    label: z.string(),
    actionId: z.string(),
    variant: z.enum(["primary", "secondary", "danger"]).optional(),
  }),
  component: function ChirpBtn({ props }) {
    const ctx = useContext(AcousticUiContext);
    const style =
      props.variant === "danger"
        ? "bg-[#fb7185] text-[#080b0f] hover:bg-[#f43f5e]"
        : props.variant === "secondary"
          ? "border border-[#1f2a38] bg-[#15202e] text-white hover:border-[#38bdf8]"
          : "bg-[#38f29c] text-[#080b0f] hover:bg-[#22d885]";

    return (
      <button
        type="button"
        disabled={ctx.busy}
        onClick={() => ctx.onChirpBack(props.label, props.actionId)}
        className={`font-mono-code inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-bold transition disabled:opacity-50 ${style}`}
      >
        <Send className="h-3.5 w-3.5" />
        {props.label}
      </button>
    );
  },
});

const Gauge = defineComponent({
  name: "Gauge",
  description: "Compact percentage gauge optimized for ultra-low-baud links.",
  props: z.object({
    label: z.string(),
    pct: z.number(),
  }),
  component: function Gauge({ props }) {
    const pct = Number.isFinite(props.pct) ? Math.max(0, Math.min(100, Math.round(props.pct))) : 0;
    const color = pct >= 80 ? "#38f29c" : pct >= 45 ? "#ffb020" : "#fb7185";
    return (
      <div className="rounded-xl border border-[#1f2a38] bg-[#111924] p-3.5">
        <div className="flex items-center justify-between text-xs">
          <span className="font-mono-code uppercase text-slate-400">{props.label}</span>
          <span className="font-mono-code font-bold" style={{ color }}>{pct}%</span>
        </div>
        <div
          role="progressbar"
          aria-label={props.label}
          aria-valuenow={pct}
          aria-valuemin={0}
          aria-valuemax={100}
          className="mt-2 h-2.5 overflow-hidden rounded-full bg-[#1f2a38]"
        >
          <div className="h-full rounded-full transition-all duration-300" style={{ width: `${pct}%`, background: color }} />
        </div>
      </div>
    );
  },
});

const Checklist = defineComponent({
  name: "Checklist",
  description: "Interactive toggleable checklist decoded from sound waves.",
  props: z.object({
    title: z.string(),
    items: z.array(z.string()),
  }),
  component: function Checklist({ props }) {
    const safeItems = Array.isArray(props.items) ? props.items : [];
    const [done, setDone] = useState<Record<number, boolean>>({});
    const itemsKey = JSON.stringify(safeItems);
    useEffect(() => {
      setDone({});
    }, [props.title, itemsKey]);
    const doneCount = safeItems.filter((_, idx) => Boolean(done[idx])).length;
    const allDone = safeItems.length > 0 && doneCount === safeItems.length;
    return (
      <div className="rounded-xl border border-[#1f2a38] bg-[#111924] p-4">
        <div className="font-mono-code mb-2 flex items-center justify-between gap-2 text-xs font-semibold text-slate-300">
          <span>{props.title}</span>
          <span
            className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
              allDone ? "bg-[#38f29c]/20 text-[#38f29c]" : "bg-[#1f2a38] text-slate-400"
            }`}
          >
            {doneCount}/{safeItems.length} DONE
          </span>
        </div>
        <div className="space-y-1.5">
          {safeItems.map((item, idx) => {
            const checked = Boolean(done[idx]);
            return (
              <button
                key={`${item}-${idx}`}
                type="button"
                aria-pressed={checked}
                onClick={() => setDone((prev) => ({ ...prev, [idx]: !prev[idx] }))}
                className={`flex w-full items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left text-xs transition ${
                  checked
                    ? "border-[#38f29c]/50 bg-[#38f29c]/10 text-[#38f29c] line-through"
                    : "border-[#1f2a38] bg-[#0b1118] text-slate-200 hover:border-slate-500"
                }`}
              >
                <span className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${checked ? "border-[#38f29c] bg-[#38f29c] text-[#080b0f]" : "border-slate-500"}`}>
                  {checked && <Check className="h-3 w-3" />}
                </span>
                <span>{item}</span>
              </button>
            );
          })}
        </div>
      </div>
    );
  },
});

export const acousticLibrary = createLibrary({
  root: "Deck",
  components: [Deck, Row, Metric, Banner, Bar, Sparkline, Gauge, Checklist, ChirpBtn],
});
