import { AuthProvider } from "@/contexts/AuthProvider";
import { ReactQueryProvider } from "@/contexts/QueryClientProvider";
import type { Metadata } from "next";
import { I18nProvider } from "@/i18n/I18nProvider";
import { resources } from "@/i18n/resources";
import { getRequestLocale } from "@/i18n/server";
import { Geist, Geist_Mono } from "next/font/google";
import { Toaster } from "sonner";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export async function generateMetadata(): Promise<Metadata> {
  const { common } = resources[await getRequestLocale()].translation;
  return { title: common.appName, description: common.appDescription };
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const locale = await getRequestLocale();
  return (
    <html lang={locale}>
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased`}
      >
        <I18nProvider locale={locale}>
          <ReactQueryProvider>
            <AuthProvider>
              {children}
              <Toaster />
            </AuthProvider>
          </ReactQueryProvider>
        </I18nProvider>
      </body>
    </html>
  );
}
