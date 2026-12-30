import type { ButtonHTMLAttributes } from "react";

const BASE =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-md px-4 py-2 text-base font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45";
const VARIANTS = {
  primary: "bg-ink text-white hover:bg-[#24385a]",
  quiet: "border border-ink/35 bg-white text-ink hover:border-ink",
  danger: "border border-danger/50 bg-white text-danger hover:border-danger",
} as const;

export type ButtonVariant = keyof typeof VARIANTS;

/** Untuk tautan yang tampil sebagai tombol. */
export const buttonClass = (variant: ButtonVariant = "primary", extra = "") => `${BASE} ${VARIANTS[variant]} ${extra}`;

export function Button({
  variant = "primary",
  className = "",
  type = "button",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant }) {
  return <button type={type} className={buttonClass(variant, className)} {...props} />;
}
