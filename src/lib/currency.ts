import { useEffect, useState } from 'react';

export type CurrencyCode = 'BDT' | 'USD' | 'EUR' | 'GBP' | 'INR' | 'JPY';

export interface CurrencyOption {
  code: CurrencyCode;
  symbol: string;
  nameEn: string;
  nameBn: string;
}

export const CURRENCY_STORAGE_KEY = 'challan_currency';

export const CURRENCY_OPTIONS: CurrencyOption[] = [
  { code: 'BDT', symbol: '৳', nameEn: 'Bangladeshi Taka', nameBn: 'বাংলাদেশি টাকা' },
  { code: 'USD', symbol: '$', nameEn: 'US Dollar', nameBn: 'মার্কিন ডলার' },
  { code: 'EUR', symbol: '€', nameEn: 'Euro', nameBn: 'ইউরো' },
  { code: 'GBP', symbol: '£', nameEn: 'British Pound', nameBn: 'ব্রিটিশ পাউন্ড' },
  { code: 'INR', symbol: '₹', nameEn: 'Indian Rupee', nameBn: 'ভারতীয় রুপি' },
  { code: 'JPY', symbol: '¥', nameEn: 'Japanese Yen', nameBn: 'জাপানি ইয়েন' },
];

export function isValidCurrencyCode(val: any): val is CurrencyCode {
  return CURRENCY_OPTIONS.some((c) => c.code === val);
}

export function getSavedCurrencyCode(): CurrencyCode {
  try {
    if (typeof localStorage === 'undefined') return 'BDT';
    const stored = localStorage.getItem(CURRENCY_STORAGE_KEY);
    if (isValidCurrencyCode(stored)) return stored;
  } catch {
    // ignore storage errors
  }
  return 'BDT';
}

export function getCurrencyOption(code?: CurrencyCode): CurrencyOption {
  const target = code ?? getSavedCurrencyCode();
  return CURRENCY_OPTIONS.find((c) => c.code === target) || CURRENCY_OPTIONS[0];
}

export function getCurrencySymbol(code?: CurrencyCode): string {
  return getCurrencyOption(code).symbol;
}

export function setSavedCurrencyCode(code: CurrencyCode): void {
  const safeCode: CurrencyCode = isValidCurrencyCode(code) ? code : 'BDT';
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(CURRENCY_STORAGE_KEY, safeCode);
    }
  } catch {
    // ignore storage errors
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('currency-changed', { detail: { code: safeCode } }));
  }
}

export function useCurrency() {
  const [code, setCode] = useState<CurrencyCode>(() => getSavedCurrencyCode());

  useEffect(() => {
    const handleCustom = (e: Event) => {
      const next = (e as CustomEvent)?.detail?.code;
      if (isValidCurrencyCode(next)) {
        setCode(next);
      } else {
        setCode(getSavedCurrencyCode());
      }
    };
    const handleStorage = (e: StorageEvent) => {
      if (!e.key || e.key === CURRENCY_STORAGE_KEY) {
        setCode(getSavedCurrencyCode());
      }
    };
    window.addEventListener('currency-changed', handleCustom);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener('currency-changed', handleCustom);
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  const option = getCurrencyOption(code);
  return {
    code: option.code,
    symbol: option.symbol,
    option,
  };
}
