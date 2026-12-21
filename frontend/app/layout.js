import "./globals.css";

export const metadata = { title: "MindCoach", description: "AI wellbeing coaches (prototype)" };

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
