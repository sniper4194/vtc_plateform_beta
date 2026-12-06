import "./globals.css";
import type { ReactNode } from "react";

export const metadata = { title: "HopCab · Tour de contrôle" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="fr" suppressHydrationWarning>
      <body suppressHydrationWarning>{/^https:\/\/api-test\.(hopcab|clicab)\.fr$/.test(process.env.NEXT_PUBLIC_API_URL ?? "") && <div role="status" style={{background:"#f7b30a",color:"#14172b",textAlign:"center",fontWeight:700,padding:8}}>HOPCAB TEST — PRÉPRODUCTION — DONNÉES FICTIVES</div>}{children}</body>
    </html>
  );
}
