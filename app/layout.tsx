import type { Metadata, Viewport } from "next";
import { Plus_Jakarta_Sans } from "next/font/google";
import { AccountNotice } from "@/components/AccountNotice";
import { RouteRecorder } from "@/components/RouteRecorder";
import { AccountProvider } from "@/lib/useAccount";
import { AuthProvider } from "@/lib/useAuth";
import { ThemeProvider } from "@/lib/useTheme";
import "./globals.css";

const sans = Plus_Jakarta_Sans({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-sans"
});

export const metadata: Metadata = {
  metadataBase: new URL("https://comic.adivo.web.id"),
  title: {
    default: "Adivo Comic",
    template: "%s · Adivo Comic"
  },
  description: "Discover and read manga, manhwa, and manhua in one place.",
  applicationName: "Adivo Comic"
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#fbfbfd" },
    { media: "(prefers-color-scheme: dark)", color: "#131316" }
  ],
  width: "device-width",
  initialScale: 1
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={sans.variable} data-theme="dark" suppressHydrationWarning>
      <body>
        <ThemeProvider>
          <AuthProvider>
            <AccountProvider>
              <RouteRecorder />
              <AccountNotice />
              {children}
            </AccountProvider>
          </AuthProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
