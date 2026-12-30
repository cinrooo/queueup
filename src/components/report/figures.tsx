export type Figure = { label: string; value: string | number; detail?: string };

/** Deretan angka utama dalam satu bidang, bukan kartu terpisah. */
export function Figures({ items }: { items: Figure[] }) {
  return (
    <dl className="grid grid-cols-2 gap-px bg-line md:grid-cols-3 xl:grid-cols-6">
      {items.map((item) => (
        <div key={item.label} className="flex flex-col bg-white px-4 py-3.5">
          <dt className="text-sm text-soft">{item.label}</dt>
          <dd className="mt-0.5 text-2xl leading-tight font-extrabold">{item.value}</dd>
          {item.detail && <dd className="mt-0.5 text-sm text-soft">{item.detail}</dd>}
        </div>
      ))}
    </dl>
  );
}
