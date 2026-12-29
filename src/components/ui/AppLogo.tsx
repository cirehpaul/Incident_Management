import Image from 'next/image';
import type { CSSProperties } from 'react';
import { appPath } from '@/lib/app-path';
import { APP_SYMBOL } from '@/lib/branding';

const loginSymbol = appPath('/images/core-symbol-large.png');

export function AppLogo({ variant = 'header' }: { variant?: 'header' | 'login' }) {
  const isLogin = variant === 'login';
  const size = isLogin ? 512 : 128;

  const image = (
    <Image
      className={isLogin ? 'incident-logo' : 'incident-logo incident-logo--header'}
      src={isLogin ? loginSymbol : APP_SYMBOL}
      alt=""
      width={size}
      height={size}
      priority={isLogin}
      unoptimized
    />
  );

  return isLogin ? (
    <span className="incident-logo--login" style={{ '--incident-logo-mask': `url("${loginSymbol}")` } as CSSProperties}>
      {image}
    </span>
  ) : image;
}
