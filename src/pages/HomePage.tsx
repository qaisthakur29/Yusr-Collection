import { useEffect, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { Product, fetchProductsFromDB } from '../data/products';
import { optimizeImage } from '../lib/image';
import { ProductCardImage } from '../components/ProductCardImage';

interface HomePageProps {
  onNavigate: (path: string) => void;
  onSelectProduct: (product: Product) => void;
}

export function HomePage({ onNavigate, onSelectProduct }: HomePageProps) {
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    fetchProductsFromDB({ limit: 10 }).then((data) => {
      if (cancelled) return;
      setProducts(data);
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="flex flex-col min-h-[100dvh] bg-[#F9F6F0]">
      {/* 1. HERO SECTION BANNER */}
      {/* Anchored with object-top and responsive height (h-[60vh] md:h-[80vh]) to prevent top logo cropping */}
      <section className="relative w-full h-[60vh] sm:h-[70vh] md:h-[80vh] min-h-[420px] max-h-[850px] bg-[#121212] overflow-hidden">
        {/* The page's single H1. The hero is artwork with no headline of its own,
            so the brand value proposition lives here as the page heading. */}
        <h1 className="sr-only">Premium Islamic Streetwear for the Believers</h1>
        {/* Full Banner Image with object-top guarantee */}
        <img
          src={optimizeImage('/assets/aistudio/HERO_SECTION_BANNER_83e65a6d.png', 1600)}
          alt="Yusr Collection — premium Islamic streetwear oversized tees"
          loading="eager"
          decoding="async"
          fetchPriority="high"
          width={1678}
          height={937}
          className="absolute inset-0 w-full h-full object-cover object-top select-none pointer-events-none"
          referrerPolicy="no-referrer"
        />

      </section>

      {/* Decorative arabic-pattern strip. mix-blend-multiply drops the artwork's
          white background against the cream page so only the maroon pattern shows. */}
      <img
        src={optimizeImage('/assets/aistudio/arabic-pattern.png', 2000)}
        alt=""
        aria-hidden="true"
        loading="lazy"
        decoding="async"
        className="w-full h-16 object-cover mix-blend-multiply select-none pointer-events-none"
      />

      {/* 2. FEATURED COLLECTION SECTION (2 cols mobile, 4 cols desktop) */}
      <section className="py-16 md:py-24 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        
        {/* Section Title Header */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between mb-10 pb-4 border-b border-[#E5E5E5] gap-4">
          <div>
            <span className="text-xs font-heading font-bold tracking-[0.1em] uppercase text-[#C62828] block mb-1">
              CURATED DROPS
            </span>
            <h2 className="font-redaction font-bold text-2xl sm:text-3xl uppercase tracking-tight text-[#1A1A1A]">
              FEATURED COLLECTION
            </h2>
          </div>
          <a
            href="/shop"
            onClick={(e) => {
              e.preventDefault();
              onNavigate('/shop');
            }}
            className="text-xs font-heading font-bold tracking-wider uppercase text-[#1A1A1A] hover:text-[#C62828] flex items-center gap-1.5 min-h-[44px]"
          >
            <span>View All</span>
            <ChevronRight className="w-4 h-4" />
          </a>
        </div>

        {/* Product Grid: 2 columns on mobile, 4 on desktop */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 sm:gap-6 lg:gap-8">
          {loading ? (
            <p className="col-span-2 md:col-span-4 text-sm text-[#666666] font-body">Loading...</p>
          ) : null}
          {(loading ? [] : products).map((product) => (
              <div
                key={product.id}
                onClick={() => onSelectProduct(product)}
                className="group flex flex-col cursor-pointer bg-transparent"
              >
                <ProductCardImage product={product}>
                  {product.badge && (
                    <div className="absolute top-2.5 left-2.5 bg-[#C62828] text-white px-2 py-0.5 text-[10px] font-heading font-bold uppercase tracking-wider">
                      {product.badge}
                    </div>
                  )}
                </ProductCardImage>

                {/* Product Metadata */}
                <div className="pt-3 flex-1 flex flex-col justify-between">
                  <div>
                    <span className="text-[11px] font-heading uppercase text-[#666666] tracking-wider block">
                      {product.tag || product.category}
                    </span>
                    <h3 className="font-heading font-semibold text-sm sm:text-base text-[#1A1A1A] uppercase tracking-[0.02em] mt-0.5 group-hover:text-[#C62828] transition-colors line-clamp-1">
                      {/* A real <a> so Googlebot can follow the product URL; the
                          card's own onClick is kept for the whole-card tap area. */}
                      <a
                        href={`/product/${product.slug}`}
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          onSelectProduct(product);
                        }}
                        className="block truncate"
                      >
                        {product.name}
                      </a>
                    </h3>
                  </div>

                  {/* Price Row */}
                  <div className="flex items-baseline justify-between pt-1">
                    <div className="flex items-baseline gap-2">
                      <span className="font-heading font-bold text-base sm:text-lg text-[#1A1A1A] tabular-nums">
                        ₹{product.price}
                      </span>
                      <span className="font-body text-xs text-[#666666] line-through tabular-nums">
                        ₹{product.mrp}
                      </span>
                    </div>
                    <span className="text-[11px] text-[#C62828] font-semibold uppercase">
                      Save ₹{product.mrp - product.price}
                    </span>
                  </div>

                </div>
              </div>
            ))}
        </div>
      </section>

      {/* 4. BRAND MISSION STRIP */}
      <section className="bg-[#1A1A1A] text-white py-16 md:py-24 border-y border-[#262626] relative overflow-hidden">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 text-center relative z-10">
          <span className="text-xs font-heading font-bold tracking-[0.2em] uppercase text-[#C62828] block mb-3">
            OUR PHILOSOPHY
          </span>
          <h2 className="font-redaction font-extrabold text-2xl sm:text-4xl md:text-5xl uppercase tracking-tight mb-6 leading-tight">
            "ROOTED IN FAITH. <br />
            BUILT ON STRUGGLES."
          </h2>
          <p className="font-body text-neutral-300 text-sm sm:text-base md:text-lg max-w-2xl mx-auto mb-8 leading-relaxed">
            Streetwear culture became loud and vulgar. There was a void for clothing that felt aggressive and premium on the streets, yet stayed completely grounded in Islamic modesty. We fill that void.
          </p>
          <a
            href="/about"
            onClick={(e) => {
              e.preventDefault();
              onNavigate('/about');
            }}
            className="min-h-[48px] px-8 py-3.5 bg-transparent border-2 border-[#C62828] text-[#C62828] hover:bg-[#C62828] hover:text-white font-heading font-bold text-xs sm:text-sm uppercase tracking-[0.05em] rounded-md transition-all inline-flex items-center justify-center"
          >
            READ THE FOUNDER'S STORY
          </a>
        </div>
      </section>

    </div>
  );
}
