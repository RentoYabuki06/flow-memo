"use client";
import { formatDay } from "@/lib/dates";
import { dayHref } from "@/lib/route";
import { heatLevel, heatWeeks, type HeatMetric } from "@/lib/stats";
import { useIndex, useToday } from "./context";
import { Link } from "./ui";

const HEAT = ["var(--heat-0)", "var(--heat-1)", "var(--heat-2)", "var(--heat-3)", "var(--heat-4)"];
export const heatColor = (level: number) => HEAT[level]!;

export function Heatmap({ weeks, metric, selected, months = false, onNavigate }: { weeks: number; metric: HeatMetric; selected?: string; months?: boolean; onNavigate?: () => void }) {
  const { index } = useIndex();
  const today = useToday();
  const cols = heatWeeks(today, weeks);
  return (
    <div className="grid grid-flow-col gap-[3px]" style={{ gridTemplateColumns: `repeat(${weeks}, minmax(0, 1fr))` }}>
      {cols.map((week, w) => {
        const first = week.find((d) => d?.endsWith("-01"));
        return (
          <div key={w} className="flex min-w-0 flex-col gap-[3px]">
            {months && <span className="h-4 overflow-visible text-[0.625rem] leading-4 whitespace-nowrap text-sub">{first && w < weeks - 1 ? `${Number(first.slice(5, 7))}月` : ""}</span>}
            {week.map((day, i) => {
              if (!day) return <span key={i} className="aspect-square" />;
              const s = index.days.get(day);
              const ring = day === selected ? "outline-2 outline-offset-0 outline-ink" : day === today ? "outline-[1.5px] outline-offset-0 outline-green-ink" : "";
              const label = `${formatDay(day)} ${s ? `${s.count}件 ${s.chars.toLocaleString()}文字` : "記録なし"}`;
              return (
                <Link key={i} to={dayHref(day)} onNavigate={onNavigate} title={label} aria-label={label} aria-current={day === today ? "date" : undefined} data-day={day} data-level={heatLevel(s, metric)}
                  className={`aspect-square rounded-[3px] ${ring}`} style={{ background: heatColor(heatLevel(s, metric)) }} />
              );
            })}
          </div>
        );
      })}
    </div>
  );
}
