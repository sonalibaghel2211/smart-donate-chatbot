/**
 * ExploreMoreApps — Reusable cross-promotion component for Galaxy Weblinks Inc. Shopify apps.
 *
 * Drop this component into any GWL Shopify app dashboard to showcase the
 * app portfolio. Pass `currentAppHandle` to automatically highlight the current
 * app and pin it to the first slot (optional).
 *
 * The current app always shows first, every other app is shuffled, and the grid
 * is capped at MAX_VISIBLE_APPS cards — so the catalogue can keep growing
 * without the section growing with it.
 *
 * Pass `seed` from the route loader to have the order settled server-side. The
 * cards then render in their final order on the first paint. Without a seed the
 * shuffle can only run after mount, which visibly reorders the grid once.
 *
 * Usage:
 *   import { ExploreMoreApps } from '~/components/ExploreMoreApps';
 *   <ExploreMoreApps currentAppHandle="smart-donate-recurring-receipt" seed={seed} />
 */
import { useEffect, useState } from 'react';

// ─── App catalogue (shared across all GWL apps) ────────────────────────────
export interface GWLApp {
  /** Display name shown on the card */
  name: string;
  /** Short one-liner description */
  description: string;
  /** Shopify App Store listing URL */
  url: string;
  /** Shopify CDN icon URL (from the App Store listing) */
  icon: string;
  /** Unique Shopify app handle — used to identify "this" app */
  handle: string;
}

/**
 * Master list of all Galaxy Weblinks Inc. Shopify apps.
 * To add a new app, just push a new entry here — every app using this
 * component will automatically pick it up. Order does not matter: the list is
 * shuffled at render time and trimmed to MAX_VISIBLE_APPS cards.
 */
export const GWL_APPS: GWLApp[] = [
  {
    handle: 'smart-donate-recurring-receipt',
    name: 'Smart Donate',
    description: 'Flexible donations with recurring billing and auto receipts.',
    url: 'https://apps.shopify.com/smart-donate-recurring-receipt',
    icon: 'https://cdn.shopify.com/app-store/listing_images/25070ec1cde22440683c3b564eb84732/icon/CNCBpp2mrpUDEAE=.png',
  },
  {
    handle: 'apply-coupons',
    name: 'FirstTime Discount',
    description: 'Discounts for new customers.',
    url: 'https://apps.shopify.com/apply-coupons',
    icon: 'https://cdn.shopify.com/app-store/listing_images/9e53013d7a623388ca80662e3e29314b/icon/CIPL-cf0lu8CEAE=.png',
  },
  {
    handle: 'drop-a-hint-2',
    name: 'Drop A Hint',
    description: 'Refer products and get attractive discounts.',
    url: 'https://apps.shopify.com/drop-a-hint-2',
    icon: 'https://cdn.shopify.com/app-store/listing_images/b78ecffc09824a2799f4baa902430ee9/icon/CPK3wdn0lu8CEAE=.png',
  },
  {
    handle: 'gwl-reviews',
    name: 'ReviewInsights',
    description: 'Collect, manage, and display customer reviews.',
    url: 'https://apps.shopify.com/gwl-reviews',
    icon: 'https://cdn.shopify.com/app-store/listing_images/ceb2522a561d326d0559b44320fb77b7/icon/CL2RlsqH_JQDEAE=.png',
  },
  {
    handle: 'quizinsights',
    name: 'QuizInsights',
    description: 'Help shoppers find products with guided quizzes.',
    url: 'https://apps.shopify.com/quizinsights',
    icon: 'https://cdn.shopify.com/app-store/listing_images/739c684d06d4d20426038a5096c78a47/icon/CLzFirWWrJUDEAE=.png',
  },
  {
    handle: 'data-tool',
    name: 'Data Tool',
    description: 'Bulk CSV import and export with progress and error reporting.',
    url: 'https://apps.shopify.com/data-tool',
    icon: 'https://cdn.shopify.com/app-store/listing_images/7c83617d7ab4cefc54adb2dd1a7603dd/icon/CIGK_Mf7rpUDEAE=.png',
  },
  {
    handle: 'tag-metafield-manager',
    name: 'MetaForge Manager',
    description: 'Bulk manage tags and metafields with CSV uploads and undo.',
    url: 'https://apps.shopify.com/tag-metafield-manager',
    icon: 'https://cdn.shopify.com/app-store/listing_images/0ed4d890c1b2d63cbf1321347b2ff53b/icon/CPnR7MPxoZUDEAE=.png',
  },
  {
    handle: 'text-pilot',
    name: 'Text Pilot',
    description: 'Centralized multi-translations management for Hydrogen stores.',
    url: 'https://apps.shopify.com/text-pilot',
    icon: 'https://cdn.shopify.com/app-store/listing_images/3b53ede27461e099fb561fb2931d5565/icon/CJmtq72c2pUDEAE=.png',
  },
];

// ─── Display rules ────────────────────────────────────────────────────────
/** Hard cap on how many cards the grid ever renders, current app included. */
export const MAX_VISIBLE_APPS = 8;

/** mulberry32 — a seed in, a repeatable sequence out. */
function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fisher–Yates shuffle on a copy — never mutates the catalogue. */
function shuffle<T>(items: readonly T[], random: () => number = Math.random): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

/**
 * Builds the list of cards to render:
 *   1. the current app, always, in the first slot (when it is in the catalogue);
 *   2. the remaining apps, in random order when `randomize` is true;
 *   3. trimmed to `maxApps` cards in total.
 *
 * A `seed` makes the order repeatable, so the same seed gives the same order on
 * the server and in the browser. Exported for reuse and unit tests.
 */
export function pickFeaturedApps(
  catalogue: readonly GWLApp[],
  currentAppHandle?: string,
  maxApps: number = MAX_VISIBLE_APPS,
  randomize = true,
  seed?: number,
): GWLApp[] {
  const current = currentAppHandle
    ? catalogue.filter((a) => a.handle === currentAppHandle)
    : [];
  const others = catalogue.filter((a) => a.handle !== currentAppHandle);
  const rest = randomize
    ? shuffle(others, seed === undefined ? Math.random : seededRandom(seed))
    : others;

  return [...current, ...rest].slice(0, Math.max(0, maxApps));
}

// ─── Component Props ──────────────────────────────────────────────────────
export interface ExploreMoreAppsProps {
  /**
   * The Shopify handle of the app currently being viewed.
   * When provided, that app will show a "You're here" badge instead of a link,
   * and it is pinned to the first slot so it always shows.
   * If omitted, all apps render identically.
   */
  currentAppHandle?: string;
  /**
   * Maximum number of cards to render, current app included.
   * Defaults to MAX_VISIBLE_APPS (8).
   */
  maxApps?: number;
  /**
   * Shuffle the non-current apps. Defaults to true.
   * Set to false to keep them in catalogue order (handy for screenshots).
   */
  randomize?: boolean;
  /**
   * Seed for the shuffle, ideally generated per request in the route loader.
   * With one, the order is decided before the markup is sent and the cards do
   * not move after hydration. Without one, the shuffle runs after mount.
   */
  seed?: number;
}

// ─── Component ────────────────────────────────────────────────────────────
export function ExploreMoreApps({
  currentAppHandle,
  maxApps = MAX_VISIBLE_APPS,
  randomize = true,
  seed,
}: ExploreMoreAppsProps) {
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    try {
      if (localStorage.getItem("gwl_explore_apps_dismissed") === "true") {
        setDismissed(true);
      }
    } catch {
      // Ignore storage errors in restricted environments
    }
  }, []);

  const handleDismiss = () => {
    setDismissed(true);
    try {
      localStorage.setItem("gwl_explore_apps_dismissed", "true");
    } catch {
      // Ignore storage errors in restricted environments
    }
  };

  /**
   * The order the server renders. With a `seed` the shuffle is seeded, so the
   * markup already carries the final order and nothing moves after hydration.
   * Without one this is the plain catalogue order, and the effect below
   * applies the shuffle once the component has mounted.
   */
  const serverSafeOrder = pickFeaturedApps(
    GWL_APPS,
    currentAppHandle,
    maxApps,
    randomize && seed !== undefined,
    seed,
  );

  const [clientOrder, setClientOrder] = useState<GWLApp[] | null>(null);

  useEffect(() => {
    if (seed !== undefined) return;
    setClientOrder(pickFeaturedApps(GWL_APPS, currentAppHandle, maxApps, randomize));
  }, [currentAppHandle, maxApps, randomize, seed]);

  const apps = clientOrder ?? serverSafeOrder;

  if (dismissed) {
    return null;
  }

  return (
    <div
      style={{
        background: 'linear-gradient(135deg, #F8F4FF 0%, #EFF6FF 100%)',
        border: '1px solid #E1E3E5',
        borderRadius: '16px',
        padding: '28px 28px 24px',
      }}
    >
      {/* ── Header ── */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          marginBottom: '20px',
        }}
      >
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '6px' }}>
            <div
              style={{
                background: 'linear-gradient(135deg, #6C4A79, #3B5BDB)',
                borderRadius: '8px',
                width: '32px',
                height: '32px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <svg viewBox="0 0 20 20" style={{ width: '16px', fill: 'white' }}>
                <path d="M10 1.5l2.47 5.01 5.53.8-4 3.9.94 5.51L10 14.27l-4.94 2.45.94-5.51-4-3.9 5.53-.8L10 1.5Z" />
              </svg>
            </div>
            <span style={{ fontSize: '17px', fontWeight: 700, color: '#1A1C23' }}>
              Explore More Apps
            </span>
          </div>
          <div style={{ fontSize: '13px', color: '#6D7175' }}>
            More powerful tools from Galaxy Weblinks Inc. — trusted by thousands of Shopify
            merchants.
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0, marginLeft: '16px' }}>
          <a
            href="https://apps.shopify.com/partners/gwl-vinod"
            target="_blank"
            rel="noopener noreferrer"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
              fontSize: '12px',
              fontWeight: 600,
              color: '#6C4A79',
              textDecoration: 'none',
              background: 'white',
              border: '1px solid #D1B8E0',
              borderRadius: '20px',
              padding: '6px 14px',
              whiteSpace: 'nowrap',
            }}
          >
            View All Apps
            <svg viewBox="0 0 20 20" style={{ width: '12px', fill: '#6C4A79' }}>
              <path d="M11 3.75a.75.75 0 0 1 .75-.75h4.5a.75.75 0 0 1 .75.75v4.5a.75.75 0 0 1-1.5 0V5.56L8.53 13.03a.75.75 0 0 1-1.06-1.06L14.94 4.5h-3.19a.75.75 0 0 1-.75-.75ZM4.25 5.5A.75.75 0 0 0 3.5 6.25v9.5c0 .414.336.75.75.75h9.5a.75.75 0 0 0 .75-.75V11a.75.75 0 0 1 1.5 0v4.75A2.25 2.25 0 0 1 13.75 18h-9.5A2.25 2.25 0 0 1 2 15.75v-9.5A2.25 2.25 0 0 1 4.25 4H9a.75.75 0 0 1 0 1.5H4.25Z" />
            </svg>
          </a>

          <button
            type="button"
            onClick={handleDismiss}
            aria-label="Dismiss"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: 'transparent',
              border: 'none',
              cursor: 'pointer',
              padding: '6px',
              borderRadius: '50%',
              color: '#6D7175',
              lineHeight: 1,
            }}
            onMouseEnter={(e) => {
              (e.currentTarget as HTMLElement).style.background = 'rgba(0,0,0,0.06)';
            }}
            onMouseLeave={(e) => {
              (e.currentTarget as HTMLElement).style.background = 'transparent';
            }}
          >
            <svg viewBox="0 0 20 20" style={{ width: '16px', height: '16px', fill: 'currentColor' }}>
              <path d="M6.28 5.22a.75.75 0 0 0-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 1 0 1.06 1.06L10 11.06l3.72 3.72a.75.75 0 1 0 1.06-1.06L11.06 10l3.72-3.72a.75.75 0 0 0-1.06-1.06L10 8.94 6.28 5.22Z" />
            </svg>
          </button>
        </div>
      </div>

      {/* ── App cards grid ── */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))',
          gap: '12px',
        }}
      >
        {apps.map((app) => {
          const isCurrent = currentAppHandle === app.handle;

          return (
            <a
              key={app.handle}
              href={app.url}
              target="_blank"
              rel="noopener noreferrer"
              style={{
                textDecoration: 'none',
                display: 'flex',
                flexDirection: 'column',
                gap: '10px',
                background: isCurrent ? 'linear-gradient(135deg, #F3EEFF 0%, #E8F0FE 100%)' : 'white',
                border: isCurrent ? '2px solid #6C4A79' : '1px solid #E8E8E8',
                borderRadius: '12px',
                padding: '16px',
                transition: 'box-shadow 0.18s ease, transform 0.18s ease',
                cursor: 'pointer',
                position: 'relative',
              }}
              onMouseEnter={(e) => {
                const el = e.currentTarget as HTMLAnchorElement;
                el.style.boxShadow = '0 6px 20px rgba(108,74,121,0.13)';
                el.style.transform = 'translateY(-2px)';
              }}
              onMouseLeave={(e) => {
                const el = e.currentTarget as HTMLAnchorElement;
                el.style.boxShadow = 'none';
                el.style.transform = 'translateY(0)';
              }}
            >
              {/* "You're here" badge */}
              {isCurrent && (
                <div
                  style={{
                    position: 'absolute',
                    top: '-9px',
                    right: '12px',
                    background: 'linear-gradient(135deg, #6C4A79, #3B5BDB)',
                    color: 'white',
                    fontSize: '10px',
                    fontWeight: 700,
                    padding: '2px 10px',
                    borderRadius: '10px',
                    letterSpacing: '0.5px',
                    textTransform: 'uppercase',
                  }}
                >
                  You're here
                </div>
              )}

              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <img
                  src={app.icon}
                  alt={app.name}
                  width={44}
                  height={44}
                  style={{
                    borderRadius: '10px',
                    flexShrink: 0,
                    border: '1px solid rgba(0,0,0,0.08)',
                    objectFit: 'cover',
                  }}
                />
                <div style={{ fontWeight: 700, fontSize: '13px', color: '#1A1C23', lineHeight: '1.3' }}>
                  {app.name}
                </div>
              </div>

              <div style={{ fontSize: '12px', color: '#6D7175', lineHeight: '1.5', flexGrow: 1 }}>
                {app.description}
              </div>

              <div
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  fontSize: '12px',
                  fontWeight: 600,
                  color: '#6C4A79',
                  marginTop: '2px',
                }}
              >
                {isCurrent ? 'Currently using' : 'View on App Store'}
                <svg viewBox="0 0 20 20" style={{ width: '11px', fill: '#6C4A79' }}>
                  <path d="M11 3.75a.75.75 0 0 1 .75-.75h4.5a.75.75 0 0 1 .75.75v4.5a.75.75 0 0 1-1.5 0V5.56L8.53 13.03a.75.75 0 0 1-1.06-1.06L14.94 4.5h-3.19a.75.75 0 0 1-.75-.75ZM4.25 5.5A.75.75 0 0 0 3.5 6.25v9.5c0 .414.336.75.75.75h9.5a.75.75 0 0 0 .75-.75V11a.75.75 0 0 1 1.5 0v4.75A2.25 2.25 0 0 1 13.75 18h-9.5A2.25 2.25 0 0 1 2 15.75v-9.5A2.25 2.25 0 0 1 4.25 4H9a.75.75 0 0 1 0 1.5H4.25Z" />
                </svg>
              </div>
            </a>
          );
        })}
      </div>
    </div>
  );
}
