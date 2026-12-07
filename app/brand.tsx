import Image from "next/image";

export default function Brand() {
  return (
    <div className="brand-logo">
      <Image
        src="/enso-logo.png"
        width={360}
        height={360}
        alt="Enso Counselling & Art Therapy Centre"
        unoptimized
      />
    </div>
  );
}
