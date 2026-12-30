"use client";

import { correctStrike } from "@/server/actions/admin";
import { Input, OpenForm } from "./form";

export function CorrectStrike({ recordId, name }: { recordId: string; name: string }) {
  return (
    <OpenForm
      open="Koreksi" label={`Koreksi ${name}`} submit="Batalkan catatan ini" success="Catatan dikoreksi." save={correctStrike} fixed={{ recordId }}
      title="Nomornya tetap tercatat tidak hadir, tetapi tidak lagi dihitung. Bila catatan ini yang memicu blokir, blokirnya ikut dicabut."
    >
      <Input label="Alasan" name="reason" required maxLength={200} autoFocus />
    </OpenForm>
  );
}
