import React, { useEffect, useRef, useState } from 'react';
import { X, Plus, Minus, Trash2, ArrowRight, ShieldCheck, Check, ShoppingBag } from 'lucide-react';
import { useCart } from '../context/CartContext';
import { supabase } from '../lib/supabaseClient';
import { optimizeImage, buildProductAlt } from '../lib/image';
import {
  trackInitiateCheckout,
  trackAddPaymentInfo,
  trackPurchase,
  rememberCustomer,
  type PixelLine,
} from '../lib/metaPixel';
import { trackGa4BeginCheckout, trackGa4Purchase } from '../lib/ga4';

declare global {
  interface Window {
    Razorpay: new (options: Record<string, unknown>) => {
      open: () => void;
      close?: () => void;
      on?: (
        event: 'payment.failed',
        handler: (response: { error?: { description?: string } }) => void,
      ) => void;
    };
  }
}

const PREPAID_DISCOUNT = 100;

// Short, human-shareable display id; rows are keyed by their uuid internally.
const buildOrderNumber = () => `YUSR-${Math.floor(100000 + Math.random() * 900000)}`;

// Trust logos for the prepaid card and the Buy Now CTA: four wallet marks shown
// as overlapping circles (Shiprocket/Hizbah style). Images only — no text pills.
type PaymentLogoEntry = {
  name: string;
  src: string;
  // Navi's app icon already ships dark-purple artwork on its own square, so its
  // circle is tinted to match and the image bleeds to the edge. On a white pill
  // it showed as a purple square with white gaps around it.
  variant?: 'fill';
};

const PREPAID_LOGOS: PaymentLogoEntry[] = [
  { name: 'Google Pay', src: 'https://img.icons8.com/color/1200/google-pay.jpg' },
  { name: 'PhonePe', src: 'https://cdn.simpleicons.org/phonepe/5F259F' },
  { name: 'Paytm', src: 'https://cdn.simpleicons.org/paytm/00BAF2' },
  {
    name: 'Navi UPI',
    src: 'https://play-lh.googleusercontent.com/BOdOvn_BkJFkMewwZ9ONF5eMHkUjQdXMUHJDG1ID46jN8pvjVUehEGX4uHxEcT_JiiREQO7SETDWtR0AX7eEMg',
    variant: 'fill',
  },
];

// One row of circles that overlap by -ml-2, so it reads as a single trust badge
// rather than a set of buttons. `size` scales the marks for the payment card
// (md) and the CTA (sm). The Navi circle runs one step larger so its wordmark
// stays readable next to the three white pills.
function PaymentLogoRow({ size = 'md' }: { size?: 'sm' | 'md' }) {
  const isSm = size === 'sm';

  return (
    <div className="flex items-center">
      {PREPAID_LOGOS.map((entry, index) => {
        const fill = entry.variant === 'fill';

        let pillClass = 'rounded-full overflow-hidden ';
        if (fill) {
          pillClass += isSm ? 'w-8 h-8 bg-[#2E1A47]' : 'w-10 h-10 bg-[#2E1A47]';
        } else if (isSm) {
          pillClass += 'w-7 h-7 bg-white';
        } else {
          pillClass += 'w-9 h-9 bg-white shadow-md border border-emerald-100';
        }

        // A filled icon is cropped to the circle with no inner padding or white
        // gap; the others keep a little breathing room on white.
        const imgClass = fill
          ? 'w-full h-full object-cover rounded-full'
          : isSm
            ? 'w-4 h-4 object-contain'
            : 'w-5 h-5 object-contain';

        return (
          <PaymentCircle
            key={entry.name}
            entry={entry}
            pillClass={pillClass}
            imgClass={imgClass}
            overlap={index > 0}
          />
        );
      })}
    </div>
  );
}

function PaymentCircle({
  entry,
  pillClass,
  imgClass,
  overlap,
}: {
  entry: PaymentLogoEntry;
  pillClass: string;
  imgClass: string;
  overlap: boolean;
}) {
  // A blocked/removed CDN image would otherwise render a broken-image icon; drop
  // it and leave the clean circle in its place.
  const [failed, setFailed] = useState(false);

  return (
    <span className={`${pillClass} ${overlap ? '-ml-2' : ''} flex items-center justify-center`}>
      {!failed && (
        <img
          src={entry.src}
          alt={entry.name}
          loading="lazy"
          className={imgClass}
          onError={() => setFailed(true)}
        />
      )}
    </span>
  );
}

export function CartDrawer() {
  const {
    items,
    isOpen,
    closeCart,
    removeFromCart,
    updateQuantity,
    subtotal,
    clearCart,
  } = useCart();

  const [isCheckingOut, setIsCheckingOut] = useState(false);
  const [orderSuccess, setOrderSuccess] = useState(false);
  const [placingOrder, setPlacingOrder] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);

  const [formData, setFormData] = useState({
    name: '',
    phone: '',
    email: '',
    address: '',
    city: '',
    state: '',
    pincode: '',
    paymentMethod: 'prepaid', // 'prepaid' | 'cod'
  });

  // Mobile browsers map "swipe back from the screen edge" (and Android's
  // hardware/gesture back button) to a history pop. Claiming one history entry
  // while the drawer is open turns that gesture into "close the cart" instead of
  // leaving the site, which is what a slide-over should do.
  //
  // `closeCart` is a fresh function on every CartProvider render, so it is read
  // through a ref: depending on it directly would re-run this effect on every
  // cart mutation and push a new history entry each time.
  const closeCartRef = useRef(closeCart);
  closeCartRef.current = closeCart;
  const cartEntryPushed = useRef(false);
  // The checkout step claims a second history entry, so a back gesture steps
  // back to the items list instead of leaving the site. Both flags are cleared
  // on close so a later back press is never swallowed by a stale entry.
  const checkoutEntryPushed = useRef(false);
  // Mirrors the step so the popstate handler (subscribed once per open) can read
  // the current view without re-subscribing on every step change.
  const isCheckingOutRef = useRef(false);
  isCheckingOutRef.current = isCheckingOut;

  useEffect(() => {
    if (!isOpen) return;

    // Pushed without a URL, so the entry exists only to be popped: the address
    // bar and the router's current path are left exactly as they were.
    try {
      window.history.pushState({ ...window.history.state, isCartOpen: true }, '');
      cartEntryPushed.current = true;
    } catch {
      // History can be unavailable in strict privacy modes. The drawer still
      // works; only the back gesture will fail to close it.
    }

    const handlePopState = () => {
      // Back from the Address/Payment step returns to the items list rather than
      // closing the drawer, so checkout cannot be left half-open by accident.
      if (isCheckingOutRef.current) {
        checkoutEntryPushed.current = false;
        setIsCheckingOut(false);
        return;
      }

      // The entry has been consumed, so the cleanup below must not pop again.
      cartEntryPushed.current = false;
      closeCartRef.current();
    };

    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);

      // Closed from the UI rather than by the gesture, so our entries are still
      // on the stack — drop every one we own, otherwise the customer's next back
      // press would be swallowed. Guarded on the state we set, so this can never
      // undo a real navigation that happened while the drawer was open.
      let ownedEntries = 0;
      if (checkoutEntryPushed.current) ownedEntries += 1;
      if (cartEntryPushed.current) ownedEntries += 1;
      checkoutEntryPushed.current = false;
      cartEntryPushed.current = false;
      if (ownedEntries > 0 && window.history.state?.isCartOpen) {
        window.history.go(-ownedEntries);
      }
    };
  }, [isOpen]);

  // A closed drawer must always re-open on the items list: leaving the checkout
  // step live here is what made "Add to Cart" jump straight to the Address form
  // while quietly bumping the quantity. Clearing the partial form and any error
  // also means each visit starts clean.
  useEffect(() => {
    if (isOpen) return;
    setIsCheckingOut(false);
    setCheckoutError(null);
    setOrderSuccess(false);
    setPlacingOrder(false);
  }, [isOpen]);

  // Persist the identity the moment the customer types it on the checkout form —
  // not only after a confirmed order — so AddToCart and InitiateCheckout (and any
  // later visit on this device) carry the same hashed match keys as Purchase.
  // Only complete-looking values are kept, so a half-typed email never becomes
  // the identity Meta hashes.
  useEffect(() => {
    const email = formData.email.trim();
    const phone = formData.phone.trim();
    const emailValid = email.includes('@') && email.includes('.');
    const phoneValid = phone.replace(/\D/g, '').length >= 10;
    if (!emailValid && !phoneValid) return;

    const nameTokens = formData.name.trim().split(/\s+/).filter(Boolean);
    rememberCustomer({
      email: emailValid ? email : null,
      phone: phoneValid ? phone : null,
      firstName: nameTokens[0] ?? null,
      lastName: nameTokens.slice(1).join(' ') || null,
    });
  }, [formData.name, formData.email, formData.phone]);

  if (!isOpen) return null;

  const isPrepaid = formData.paymentMethod === 'prepaid';
  const prepaidDiscount = isPrepaid ? PREPAID_DISCOUNT : 0;
  const orderTotal = isPrepaid ? Math.max(0, subtotal - prepaidDiscount) : subtotal;
  const totalQuantity = items.reduce((sum, item) => sum + item.quantity, 0);

  const pixelLines: PixelLine[] = items.map((item) => ({
    id: item.product.id,
    name: item.product.name,
    price: item.product.price,
    quantity: item.quantity,
  }));

  // Customer identity for the server-side Purchase event. The meta-capi function
  // hashes every field before it reaches Meta. First word is the given name, the
  // remainder is the family name.
  const nameTokens = formData.name.trim().split(/\s+/).filter(Boolean);
  const capiUserData = {
    email: formData.email.trim() || null,
    phone: formData.phone.trim() || null,
    firstName: nameTokens[0] ?? null,
    lastName: nameTokens.slice(1).join(' ') || null,
  };

  // Moving into checkout claims a second history entry so the back gesture
  // returns to the items list. Without it, back would close the whole drawer.
  const enterCheckout = () => {
    trackInitiateCheckout(pixelLines, subtotal);
    trackGa4BeginCheckout(pixelLines, subtotal);
    setIsCheckingOut(true);
    try {
      window.history.pushState({ ...window.history.state, isCheckoutStep: true }, '');
      checkoutEntryPushed.current = true;
    } catch {
      // History unavailable: the step still changes, only the back gesture is lost.
    }
  };

  // Returns to the items list and consumes the checkout history entry, so the
  // customer's next back press closes the drawer as expected.
  const exitCheckout = () => {
    if (checkoutEntryPushed.current) {
      checkoutEntryPushed.current = false;
      // The popstate handler flips the step, keeping the stack in sync.
      window.history.back();
      return;
    }
    setIsCheckingOut(false);
  };

  const handleCheckoutSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.name || !formData.phone || !formData.address || !formData.pincode) {
      alert('Please fill in all required shipping fields.');
      return;
    }

    // AddPaymentInfo: the customer has committed their payment details. Fired
    // once per submit, with the same value/contents as the rest of the funnel.
    trackAddPaymentInfo(pixelLines, orderTotal);

    const fullAddress = [formData.address, formData.city, formData.state, formData.pincode]
      .map((part) => part.trim())
      .filter(Boolean)
      .join(', ');

    const orderItems = items.map((item) => ({
      id: item.product.id,
      name: item.product.name,
      size: item.size,
      quantity: item.quantity,
      price: item.product.price,
    }));

    const orderItemsSummary = items
      .map((i) => `• ${i.product.name} (Size: ${i.size}, Qty: ${i.quantity}) - ₹${i.product.price * i.quantity}`)
      .join('\n');

    const openWhatsApp = (orderNumber: string, razorpayPaymentId?: string) => {
      const paymentDetails = isPrepaid
        ? `💳 *Payment:* Prepaid (UPI / Card - ₹${PREPAID_DISCOUNT} Off)\n💰 *Total:* ₹${orderTotal}`
        : `💳 *Payment:* COD (Cash on Delivery — pay ₹${orderTotal} on delivery)`;
      const paymentIdLine = razorpayPaymentId
        ? `\n🧾 *Razorpay Payment ID:* ${razorpayPaymentId}`
        : '';
      const msg = `Salam! I would like to place an order on Yusr Collection:

📦 *Order ID:* ${orderNumber}
👤 *Name:* ${formData.name}
📞 *Phone:* ${formData.phone}
📍 *Address:* ${fullAddress}
${paymentDetails}${paymentIdLine}

🛍️ *Items:*
${orderItemsSummary}

Please confirm my order and share payment/tracking details. Alhamdulillah!`;

      window.open(`https://wa.me/919326184407?text=${encodeURIComponent(msg)}`, '_blank');
    };

    // Cash on Delivery takes no gateway payment: the order is recorded straight
    // away and the owner is notified by the orders INSERT trigger.
    if (!isPrepaid) {
      setPlacingOrder(true);
      setCheckoutError(null);
      // Generated here, not read back: the orders table allows anonymous INSERT
      // but exposes no SELECT policy, and an INSERT ... RETURNING under RLS fails
      // the whole statement when the new row is not selectable.
      const orderNumber = buildOrderNumber();
      try {
        const { error } = await supabase.from('orders').insert({
          order_number: orderNumber,
          customer_name: formData.name.trim(),
          phone: formData.phone.trim(),
          email: formData.email.trim() || null,
          address: fullAddress,
          total_amount: subtotal,
          status: 'Pending',
          payment_method: 'COD',
          advance_paid: 0,
          cod_remaining: subtotal,
          items: orderItems,
        });

        if (error) {
          console.error('COD order failed:', error.message, error);
          setCheckoutError('Could not place your order. Please try again or contact us on WhatsApp.');
          return;
        }

        setOrderSuccess(true);
        // Purchase fires only now — after the order row is actually recorded —
        // never on page load. Value is the COD total (no prepaid discount).
        trackPurchase(pixelLines, orderTotal, capiUserData);
        // Keep the identity on this device so later AddToCart events carry the
        // same match keys.
        rememberCustomer(capiUserData);
        setTimeout(() => {
          openWhatsApp(orderNumber);
          clearCart();
        }, 1500);
      } catch (err) {
        console.error('COD checkout failed:', err);
        setCheckoutError(
          'Something went wrong while placing your order. Please try again or contact us on WhatsApp.',
        );
      } finally {
        setPlacingOrder(false);
      }
      return;
    }

    setPlacingOrder(true);
    setCheckoutError(null);

    // Tracks whether the Razorpay modal actually opened. When it does, the
    // loading state is intentionally kept until Razorpay's handler/ondismiss
    // resets it; on any error (or before the modal opens) `finally` clears it,
    // so the button can never get stuck on "SAVING ORDER…".
    let razorpayModalOpened = false;
    let pendingRazorpayOrderId: string | null = null;

    try {
      // Prepaid is the only gateway path: the amount is priced server-side.
      const { data, error } = await supabase.functions.invoke('create-razorpay-order', {
        body: {
          items: items.map((item) => ({ id: item.product.id, quantity: item.quantity, size: item.size })),
          payment_method: 'Prepaid',
          customer_name: formData.name.trim(),
          phone: formData.phone.trim(),
          email: formData.email.trim(),
          address: fullAddress,
        },
      });

      if (error || !data) {
        setCheckoutError(error?.message || 'Could not start the payment. Please try again.');
        return;
      }
      pendingRazorpayOrderId = data.order_id;

      // Set the moment the payment handler runs. Razorpay also fires `ondismiss`
      // when the modal closes after a successful payment, so the cleanup below
      // must not delete a Pending order that is already being verified.
      let paymentCompleted = false;
      let paymentFailed = false;

      const options = {
        key: import.meta.env.VITE_RAZORPAY_KEY_ID,
        amount: data.amount,
        currency: 'INR',
        name: 'Yusr Collection',
        description: 'Prepaid order',
        order_id: data.order_id,
        prefill: {
          name: formData.name,
          contact: formData.phone,
          email: formData.email || '',
        },
        theme: { color: '#C62828' },
        handler: async function (response: {
          razorpay_payment_id: string;
          razorpay_order_id: string;
          razorpay_signature: string;
        }) {
          paymentCompleted = true;
          // Never trust the browser for payment status: the Edge Function verifies
          // the HMAC signature, re-checks the captured amount against the Pending
          // order, and persists the method-appropriate payment fields itself.
          const { data: verified, error: verifyError } = await supabase.functions.invoke(
            'verify-razorpay-payment',
            {
              body: {
                razorpay_order_id: response.razorpay_order_id,
                razorpay_payment_id: response.razorpay_payment_id,
                razorpay_signature: response.razorpay_signature,
              },
            },
          );

          setPlacingOrder(false);

          if (verifyError || !verified?.success || !verified?.order_id) {
            setCheckoutError(
              'We could not verify your payment. If money was deducted, please contact us on WhatsApp.',
            );
            return;
          }

          setOrderSuccess(true);
          const confirmedTotal = Number.isFinite(Number(verified.total_amount))
            ? Number(verified.total_amount)
            : orderTotal;
          trackPurchase(pixelLines, confirmedTotal, capiUserData);
          trackGa4Purchase(pixelLines, confirmedTotal, verified.order_id);
          // Keep the identity on this device so later AddToCart events carry the
          // same match keys.
          rememberCustomer(capiUserData);
          setTimeout(() => {
            openWhatsApp(
              verified.order_number ?? data.order_number ?? '—',
              response.razorpay_payment_id,
            );
            clearCart();
          }, 1500);
        },
        modal: {
          ondismiss: function () {
            setPlacingOrder(false); // Stop loading state if user cancels

            // A completed payment also closes the modal, so never clean up once
            // the handler has started verifying — that order is about to be paid.
            if (paymentCompleted || paymentFailed) return;

            setCheckoutError('Payment cancelled. You can try again.');

            // The customer abandoned checkout, so the 'Pending' row
            // create-razorpay-order wrote is an orphan. Best-effort cleanup: the
            // function only deletes this exact Pending Razorpay order while it is
            // still unpaid.
            void supabase.functions
              .invoke('delete-pending-order', { body: { razorpay_order_id: data.order_id } })
              .catch(() => {});
          },
        },
      };

      // checkout.js is loaded from a CDN, so ad-blockers or a network failure can
      // leave window.Razorpay undefined. Without this guard the submit button
      // would stay stuck on its loading state forever.
      if (typeof window.Razorpay !== 'function') {
        setCheckoutError('Payment gateway blocked by browser. Please disable ad-blockers.');
        return;
      }

      const rzp = new window.Razorpay(options);
      rzp.on?.('payment.failed', (response) => {
        paymentFailed = true;
        setPlacingOrder(false);
        setCheckoutError(response.error?.description || 'Payment failed. Please try again.');
        void supabase.functions
          .invoke('delete-pending-order', { body: { razorpay_order_id: data.order_id } })
          .catch(() => {});
        rzp.close?.();
      });
      rzp.open();
      razorpayModalOpened = true;
    } catch (err) {
      console.error('Checkout failed:', err);
      setCheckoutError(
        'Something went wrong while placing your order. Please try again or contact us on WhatsApp.',
      );
    } finally {
      if (!razorpayModalOpened) {
        setPlacingOrder(false);
        if (pendingRazorpayOrderId) {
          void supabase.functions
            .invoke('delete-pending-order', {
              body: { razorpay_order_id: pendingRazorpayOrderId },
            })
            .catch(() => {});
        }
      }
    }
  };

  // `touchAction: 'pan-y pinch-zoom'` on the overlay is deliberate. It keeps
  // vertical scrolling and pinch-zoom working inside the drawer while making
  // sure nothing here claims horizontal pans — which is the gesture mobile
  // browsers reserve for "swipe back". Nothing else in this component listens
  // for touch events, so the edge gesture reaches the browser untouched.
  return (
    <div
      className="fixed inset-0 z-50"
      style={{ touchAction: 'pan-y pinch-zoom' }}
    >
      <div
        onClick={closeCart}
        className="fixed inset-0 bg-black/60 transition-opacity backdrop-blur-xs"
        aria-hidden="true"
      />

      <div className="fixed inset-y-0 right-0 flex max-w-full">
        <div className="w-screen max-w-md bg-white text-[#1A1A1A] flex flex-col shadow-2xl overflow-hidden sm:rounded-l-lg">
          {/* Header */}
          <div className="px-4 sm:px-6 py-5 border-b border-[#E5E5E5] flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <ShoppingBag className="w-5 h-5 text-[#1A1A1A] shrink-0" />
              <h2 className="font-heading font-bold text-base tracking-[0.05em] uppercase text-[#1A1A1A] truncate">
                YOUR CART ({items.reduce((s, i) => s + i.quantity, 0)})
              </h2>
            </div>
            <button
              onClick={closeCart}
              className="min-h-[44px] min-w-[44px] shrink-0 flex items-center justify-center text-[#666666] hover:text-[#1A1A1A] transition-colors"
            >
              <X className="w-6 h-6" />
            </button>
          </div>

          {/* Cart Content */}
          {orderSuccess ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
              <div className="w-16 h-16 rounded-full bg-[#C2A77A]/20 flex items-center justify-center text-[#111111] mb-4">
                <Check className="w-8 h-8 text-[#111111]" />
              </div>
              <h3 className="font-heading font-bold text-xl uppercase mb-2">Alhamdulillah! Order Initiated</h3>
              <p className="text-sm text-[#666666] mb-6 font-body">
                We are opening WhatsApp with your order details so our team can immediately confirm processing and dispatch.
              </p>
              <button
                onClick={() => {
                  setOrderSuccess(false);
                  setIsCheckingOut(false);
                  closeCart();
                }}
                className="w-full min-h-[44px] py-3 bg-[#C62828] hover:bg-[#B71C1C] text-white font-heading font-bold text-sm uppercase tracking-wide rounded-md transition-colors"
              >
                Continue Shopping
              </button>
            </div>
          ) : isCheckingOut ? (
            /* Checkout Form */
            <form onSubmit={handleCheckoutSubmit} className="flex-1 overflow-y-auto px-4 sm:px-6 pt-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-[#E5E5E5]">
                <h3 className="font-heading font-bold text-sm uppercase tracking-wide">Shipping & Contact</h3>
                <button
                  type="button"
                  onClick={exitCheckout}
                  className="text-xs text-[#666666] underline hover:text-[#1A1A1A]"
                >
                  Back to items
                </button>
              </div>

              <div>
                <label className="block text-xs font-heading font-semibold uppercase mb-1">Full Name *</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Zaid Khan"
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  className="w-full min-h-[44px] px-3.5 py-2 border border-[#E5E5E5] text-sm rounded-md focus:outline-none focus:border-[#C62828]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-heading font-semibold uppercase mb-1">WhatsApp Phone *</label>
                  <input
                    type="tel"
                    required
                    placeholder="+91 98765 43210"
                    value={formData.phone}
                    onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                    className="w-full min-h-[44px] px-3.5 py-2 border border-[#E5E5E5] text-sm rounded-md focus:outline-none focus:border-[#C62828]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-heading font-semibold uppercase mb-1">Email</label>
                  <input
                    type="email"
                    placeholder="name@email.com"
                    value={formData.email}
                    onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                    className="w-full min-h-[44px] px-3.5 py-2 border border-[#E5E5E5] text-sm rounded-md focus:outline-none focus:border-[#C62828]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-heading font-semibold uppercase mb-1">Delivery Address *</label>
                <textarea
                  required
                  rows={2}
                  placeholder="House/Flat No., Building, Street Name"
                  value={formData.address}
                  onChange={(e) => setFormData({ ...formData, address: e.target.value })}
                  className="w-full px-3.5 py-2 border border-[#E5E5E5] text-sm rounded-md focus:outline-none focus:border-[#C62828]"
                />
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-xs font-heading font-semibold uppercase mb-1">City *</label>
                  <input
                    type="text"
                    required
                    placeholder="Mumbai"
                    value={formData.city}
                    onChange={(e) => setFormData({ ...formData, city: e.target.value })}
                    className="w-full min-h-[44px] px-3 py-2 border border-[#E5E5E5] text-sm rounded-md focus:outline-none focus:border-[#C62828]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-heading font-semibold uppercase mb-1">State *</label>
                  <input
                    type="text"
                    required
                    placeholder="MH"
                    value={formData.state}
                    onChange={(e) => setFormData({ ...formData, state: e.target.value })}
                    className="w-full min-h-[44px] px-3 py-2 border border-[#E5E5E5] text-sm rounded-md focus:outline-none focus:border-[#C62828]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-heading font-semibold uppercase mb-1">Pincode *</label>
                  <input
                    type="text"
                    required
                    placeholder="400001"
                    value={formData.pincode}
                    onChange={(e) => setFormData({ ...formData, pincode: e.target.value })}
                    className="w-full min-h-[44px] px-3 py-2 border border-[#E5E5E5] text-sm rounded-md focus:outline-none focus:border-[#C62828]"
                  />
                </div>
              </div>

              {/* Payment Method */}
              <div className="pt-2">
                <label className="block text-xs font-heading font-semibold uppercase mb-2">Payment Method</label>
                <div className="grid grid-cols-1 gap-3">
                  <label
                    className={`relative flex flex-col p-4 pr-24 border-2 cursor-pointer rounded-lg transition-all ${
                      formData.paymentMethod === 'prepaid'
                        ? 'border-[#10B981] bg-[#ECFDF5] shadow-sm'
                        : 'border-[#10B981] bg-[#ECFDF5]'
                    }`}
                  >
                    <span className="absolute top-3 right-3 bg-[#059669] text-white text-[10px] font-heading font-bold tracking-wide px-2 py-1 rounded-md">
                      SAVE ₹100
                    </span>
                    <div className="flex items-center gap-2">
                      <input
                        type="radio"
                        name="paymentMethod"
                        value="prepaid"
                        checked={formData.paymentMethod === 'prepaid'}
                        onChange={() => setFormData({ ...formData, paymentMethod: 'prepaid' })}
                        className="accent-[#059669]"
                      />
                      <span className="font-heading font-bold text-xs uppercase">UPI / Prepaid</span>
                    </div>
                    <span className="text-xs text-emerald-900 mt-2 font-heading font-semibold leading-relaxed">
                      ₹100 OFF auto-applied
                    </span>
                    <span className="text-xs text-emerald-800 mt-1">Fast dispatch (5-7 days)</span>
                    {/* Trust logos: overlapping white circles, kept small so
                        they support the green highlight instead of competing. */}
                    <div className="mt-3">
                      <PaymentLogoRow />
                    </div>
                  </label>

                  <label
                    className="flex flex-col p-4 bg-white border border-red-200 cursor-pointer rounded-lg transition-colors hover:border-red-300"
                  >
                    <div className="flex items-center gap-2">
                      <input
                        type="radio"
                        name="paymentMethod"
                        value="cod"
                        checked={formData.paymentMethod === 'cod'}
                        onChange={() => setFormData({ ...formData, paymentMethod: 'cod' })}
                        className="accent-[#666666]"
                      />
                      <span className="font-heading font-bold text-xs uppercase text-[#C62828]">COD (Cash on Delivery)</span>
                    </div>
                    <span className="text-xs text-[#C62828] mt-2">
                      Pay ₹{subtotal} on delivery
                    </span>
                    <span className="text-xs text-gray-500 mt-1">Slower dispatch (7-14 days)</span>
                  </label>
                </div>
              </div>

              {/* Order Summary box */}
              <div className="p-4 bg-[#F9F9F9] border border-[#E5E5E5] rounded-md space-y-2.5 font-body">
                <div className="flex justify-between gap-3">
                  <span className="text-[15px] font-semibold text-neutral-900">Total Quantity</span>
                  <span className="text-base font-bold tabular-nums">{totalQuantity}</span>
                </div>
                <div className="flex justify-between gap-3">
                  <span className="text-[15px] font-semibold text-neutral-900">Items Total</span>
                  <span className="text-base font-bold tabular-nums">₹{subtotal}</span>
                </div>
                {isPrepaid && (
                  <div className="flex justify-between gap-3">
                    <span className="text-[15px] font-semibold text-neutral-900">Prepaid Discount</span>
                    <span className="text-base font-bold tabular-nums text-[#059669]">-₹{prepaidDiscount}</span>
                  </div>
                )}
                <div className="flex justify-between gap-3">
                  <span className="text-[15px] font-semibold text-neutral-900">Shipping</span>
                  <span className="text-base font-bold text-[#059669]">FREE</span>
                </div>
                <div className="flex justify-between gap-3 pt-3 border-t border-[#E5E5E5]">
                  <span className="font-heading font-bold text-lg text-neutral-900">Grand Total</span>
                  <span className="font-heading font-bold text-lg tabular-nums">₹{orderTotal}</span>
                </div>
              </div>

              {checkoutError && (
                <p className="text-xs text-red-600 font-body" role="alert">
                  {checkoutError}
                </p>
              )}

              <button
                type="submit"
                disabled={placingOrder}
                className="w-full min-h-[48px] py-3.5 bg-[#C62828] hover:bg-[#B71C1C] text-white font-heading font-bold text-sm uppercase tracking-wide rounded-md transition-colors flex items-center justify-center gap-2 shadow-sm disabled:opacity-60"
              >
                <span>{placingOrder ? 'SAVING ORDER…' : 'CONFIRM & PLACE ORDER'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>

              <div className="flex items-center justify-center gap-2 text-[11px] text-[#666666]">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                <span>100% Secure Checkout via WhatsApp Fulfillment</span>
              </div>
            </form>
          ) : items.length === 0 ? (
            /* Empty state */
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
              <ShoppingBag className="w-12 h-12 text-[#E5E5E5] mb-3 stroke-[1.2]" />
              <p className="font-heading font-bold text-sm uppercase tracking-wide mb-1">Your cart is empty</p>
              <p className="text-xs text-[#666666] mb-6 max-w-[220px]">
                Discover our signature drops crafted for ease and legacy.
              </p>
              <button
                onClick={closeCart}
                className="min-h-[44px] px-6 py-2.5 bg-[#C62828] hover:bg-[#B71C1C] text-white font-heading font-semibold text-xs uppercase tracking-wide rounded-md transition-colors"
              >
                Explore Collection
              </button>
            </div>
          ) : (
            /* Item list */
            <>
              <div className="flex-1 overflow-y-auto divide-y divide-[#E5E5E5] px-4 sm:px-6 py-6 space-y-4">
                {items.map((item) => (
                  <div key={`${item.product.id}-${item.size}`} className="pt-4 first:pt-0 flex gap-4">
                    <img
                      src={optimizeImage(item.product.image, 200)}
                      alt={buildProductAlt(item.product)}
                      loading="lazy"
                      decoding="async"
                      referrerPolicy="no-referrer"
                      className="w-20 h-24 object-cover bg-[#F8F8F8] shrink-0 border border-[#E5E5E5] rounded-md"
                    />
                    <div className="flex-1 min-w-0 flex flex-col justify-between">
                      <div>
                        <div className="flex justify-between items-start gap-2">
                          <h4 className="font-heading font-bold text-xs uppercase tracking-[0.02em] text-[#1A1A1A] truncate">
                            {item.product.name}
                          </h4>
                          <button
                            onClick={() => removeFromCart(item.product.id, item.size)}
                            className="min-h-[36px] min-w-[36px] flex items-center justify-center -mr-2 text-[#666666] hover:text-[#1A1A1A]"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <div className="text-xs text-[#666666] mt-0.5">
                          Size: <span className="font-semibold text-[#1A1A1A]">{item.size}</span>
                        </div>
                        <div className="flex items-baseline gap-2 mt-1">
                          <span className="font-heading font-bold text-sm text-[#1A1A1A] tabular-nums">
                            ₹{item.product.price}
                          </span>
                          <span className="text-xs text-[#666666] line-through tabular-nums">
                            ₹{item.product.mrp}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-3 mt-3">
                        <div className="flex items-center border border-[#C62828] bg-red-50/50 rounded-md overflow-hidden">
                          <button
                            onClick={() => updateQuantity(item.product.id, item.size, item.quantity - 1)}
                            className="min-h-[36px] min-w-[36px] flex items-center justify-center text-[#C62828] hover:bg-red-100 transition-colors"
                            aria-label="Decrease quantity"
                          >
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                          <span className="w-10 text-center text-base font-heading font-bold tabular-nums text-[#C62828]">
                            {item.quantity}
                          </span>
                          <button
                            onClick={() => updateQuantity(item.product.id, item.size, item.quantity + 1)}
                            className="min-h-[36px] min-w-[36px] flex items-center justify-center text-[#C62828] hover:bg-red-100 transition-colors"
                            aria-label="Increase quantity"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <span className="text-xs text-[#666666] tabular-nums">
                          Total: ₹{item.product.price * item.quantity}
                        </span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              {/* Cart Summary (No Promo Code Box) */}
              <div className="border-t border-[#E5E5E5] px-4 sm:px-6 pt-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] bg-[#FBFBFB] space-y-4">
                <div className="space-y-2.5 font-body">
                  <div className="flex w-full items-center justify-between gap-3">
                    <span className="shrink-0 text-[15px] font-medium text-neutral-800">Total Quantity</span>
                    <span className="text-base font-semibold tabular-nums whitespace-nowrap text-[#C62828]">{totalQuantity}</span>
                  </div>
                  <div className="flex w-full items-center justify-between gap-3">
                    <span className="shrink-0 text-[15px] font-medium text-neutral-800">Subtotal</span>
                    <span className="text-base font-semibold tabular-nums whitespace-nowrap text-[#C62828]">₹{subtotal}</span>
                  </div>
                  <div className="flex w-full items-center justify-between gap-3">
                    <span className="shrink-0 text-[15px] font-medium text-neutral-800">Shipping</span>
                    <span className="text-base font-semibold text-right text-[#059669]">FREE Pan-India</span>
                  </div>
                  <div className="flex w-full items-center justify-between gap-3 pt-3 border-t border-[#E5E5E5]">
                    <span className="shrink-0 font-heading font-bold text-[15px] text-neutral-800">ESTIMATED TOTAL</span>
                    <span className="font-heading font-bold text-base tabular-nums whitespace-nowrap text-[#C62828]">₹{subtotal}</span>
                  </div>
                </div>

                <button
                  onClick={enterCheckout}
                  className="w-full min-h-[52px] py-4 bg-[#C62828] hover:bg-[#B71C1C] text-white font-heading font-bold text-base tracking-wide rounded-md transition-colors flex items-center justify-center gap-3 shadow-sm"
                >
                  <span className="flex items-center gap-2">
                    Buy Now
                    <ArrowRight className="w-5 h-5" />
                  </span>
                  <PaymentLogoRow size="sm" />
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
