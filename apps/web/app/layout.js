import './globals.css';
import './voice.css';
import Session from '../components/Session';

export const metadata = {
  title: 'बैठक | Baithak — A place for everyone',
  description: 'A thoughtful seating plan for an unforgettable Indian wedding.',
  manifest: '/manifest.webmanifest',
  icons: { icon: '/icon.svg' },
};
export const viewport = { themeColor: '#681a24' };

export default function RootLayout({ children }) {
  return <html lang="en"><body><Session>{children}</Session></body></html>;
}
