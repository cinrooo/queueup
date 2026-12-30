"use client";

import { LogOut } from "lucide-react";
import { useState } from "react";
import { postAuth } from "@/lib/auth-client";
import { LOGIN_PATH } from "@/lib/roles";

export function LogoutButton() {
  const [state, setState] = useState<"idle" | "pending" | "failed">("idle");

  async function logout() {
    setState("pending");
    if (await postAuth("/sign-out", {})) return setState("failed");
    window.location.assign(LOGIN_PATH);
  }

  return (
    <button
      type="button"
      onClick={logout}
      disabled={state === "pending"}
      className="inline-flex min-h-11 items-center gap-2 px-2 font-semibold hover:underline"
    >
      <LogOut aria-hidden className="size-4" />
      {state === "failed" ? "Coba keluar lagi" : "Keluar"}
    </button>
  );
}
