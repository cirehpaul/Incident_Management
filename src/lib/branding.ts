import { appPath } from '@/lib/app-path';
import appPackage from '../../package.json';

export const APP_NAME = appPackage.name.toUpperCase();
export const APP_FULL_NAME = appPackage.description;
export const APP_SYMBOL = appPath('/images/core-symbol.png');
