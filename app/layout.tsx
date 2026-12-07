import "./globals.css";
import { headers } from "next/headers";
import type { Metadata } from "next";
export const metadata: Metadata = {
  title: "Enso · Therapist workspace",
  description: "Private therapist workspace",
  robots: { index: false, follow: false },
};
export default async function Layout({
  children,
}: {
  children: React.ReactNode;
}) {
  await headers();
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
