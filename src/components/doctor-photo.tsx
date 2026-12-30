import Image from "next/image";
import { paperFor } from "@/lib/paper";
import { isDoctorPhoto } from "@/lib/photos";

const SIZES = { small: { box: "size-12", px: 48 }, large: { box: "size-20", px: 80 } } as const;

/**
 * Hiasan di samping nama dokter, jadi tidak dibacakan pembaca layar. Tanpa foto, hurufnya
 * yang tampil. Tidak dipakai di layar TV, yang hanya boleh memuat data antrean.
 */
export function DoctorPhoto({ photo, letter, size = "small" }: { photo: string | null; letter: string; size?: keyof typeof SIZES }) {
  const { box, px } = SIZES[size];
  if (!isDoctorPhoto(photo)) {
    return <span aria-hidden className={`grid shrink-0 place-content-center text-2xl font-extrabold ${box} ${paperFor(letter)}`}>{letter}</span>;
  }
  // Berkasnya sudah kecil dan berformat WebP, jadi tidak perlu diolah lagi oleh server.
  return <Image src={photo} alt="" width={px} height={px} unoptimized className={`shrink-0 rounded-md bg-white object-cover ${box}`} />;
}
