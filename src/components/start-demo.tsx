"use client";

import { useState } from "react";
import { postAuth } from "@/lib/auth-client";
import { LOGIN_PATH } from "@/lib/roles";
import { Button } from "./ui/button";

export function StartDemo() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function start() {
    setPending(true);
    const message = await postAuth("/demo/start", {});
    if (message === null) return window.location.assign(LOGIN_PATH);
    setError(message);
    setPending(false);
  }

  return (
    <div>
      <Button onClick={start} disabled={pending}>
        {pending ? "Menyiapkan klinik demo..." : "Coba demo"}
      </Button>
      {error && <p role="alert" className="mt-2 text-danger">{error}</p>}
    </div>
  );
}
