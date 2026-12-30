import type { RealtimeClient as Client } from "@supabase/realtime-js";

export type RealtimeAccess = { url: string; key: string; topic: string; token: string; /** Milidetik. */ expiresIn: number };
export type LiveStatus = "connecting" | "live" | "polling";

const REFRESH_BEFORE = 60_000;
const RETRY_MS = 15_000;

type Options = {
  /** Alamat yang mengeluarkan token. */
  source: string;
  /** Dipanggil saat ada perubahan, dan setiap kali tersambung (lagi) untuk menyusul yang terlewat. */
  onChange: () => void;
  onStatus: (status: LiveStatus) => void;
  /** Hanya sesi ini yang diperhatikan. Kosong berarti semua sesi di klinik. */
  sessionIds?: () => readonly string[] | null;
  fetch?: typeof fetch;
  retryMs?: number;
};

/**
 * Menjaga satu sambungan ke Supabase Realtime. Pustaka resminya menyambung ulang sendiri
 * saat jaringan putus; yang ditambahkan di sini adalah token baru sebelum yang lama habis
 * dan kabar kepada layar kapan ia harus memakai pengecekan berkala.
 */
export function openLiveConnection(options: Options): () => void {
  const request = options.fetch ?? fetch;
  const retryMs = options.retryMs ?? RETRY_MS;
  const versions = new Map<string, number>();
  let closed = false;
  let client: Client | null = null;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let current: { access: RealtimeAccess; receivedAt: number } | null = null;

  /** null berarti real-time tidak tersedia untuk layar ini. */
  async function loadAccess(): Promise<RealtimeAccess | null> {
    const response = await request(options.source, { cache: "no-store" });
    if (response.status === 204 || response.status === 401 || response.status === 404) return null;
    if (!response.ok) throw new Error(`Token real-time gagal diambil (${response.status})`);
    const access = (await response.json()) as RealtimeAccess;
    current = { access, receivedAt: performance.now() };
    return access;
  }

  // Dipanggil pustakanya di setiap detak (25 detik), jadi token selalu diganti tepat waktu.
  async function freshToken(): Promise<string | null> {
    if (current && current.access.expiresIn - (performance.now() - current.receivedAt) > REFRESH_BEFORE) return current.access.token;
    const access = await loadAccess().catch(() => current?.access ?? null);
    if (!access) stop("polling"); // Sudah keluar, demo berakhir, atau real-time dimatikan.
    return access?.token ?? null;
  }

  function receive(payload: unknown) {
    const { sessionId, version } = (payload ?? {}) as { sessionId?: unknown; version?: unknown };
    if (typeof sessionId !== "string" || typeof version !== "number") return;
    // Sinyal bisa tiba dua kali atau terbalik urutannya.
    if (version <= (versions.get(sessionId) ?? -1)) return;
    versions.set(sessionId, version);
    const wanted = options.sessionIds?.();
    if (!wanted || wanted.includes(sessionId)) options.onChange();
  }

  function stop(status: LiveStatus | null) {
    const old = client;
    client = null;
    if (status && !closed) options.onStatus(status);
    if (old) void old.removeAllChannels().finally(() => old.disconnect());
  }

  function retryLater() {
    stop("polling");
    clearTimeout(retry);
    if (!closed) retry = setTimeout(connect, retryMs);
  }

  async function connect() {
    try {
      const access = await loadAccess();
      if (closed) return;
      if (!access) return options.onStatus("polling");
      const { RealtimeClient } = await import("@supabase/realtime-js");
      if (closed) return;
      const mine = new RealtimeClient(access.url, { params: { apikey: access.key }, accessToken: freshToken });
      client = mine;
      await mine.setAuth();
      if (closed || client !== mine) return;
      mine
        .channel(access.topic, { config: { private: true } })
        .on("broadcast", { event: "berubah" }, ({ payload }) => receive(payload))
        .subscribe((state) => {
          if (closed || client !== mine) return;
          if (state === "SUBSCRIBED") {
            options.onStatus("live");
            options.onChange();
          } else if (state === "CLOSED") {
            // Ditutup server, misalnya karena token habis. Pustakanya tidak mencoba lagi sendiri.
            retryLater();
          } else {
            options.onStatus("polling");
          }
        });
    } catch {
      retryLater();
    }
  }

  options.onStatus("connecting");
  void connect();
  return () => {
    closed = true;
    clearTimeout(retry);
    stop(null);
  };
}
