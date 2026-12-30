import type { ReactNode } from "react";

const TONES = {
  info: "border-ink/30 bg-white",
  problem: "border-danger bg-[#fbeef0] text-danger",
  good: "border-good bg-[#ecf6f0] text-good",
} as const;

export function Notice({ tone = "info", children }: { tone?: keyof typeof TONES; children: ReactNode }) {
  return (
    <div role={tone === "problem" ? "alert" : "status"} className={`rounded-md border-l-4 px-4 py-3 ${TONES[tone]}`}>
      {children}
    </div>
  );
}
