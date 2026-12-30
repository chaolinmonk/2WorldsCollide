import type { Metadata } from 'next';
import type { ReactNode } from 'react';

export const metadata: Metadata = {
  title: 'Rect Shooter — multijugador',
  description: 'Rect Shooter con servidor autoritativo (NestJS) y render en Next.js'
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="es">
      <head>
        <link rel="stylesheet" href="/style.css" />
        <link rel="stylesheet" href="/ui.css" />
      </head>
      <body>{children}</body>
    </html>
  );
}
