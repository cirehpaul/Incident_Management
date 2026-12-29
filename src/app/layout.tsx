import type { Metadata, Viewport } from 'next';
import { APP_FULL_NAME, APP_NAME, APP_SYMBOL } from '@/lib/branding';
import './globals.css';
import './theme.css';
import './report-workflow.css';
import './admin-light.css';
import './monthly-report.css';
import './admin-night.css';
import './public-dashboard.css';
import './service-request-analytics.css';

const isUat = process.env.SMAC_UAT === 'true';

export const metadata: Metadata = {
  title: isUat ? `${APP_NAME} | UAT` : APP_NAME,
  description: APP_FULL_NAME,
  icons: { icon: { url: APP_SYMBOL, type: 'image/png', sizes: '128x128' } },
  robots: isUat ? { index: false, follow: false } : undefined,
};

export const viewport: Viewport = { colorScheme: 'light' };

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>
        {isUat && <div className="uat-notice">UAT · Use synthetic test data only</div>}
        {children}
      </body>
    </html>
  );
}
