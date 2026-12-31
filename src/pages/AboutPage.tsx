import React from 'react';
import { ArrowRight, Sparkles } from 'lucide-react';

interface AboutPageProps {
  onNavigate: (path: string) => void;
}

export function AboutPage({ onNavigate }: AboutPageProps) {
  return (
    <div className="bg-[#F9F6F0] min-h-[100dvh] py-12 sm:py-16">
      <div className="max-w-3xl mx-auto px-4 sm:px-6">
        
        {/* Header */}
        <div className="border-b border-[#E5E5E5] pb-6 mb-8 text-center">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 bg-[#F7F4EE] border border-[#C62828]/30 text-[#1A1A1A] font-heading font-semibold text-xs tracking-[0.15em] uppercase mb-4">
            <Sparkles className="w-3.5 h-3.5 text-[#C62828]" />
            <span>OUR STORY</span>
          </div>
          <h1 className="font-heading font-extrabold text-3xl sm:text-4xl uppercase tracking-tight text-[#1A1A1A]">
            THE YUSR STORY
          </h1>
          <p className="font-heading font-semibold text-sm sm:text-base text-[#C62828] uppercase tracking-wide mt-2">
            Built Heavy. Worn Daily.
          </p>
        </div>

        {/* Content - Keeping the raw, emotional tone of the founder's story exactly as provided */}
        <div className="font-body text-[#1A1A1A] space-y-6 text-sm sm:text-base leading-relaxed">
          <p className="text-lg font-medium text-[#1A1A1A] leading-relaxed">
            Yusr (pronounced <span className="font-bold">Yoo-sr</span>) stands for one simple idea: premium streetwear that feels effortless to wear and is genuinely built to last.
          </p>

          <p>
            My journey started at 13 with POD (print on demand), dropshipping and reselling. I made plenty of mistakes along the way — I'm not claiming to be perfect, just someone who keeps learning and trying to do a little better each time.
          </p>

          <div className="p-6 bg-[#F9F9F9] border-l-4 border-[#C62828] my-6">
            <p className="font-heading font-semibold text-sm sm:text-base text-[#1A1A1A] uppercase leading-snug">
              "Looking around, I saw streetwear getting louder and more disposable. There was a real gap for a brand that felt premium and looked sharp on the street, but was actually built to last."
            </p>
          </div>

          <p>
            I built Yusr Collection for people who want to express themselves through what they wear — for the street, the gym, and everywhere in between.
          </p>

          <p>
            Every piece we drop is made-to-order, crafted with heavyweight 240 GSM fabric and high-quality prints. We don't follow fast fashion; we create statements.
          </p>

          <p>
            We are not perfect, and neither are our clothes. But we are trying to build something that reminds us of who we are and who we belong to.
          </p>

          <div className="pt-6 border-t border-[#E5E5E5] text-center">
            <h3 className="font-heading font-extrabold text-xl sm:text-2xl uppercase tracking-wider text-[#1A1A1A]">
              BUILT HEAVY. WORN DAILY.
            </h3>
            <p className="text-xs text-[#666666] font-heading uppercase tracking-widest mt-2">
              — FOUNDER, YUSR COLLECTION
            </p>

            <div className="mt-8">
              <button
                onClick={() => onNavigate('/shop')}
                className="min-h-[48px] px-8 py-3.5 bg-[#C62828] hover:bg-[#B71C1C] text-white font-heading font-bold text-xs sm:text-sm uppercase tracking-[0.05em] transition-all inline-flex items-center gap-2"
              >
                <span>EXPLORE THE COLLECTION</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
