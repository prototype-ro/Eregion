'use client';

import { useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';

type Theme = 'dark' | 'light';
type Mode = 'current' | 'proposed';

type Token = {
  name: string;
  dark: string;
  light: string;
};

const TOKENS: Token[] = [
  { name: '--bg', dark: 'oklch(0.16 0.008 80)', light: 'oklch(0.97 0.005 95)' },
  { name: '--surface', dark: 'oklch(0.21 0.009 80)', light: 'oklch(0.94 0.008 95)' },
  { name: '--surface-2', dark: 'oklch(0.27 0.012 80)', light: 'oklch(0.90 0.010 95)' },
  { name: '--text', dark: 'oklch(0.96 0.012 90)', light: 'oklch(0.22 0.01 85)' },
  { name: '--muted', dark: 'oklch(0.72 0.025 85)', light: 'oklch(0.44 0.02 85)' },
  { name: '--line', dark: 'oklch(0.78 0.012 90 / 0.18)', light: 'oklch(0.22 0.01 85 / 0.18)' },
  { name: '--accent', dark: 'oklch(0.46 0.12 235)', light: 'oklch(0.46 0.12 235)' },
  { name: '--accent-text', dark: 'oklch(0.80 0.10 235)', light: 'oklch(0.47 0.09 235)' },
  { name: '--on-accent', dark: 'oklch(0.98 0.005 235)', light: 'oklch(0.97 0.005 95)' },
  { name: '--add-bg', dark: 'oklch(0.80 0.12 155 / 0.14)', light: 'oklch(0.50 0.11 155 / 0.12)' },
  { name: '--add-line', dark: 'oklch(0.80 0.12 155 / 0.45)', light: 'oklch(0.50 0.11 155 / 0.40)' },
  { name: '--add-text', dark: 'oklch(0.80 0.12 155)', light: 'oklch(0.50 0.11 155)' },
  { name: '--danger', dark: 'oklch(0.66 0.17 30)', light: 'oklch(0.48 0.16 30)' },
  { name: '--danger-line', dark: 'oklch(0.66 0.17 30 / 0.45)', light: 'oklch(0.48 0.16 30 / 0.40)' },
  { name: '--key-hi', dark: 'oklch(0.96 0.012 90 / 0.08)', light: 'oklch(0.97 0.005 95 / 0.80)' },
  { name: '--key-shadow', dark: 'oklch(0.16 0.008 80 / 0.55)', light: 'oklch(0.22 0.01 85 / 0.16)' },
  { name: '--glass-hi', dark: 'oklch(0.96 0.012 90 / 0.35)', light: 'oklch(0.97 0.005 95 / 0.90)' },
  { name: '--glass-shadow', dark: 'oklch(0.16 0.008 80 / 0.25)', light: 'oklch(0.22 0.01 85 / 0.10)' },
  { name: '--mana-white', dark: 'oklch(0.96 0.02 100)', light: 'oklch(0.96 0.02 100)' },
  { name: '--mana-blue', dark: 'oklch(0.66 0.14 250)', light: 'oklch(0.66 0.14 250)' },
  { name: '--mana-black', dark: 'oklch(0.60 0.02 80)', light: 'oklch(0.60 0.02 80)' },
  { name: '--mana-red', dark: 'oklch(0.60 0.19 25)', light: 'oklch(0.60 0.19 25)' },
  { name: '--mana-green', dark: 'oklch(0.64 0.13 150)', light: 'oklch(0.64 0.13 150)' },
  { name: '--mana-colourless', dark: 'oklch(0.78 0.02 80)', light: 'oklch(0.78 0.02 80)' },
  { name: '--mana-multi', dark: 'oklch(0.75 0.11 95)', light: 'oklch(0.75 0.11 95)' },
  { name: '--rarity-common', dark: 'oklch(0.75 0.02 80)', light: 'oklch(0.75 0.02 80)' },
  { name: '--rarity-uncommon', dark: 'oklch(0.72 0.10 240)', light: 'oklch(0.72 0.10 240)' },
  { name: '--rarity-rare', dark: 'oklch(0.72 0.12 95)', light: 'oklch(0.72 0.12 95)' },
  { name: '--rarity-mythic', dark: 'oklch(0.68 0.15 25)', light: 'oklch(0.68 0.15 25)' },
];

function varsForTheme(theme: Theme): Record<string, string> {
  return Object.fromEntries(TOKENS.map((token) => [token.name, theme === 'dark' ? token.dark : token.light]));
}

const DARK_VARS = varsForTheme('dark');
const LIGHT_VARS = varsForTheme('light');

type CommanderDeck = {
  name: string;
  owner: string;
  version: number;
  cardCount: number;
  priceUsd: string;
  colors: string;
};

const COMMANDERS: CommanderDeck[] = [
  { name: 'Kaalia of the Vast', owner: 'mara', version: 3, cardCount: 101, priceUsd: '$842.50', colors: 'WBR' },
  { name: "Atraxa, Praetors' Voice", owner: 'len', version: 7, cardCount: 100, priceUsd: '$1,160.10', colors: 'WUBG' },
  { name: 'The Ur-Dragon', owner: 'sam', version: 5, cardCount: 100, priceUsd: '$1,395.80', colors: 'WUBRG' },
  { name: 'Meren of Clan Nel Toth', owner: 'ida', version: 2, cardCount: 99, priceUsd: '$548.00', colors: 'BG' },
];

const MANA_SYMBOLS = [
  { symbol: 'W', label: 'White' },
  { symbol: 'U', label: 'Blue' },
  { symbol: 'B', label: 'Black' },
  { symbol: 'R', label: 'Red' },
  { symbol: 'G', label: 'Green' },
  { symbol: 'C', label: 'Colourless' },
  { symbol: 'M', label: 'Multicolour' },
];

function artUrl(name: string): string {
  return `https://api.scryfall.com/cards/named?format=image&version=art_crop&exact=${encodeURIComponent(name)}`;
}

function manaTokenForSymbol(symbol: string): string {
  const map: Record<string, string> = {
    W: '--mana-white',
    U: '--mana-blue',
    B: '--mana-black',
    R: '--mana-red',
    G: '--mana-green',
    C: '--mana-colourless',
    M: '--mana-multi',
  };
  return map[symbol] ?? '--mana-colourless';
}

function ManaPip({ symbol, mode, selected = false, size = 20 }: { symbol: string; mode: Mode; selected?: boolean; size?: number }) {
  const isProposed = mode === 'proposed';
  const token = manaTokenForSymbol(symbol);
  const fill = isProposed ? `var(${token})` : selected ? 'var(--accent-text)' : 'var(--muted)';
  const opacity = selected ? 1 : isProposed ? 0.55 : 0.5;
  const stroke = selected ? (isProposed ? 'var(--text)' : 'var(--accent-text)') : 'var(--line)';
  const letterFill = isProposed ? '#17130f' : 'var(--bg)';

  return (
    <svg width={size} height={size} viewBox='0 0 24 24' role='img' aria-label={`${symbol} mana pip${selected ? ', selected' : ''}`}>
      <circle cx='12' cy='12' r='10' fill={fill} opacity={opacity} stroke={stroke} strokeWidth='1.4' />
      <text x='12' y='16.2' textAnchor='middle' fontSize='11' fontWeight='700' fill={letterFill}>
        {symbol}
      </text>
    </svg>
  );
}

function ManaPips({ colors, mode, size = 16 }: { colors: string; mode: Mode; size?: number }) {
  return (
    <span className='inline-flex items-center gap-0.5'>
      {colors.split('').map((symbol) => (
        <ManaPip key={symbol} symbol={symbol} mode={mode} size={size} />
      ))}
    </span>
  );
}

function Section({ index, title, children }: { index: string; title: string; children: ReactNode }) {
  return (
    <section className='mt-8' aria-label={title}>
      <div className='mb-3 flex items-center gap-2'>
        <span className='font-mono text-xs text-muted'>{index}</span>
        <h3 className='text-sm font-bold uppercase tracking-[0.12em] text-muted'>{title}</h3>
      </div>
      {children}
    </section>
  );
}

function DeckCards({ mode }: { mode: Mode }) {
  return (
    <div className='grid grid-cols-2 gap-4 xl:grid-cols-4'>
      {COMMANDERS.map((deck) => (
        <article key={deck.name} className='overflow-hidden rounded-[28px] border border-line bg-surface'>
          <div className='relative aspect-[4/5] overflow-hidden'>
            <img
              src={artUrl(deck.name)}
              alt={`${deck.name} card art`}
              loading='lazy'
              className='absolute inset-0 h-full w-full object-cover'
              style={mode === 'current' ? { filter: 'grayscale(1) contrast(1.1)' } : undefined}
            />
            <div className='absolute inset-x-0 bottom-0 p-4'>
              <div className='rounded-[12px] border border-line bg-black/55 p-3 text-white backdrop-blur-[8px]'>
                <h4 className='font-display text-2xl leading-none'>{deck.name}</h4>
                <div className='mt-2 flex items-center justify-between gap-2'>
                  <p className='font-mono text-xs text-white/75'>
                    by {deck.owner}
                    <br />
                    v{deck.version}
                  </p>
                  <ManaPips colors={deck.colors} mode={mode} size={14} />
                </div>
                <p className='mt-2 font-mono text-xs text-white/75'>
                  {deck.cardCount} cards · {deck.priceUsd}
                </p>
              </div>
            </div>
          </div>
        </article>
      ))}
    </div>
  );
}

function ManaFilter({ mode }: { mode: Mode }) {
  return (
    <div className='flex flex-col gap-4'>
      <div className='flex flex-wrap items-center gap-3' aria-label='Unselected mana filters'>
        {MANA_SYMBOLS.map((item) => (
          <ManaPip key={`unselected-${item.symbol}`} symbol={item.symbol} mode={mode} selected={false} size={28} />
        ))}
      </div>
      <div className='flex flex-wrap items-center gap-3 border-t border-line pt-4' aria-label='Selected mana filters'>
        {MANA_SYMBOLS.map((item) => (
          <ManaPip key={`selected-${item.symbol}`} symbol={item.symbol} mode={mode} selected size={28} />
        ))}
      </div>
    </div>
  );
}

function ActionBar({ mode }: { mode: Mode }) {
  if (mode === 'current') {
    const labels = ['Copy', 'Edit', 'Versions', 'Compare', 'Print', 'Goldfish', 'Tags', 'Link'];
    return (
      <div className='flex flex-wrap gap-2'>
        {labels.map((label) => (
          <span key={label} className='rounded-full border border-line bg-surface px-4 py-2 text-sm text-muted'>
            {label}
          </span>
        ))}
      </div>
    );
  }

  return (
    <div className='flex flex-wrap items-center gap-3'>
      <button
        type='button'
        className='rounded-full px-5 min-h-9 text-sm font-bold'
        style={{
          backgroundColor: 'var(--accent)',
          color: 'var(--on-accent)',
          border: '1px solid color-mix(in srgb, var(--accent) 70%, #fff 30%)',
        }}
      >
        Copy this deck
      </button>
      <button
        type='button'
        className='rounded-full border border-line bg-surface px-4 min-h-9 text-sm text-muted hover:text-ink'
      >
        More
      </button>
    </div>
  );
}

function MetadataRow({ mode }: { mode: Mode }) {
  if (mode === 'current') {
    const labels = ['by mara', 'v3', '101 cards', '$842.50', 'W B R', 'B3'];
    return (
      <div className='flex flex-wrap gap-2'>
        {labels.map((label) => (
          <span key={label} className='rounded-full border border-line bg-surface px-3 py-1 text-sm text-muted'>
            {label}
          </span>
        ))}
      </div>
    );
  }

  return (
    <div className='flex flex-wrap items-center gap-x-4 gap-y-2'>
      <span className='font-mono text-[13px] text-muted'>by mara</span>
      <span className='font-mono text-[13px] text-muted'>v3</span>
      <span className='font-mono text-[13px] text-muted'>101 cards</span>
      <span className='font-mono text-[13px] text-muted'>$842.50</span>
      <ManaPips colors='WBR' mode='proposed' size={16} />
      <span className='rounded-[6px] border border-line px-2 py-0.5 font-mono text-xs text-ink'>B3</span>
    </div>
  );
}

function EmptyState({ mode }: { mode: Mode }) {
  if (mode === 'current') {
    return (
      <div className='rounded-[28px] border border-line bg-surface p-8'>
        <p className='text-sm text-muted'>No decks yet. Press New deck, name it, then add cards and save your first version.</p>
      </div>
    );
  }

  return (
    <div className='relative overflow-hidden rounded-[28px] border border-line bg-surface p-8'>
      <img
        src={artUrl("Yuriko, the Tiger's Shadow")}
        alt=''
        aria-hidden='true'
        loading='lazy'
        className='absolute inset-0 h-full w-full object-cover opacity-20'
      />
      <div className='relative flex flex-col gap-5 sm:flex-row sm:items-start'>
        <div className='w-28 shrink-0 overflow-hidden rounded-[12px] border border-line shadow-[0_8px_28px_var(--glass-shadow)]'>
          <img
            src={artUrl("Yuriko, the Tiger's Shadow")}
            alt="Yuriko, the Tiger's Shadow card art"
            loading='lazy'
            className='aspect-[4/5] h-full w-full object-cover'
          />
        </div>
        <div>
          <h4 className='font-display text-3xl text-ink'>No decks yet</h4>
          <p className='mt-2 max-w-md text-sm text-muted'>
            New deck opens an empty slate. Name it, add a commander, then save your first version.
          </p>
          <button
            type='button'
            className='mt-4 rounded-full px-5 min-h-9 text-sm font-bold'
            style={{
              backgroundColor: 'var(--accent)',
              color: 'var(--on-accent)',
              border: '1px solid color-mix(in srgb, var(--accent) 70%, #fff 30%)',
            }}
          >
            New deck
          </button>
        </div>
      </div>
    </div>
  );
}

function LoadingState({ mode }: { mode: Mode }) {
  if (mode === 'current') {
    return (
      <div className='flex flex-col gap-3'>
        <div className='h-4 w-2/3 rounded-full bg-surface' />
        <div className='h-4 w-1/2 rounded-full bg-surface' />
        <div className='h-4 w-1/3 rounded-full bg-surface' />
      </div>
    );
  }

  const placeholders = [0, 1, 2, 3];
  return (
    <div className='grid grid-cols-2 gap-4 lg:grid-cols-4'>
      {placeholders.map((item) => (
        <div key={item} className='overflow-hidden rounded-[28px] border border-line bg-surface'>
          <div className='aspect-[4/5] bg-surface-2' />
          <div className='flex flex-col gap-2 p-3'>
            <div className='h-3 w-3/4 rounded-full bg-surface-2' />
            <div className='h-3 w-1/2 rounded-full bg-surface-2' />
          </div>
        </div>
      ))}
    </div>
  );
}

function SignInPanel({ mode }: { mode: Mode }) {
  if (mode === 'current') {
    return (
      <div className='max-w-[460px] rounded-[28px] border border-line bg-surface p-8'>
        <h4 className='text-2xl font-bold text-ink'>Sign in</h4>
        <form className='mt-6 flex flex-col gap-4' onSubmit={(event) => event.preventDefault()}>
          <input className='min-h-11 rounded-full border border-line bg-surface-2 px-4 text-sm text-ink placeholder:text-muted' placeholder='Email' />
          <input type='password' className='min-h-11 rounded-full border border-line bg-surface-2 px-4 text-sm text-ink placeholder:text-muted' placeholder='Password' />
          <button type='submit' className='rounded-full bg-accent px-6 min-h-11 text-sm font-bold text-on-accent'>
            Sign in
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className='relative overflow-hidden rounded-[28px] border border-line bg-surface p-8'>
      <img
        src={artUrl('Lathril, Blade of the Elves')}
        alt=''
        aria-hidden='true'
        loading='lazy'
        className='absolute inset-0 h-full w-full object-cover opacity-20'
      />
      <div className='relative max-w-[460px]'>
        <h4 className='text-2xl font-bold text-ink'>Sign in</h4>
        <form className='mt-6 flex flex-col gap-4' onSubmit={(event) => event.preventDefault()}>
          <input className='min-h-11 rounded-full border border-line bg-surface-2 px-4 text-sm text-ink placeholder:text-muted' placeholder='Email' />
          <input type='password' className='min-h-11 rounded-full border border-line bg-surface-2 px-4 text-sm text-ink placeholder:text-muted' placeholder='Password' />
          <button
            type='submit'
            className='rounded-full px-6 min-h-11 text-sm font-bold'
            style={{
              backgroundColor: 'var(--accent)',
              color: 'var(--on-accent)',
              border: '1px solid color-mix(in srgb, var(--accent) 70%, #fff 30%)',
            }}
          >
            Sign in
          </button>
        </form>
      </div>
    </div>
  );
}

function AllDemos({ mode }: { mode: Mode }) {
  return (
    <>
      <Section index='01' title='Public deck cards'>
        <DeckCards mode={mode} />
      </Section>
      <Section index='02' title='Mana filter pips'>
        <ManaFilter mode={mode} />
      </Section>
      <Section index='03' title='Public deck action bar'>
        <ActionBar mode={mode} />
      </Section>
      <Section index='04' title='Metadata row'>
        <MetadataRow mode={mode} />
      </Section>
      <Section index='05' title='Empty state'>
        <EmptyState mode={mode} />
      </Section>
      <Section index='06' title='Loading state'>
        <LoadingState mode={mode} />
      </Section>
      <Section index='07' title='Sign-in panel'>
        <SignInPanel mode={mode} />
      </Section>
    </>
  );
}

type Rgb = { r: number; g: number; b: number };

type ContrastPair = {
  label: string;
  fg: string;
  bg: string;
};

const DARK_CONTRAST_PAIRS: ContrastPair[] = [
  { label: 'Text on page', fg: '--text', bg: '--bg' },
  { label: 'Text on panel', fg: '--text', bg: '--surface' },
  { label: 'Text on cell', fg: '--text', bg: '--surface-2' },
  { label: 'Muted on page', fg: '--muted', bg: '--bg' },
  { label: 'Muted on panel', fg: '--muted', bg: '--surface' },
  { label: 'On accent', fg: '--on-accent', bg: '--accent' },
  { label: 'Accent text on page', fg: '--accent-text', bg: '--bg' },
  { label: 'Accent text on panel', fg: '--accent-text', bg: '--surface' },
  { label: 'Add text on page', fg: '--add-text', bg: '--bg' },
  { label: 'Danger on page', fg: '--danger', bg: '--bg' },
];

const LIGHT_CONTRAST_PAIRS: ContrastPair[] = [
  { label: 'Text on page', fg: '--text', bg: '--bg' },
  { label: 'Muted on page', fg: '--muted', bg: '--bg' },
  { label: 'Accent text on page', fg: '--accent-text', bg: '--bg' },
  { label: 'On accent', fg: '--on-accent', bg: '--accent' },
  { label: 'Add text on page', fg: '--add-text', bg: '--bg' },
  { label: 'Danger on page', fg: '--danger', bg: '--bg' },
];

function tokenValue(name: string, theme: Theme): string {
  const token = TOKENS.find((item) => item.name === name);
  if (!token) return '';
  return theme === 'dark' ? token.dark : token.light;
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function oklchToRgb(value: string): Rgb {
  const match = value.match(/oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)/i);
  if (!match) return { r: 0, g: 0, b: 0 };

  const l = Number(match[1]);
  const c = Number(match[2]);
  const h = (Number(match[3]) * Math.PI) / 180;
  const a = c * Math.cos(h);
  const b = c * Math.sin(h);

  const lDot = l + 0.3963377774 * a + 0.2158037573 * b;
  const mDot = l - 0.1055613458 * a - 0.0638541728 * b;
  const sDot = l - 0.0894841775 * a - 1.291485548 * b;

  const l3 = lDot * lDot * lDot;
  const m3 = mDot * mDot * mDot;
  const s3 = sDot * sDot * sDot;

  const rLinear = 4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3;
  const gLinear = -1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3;
  const bLinear = -0.0041960863 * l3 - 0.7034186147 * m3 + 1.707614701 * s3;

  const gamma = (value: number) => (value <= 0.0031308 ? 12.92 * value : 1.055 * Math.pow(value, 1 / 2.4) - 0.055);

  return {
    r: clamp01(gamma(rLinear)),
    g: clamp01(gamma(gLinear)),
    b: clamp01(gamma(bLinear)),
  };
}

function relativeLuminance(rgb: Rgb): number {
  const decode = (value: number) => (value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4));
  return 0.2126 * decode(rgb.r) + 0.7152 * decode(rgb.g) + 0.0722 * decode(rgb.b);
}

function contrastRatio(fg: string, bg: string): number {
  const fgLuminance = relativeLuminance(oklchToRgb(fg));
  const bgLuminance = relativeLuminance(oklchToRgb(bg));
  const lighter = Math.max(fgLuminance, bgLuminance);
  const darker = Math.min(fgLuminance, bgLuminance);
  return (lighter + 0.05) / (darker + 0.05);
}

function TokenSwatchTable({ theme }: { theme: Theme }) {
  return (
    <div className='rounded-[28px] border border-line bg-surface p-6'>
      <h4 className='text-sm font-bold uppercase tracking-[0.12em] text-muted'>
        {theme === 'dark' ? 'Dark tokens' : 'Light tokens'}
      </h4>
      <ul className='mt-4 divide-y divide-line'>
        {TOKENS.map((token) => {
          const value = theme === 'dark' ? token.dark : token.light;
          return (
            <li key={token.name} className='flex items-center gap-4 py-2'>
              <span
                className='inline-block size-9 shrink-0 rounded-full border border-line'
                style={{ background: value }}
                title={value}
              />
              <span className='w-36 shrink-0 font-mono text-xs text-ink'>{token.name}</span>
              <span className='break-all font-mono text-xs text-muted'>{value}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function ContrastTable({ title, pairs, theme }: { title: string; pairs: ContrastPair[]; theme: Theme }) {
  return (
    <section className='border-t border-line pt-6'>
      <h4 className='text-sm font-bold text-ink'>{title}</h4>
      <ul className='mt-4 divide-y divide-line'>
        {pairs.map((pair) => {
          const fg = tokenValue(pair.fg, theme);
          const bg = tokenValue(pair.bg, theme);
          const ratio = contrastRatio(fg, bg);
          const ok = ratio >= 4.5;
          return (
            <li key={pair.label} className='flex flex-wrap items-center justify-between gap-4 py-2'>
              <div className='flex items-center gap-3'>
                <span className='inline-block size-3 rounded-full' style={{ background: fg }} />
                <span className='text-sm text-muted'>on</span>
                <span className='inline-block size-3 rounded-full border border-line' style={{ background: bg }} />
                <span className='text-sm text-ink'>{pair.label}</span>
              </div>
              <div className='font-mono text-xs text-muted'>
                <span className={ok ? 'text-[var(--add-text)]' : 'text-[var(--danger)]'}>{ratio.toFixed(2)}:1</span>
                <span className='ml-2'>
                  {pair.fg} / {pair.bg}
                </span>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function TokenTable() {
  return (
    <section aria-label='Proposed token table'>
      <div className='flex flex-col gap-4 border-b border-line pb-4 lg:flex-row lg:items-end lg:justify-between'>
        <h2 className='text-2xl font-bold text-ink'>Proposed token table</h2>
        <p className='max-w-md text-sm text-muted'>
          OKLCH values are authoritative. Contrast ratios are computed in this page with an OKLCH to sRGB function.
        </p>
      </div>
      <div className='mt-6 grid grid-cols-1 gap-6 lg:grid-cols-2'>
        <TokenSwatchTable theme='dark' />
        <TokenSwatchTable theme='light' />
      </div>
      <div className='mt-8 grid grid-cols-1 gap-6 lg:grid-cols-2'>
        <ContrastTable title='Dark text pairings' pairs={DARK_CONTRAST_PAIRS} theme='dark' />
        <ContrastTable title='Light text pairings' pairs={LIGHT_CONTRAST_PAIRS} theme='light' />
      </div>
    </section>
  );
}

export default function DirectionPage() {
  const [proposedTheme, setProposedTheme] = useState<Theme>('dark');

  const proposedStyle: CSSProperties = {
    ...(proposedTheme === 'dark' ? DARK_VARS : LIGHT_VARS),
    color: 'var(--text)',
    colorScheme: proposedTheme,
  };

  return (
    <main className='min-h-screen bg-bg text-ink'>
      <div className='shell py-10'>
        <header className='max-w-3xl'>
          <p className='font-mono text-xs text-muted'>Development only · src/app/dev/direction/page.tsx</p>
          <h1 className='mt-2 font-display text-5xl text-ink'>Eregion design direction</h1>
          <p className='mt-2 text-sm text-muted'>
            A looking page. The Proposed column uses a scoped inline token block and a dark/light switch. The rest of the app is untouched.
          </p>
        </header>

        <div className='mt-8 grid grid-cols-1 gap-8 xl:grid-cols-2'>
          <div className='min-w-0'>
            <div className='flex items-center justify-between border-b border-line pb-4'>
              <h2 className='text-2xl font-bold text-ink'>Now</h2>
              <span className='rounded-full border border-line px-3 py-1 font-mono text-xs text-muted'>current globals.css</span>
            </div>
            <AllDemos mode='current' />
          </div>

          <div className='dir min-w-0' style={proposedStyle}>
            <div className='flex items-center justify-between border-b border-line pb-4'>
              <h2 className='text-2xl font-bold text-ink'>Proposed</h2>
              <button
                type='button'
                onClick={() => setProposedTheme((value) => (value === 'dark' ? 'light' : 'dark'))}
                className='rounded-full border border-line px-3 py-1 font-mono text-xs text-muted hover:text-ink'
              >
                {proposedTheme === 'dark' ? 'Dark' : 'Light'}
              </button>
            </div>
            <AllDemos mode='proposed' />
          </div>
        </div>

        <div className='dir mt-12' style={proposedStyle}>
          <TokenTable />
        </div>
      </div>
    </main>
  );
}
