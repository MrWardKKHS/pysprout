import type { Metadata } from 'next';
import { Geist, Geist_Mono } from 'next/font/google';
import './globals.css';

const geistSans = Geist({
  variable: '--font-geist-sans',
  subsets: ['latin'],
});

const geistMono = Geist_Mono({
  variable: '--font-geist-mono',
  subsets: ['latin'],
});

export const metadata: Metadata = {
  title: 'PySprout Arena — Beginner competition practice',
  description: 'Learn competitive programming with friendly Python input, output, and hidden test problems.',
  openGraph: {
    title: 'PySprout Arena — Beginner competition practice',
    description: 'Read input. Write Python. Beat the hidden tests.',
    images: [{ url: 'https://pysprout-python-puzzles.pianowithalex.chatgpt.site/og.png', width: 1200, height: 630 }],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'PySprout Arena — Beginner competition practice',
    description: 'Read input. Write Python. Beat the hidden tests.',
    images: ['https://pysprout-python-puzzles.pianowithalex.chatgpt.site/og.png'],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased`}
      >
        {children}
      </body>
    </html>
  );
}
