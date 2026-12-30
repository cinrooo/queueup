/** Foto yang boleh dipakai dokter. Alamat lain ditolak server, jadi tidak bisa menunjuk ke situs luar. */
export const DOCTOR_PHOTOS = [
  { value: "/foto/dokter-wanita.webp", label: "Foto dokter wanita" },
  { value: "/foto/dokter-pria.webp", label: "Foto dokter pria" },
] as const;

export const isDoctorPhoto = (value: string | null): value is string => DOCTOR_PHOTOS.some((photo) => photo.value === value);
