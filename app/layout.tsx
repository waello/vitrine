import type { Metadata } from "next";
import "./globals.css";
import "./vitrine-upgrade.css";
import "./vitrine-editorial.css";
import "./vitrine-site.css";

export const metadata: Metadata = {
  title: { default: "Vitrine — Websites for local businesses", template: "%s | Vitrine" },
  description: "Create a hosted website and run your menu, reservations, and tables from one dashboard.",
  icons: { icon: "/vitrine.svg" },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
