import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Aster — HR hiring assistant",
  description: "Create and validate HR hiring requests through conversation.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full">{children}</body>
    </html>
  );
}
