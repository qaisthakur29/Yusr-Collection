import React, { useEffect, useRef, useState } from 'react';
import { X, Plus, Minus, Trash2, ArrowRight, ShieldCheck, Check, ShoppingBag } from 'lucide-react';
import { useCart } from '../context/CartContext';
import { supabase } from '../lib/supabaseClient';
import { optimizeImage, buildProductAlt } from '../lib/image';
import { trackInitiateCheckout, trackPurchase, type PixelLine } from '../lib/metaPixel';
import { trackGa4BeginCheckout, trackGa4Purchase } from '../lib/ga4';

declare global {
  interface Window {
    Razorpay: new (options: Record<string, unknown>) => { open: () => void };
  }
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
      // The entry has been consumed, so the cleanup below must not pop again.
      cartEntryPushed.current = false;
      closeCartRef.current();
    };

    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);

      // Closed from the UI rather than by the gesture, so our entry is still on
      // the stack — drop it, otherwise the customer's next back press would be
      // swallowed. Guarded on the state we set, so this can never undo a real
      // navigation that happened while the drawer was open.
      if (cartEntryPushed.current && window.history.state?.isCartOpen) {
        cartEntryPushed.current = false;
        window.history.back();
      }
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const isPrepaid = formData.paymentMethod === 'prepaid';
  const prepaidDiscount = isPrepaid ? 50 : 0;
  const orderTotal = Math.max(0, subtotal - prepaidDiscount);
  const totalQuantity = items.reduce((sum, item) => sum + item.quantity, 0);

  const pixelLines: PixelLine[] = items.map((item) => ({
    id: item.product.id,
    name: item.product.name,
    price: item.product.price,
    quantity: item.quantity,
  }));

  // Persisted alongside the order so the admin panel can show exactly what was
  // bought — product, chosen size, and quantity. The size only exists here (it
  // is picked in the UI), so it must travel with the request.
  const orderItems = items.map((item) => ({
    id: item.product.id,
    name: item.product.name,
    size: item.size,
    quantity: item.quantity,
    price: item.product.price,
  }));

  const handleCheckoutSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.name || !formData.phone || !formData.address || !formData.pincode) {
      alert('Please fill in all required shipping fields.');
      return;
    }

    const fullAddress = [formData.address, formData.city, formData.state, formData.pincode]
      .map((part) => part.trim())
      .filter(Boolean)
      .join(', ');

    const orderItemsSummary = items
      .map((i) => `• ${i.product.name} (Size: ${i.size}, Qty: ${i.quantity}) - ₹${i.product.price * i.quantity}`)
      .join('\n');

    const openWhatsApp = (orderNumber: string, paymentId?: string) => {
      const msg = `Salam! I would like to place an order on Yusr Collection:

📦 *Order ID:* ${orderNumber}
👤 *Name:* ${formData.name}
📞 *Phone:* ${formData.phone}
📍 *Address:* ${fullAddress}
💳 *Payment:* ${isPrepaid ? 'Prepaid (UPI / NetBanking - ₹50 Off)' : 'Cash on Delivery (COD)'}${paymentId ? `\n🧾 *Razorpay Payment ID:* ${paymentId}` : ''}

🛍️ *Items:*
${orderItemsSummary}

💰 *Total Amount:* ₹${orderTotal}

Please confirm my order and share payment/tracking details. Alhamdulillah!`;

      window.open(`https://wa.me/919326184407?text=${encodeURIComponent(msg)}`, '_blank');
    };

    setPlacingOrder(true);
    setCheckoutError(null);

    // Tracks whether the Razorpay modal actually opened. When it does, the
    // loading state is intentionally kept until Razorpay's handler/ondismiss
    // resets it; on any error (or before the modal opens) `finally` clears it,
    // so the button can never get stuck on "SAVING ORDER…".
    let razorpayModalOpened = false;

    try {
      // ---------- COD: save the order first, then hand off to WhatsApp ----------
      if (!isPrepaid) {
        // The anon role may INSERT but not read rows back (there is no SELECT policy),
        // so the id is generated client-side and `.select()` is deliberately omitted.
        const orderId = crypto.randomUUID();
        const orderNumber = `YUSR-${Math.floor(100000 + Math.random() * 900000)}`;

        const { error: insertError } = await supabase.from('orders').insert({
          id: orderId,
          order_number: orderNumber,
          customer_name: formData.name.trim(),
          phone: formData.phone.trim(),
          email: formData.email.trim(),
          address: fullAddress,
          total_amount: orderTotal,
          status: 'Pending',
          payment_method: 'COD',
          items: orderItems,
        });

        if (insertError) {
          setCheckoutError(insertError.message || 'Could not save this order. Please try again.');
          return;
        }

        setOrderSuccess(true);
        // COD is confirmed without any online payment, so deliberately no
        // 'Purchase' event is sent to Meta/GA4 — a revenue-bearing conversion
        // with no money collected would distort ad optimisation and reporting.
        setTimeout(() => {
          openWhatsApp(orderNumber);
          clearCart();
        }, 1500);
        return;
      }

      // ---------- Prepaid: create the Razorpay order, confirm after payment ----------
      // Only product ids and quantities go up: the Edge Function prices them from
      // the catalogue, so the browser cannot influence what it is charged. It also
      // writes the Pending order the payment is later verified against.
      const { data, error } = await supabase.functions.invoke('create-razorpay-order', {
        body: {
          items: items.map((item) => ({ id: item.product.id, quantity: item.quantity, size: item.size })),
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

      // Set the moment the payment handler runs. Razorpay also fires `ondismiss`
      // when the modal closes after a successful payment, so the cleanup below
      // must not delete a Pending order that is already being verified.
      let paymentCompleted = false;

      const options = {
        key: import.meta.env.VITE_RAZORPAY_KEY_ID,
        amount: data.amount,
        currency: 'INR',
        name: 'Yusr Collection',
        description: 'Premium Streetwear',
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
          // order, and marks it paid itself.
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
          // Only after the signature check passed and the order row was written.
          trackPurchase(pixelLines, orderTotal);
          trackGa4Purchase(pixelLines, orderTotal, verified.order_id);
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
            if (paymentCompleted) return;

            setCheckoutError('Payment cancelled. You can try again.');

            // The customer abandoned checkout, so the 'Pending' row
            // create-razorpay-order wrote is an orphan. Best-effort cleanup: the
            // function only deletes orders still 'Pending' for this exact Razorpay
            // order, so a paid order (or a COD one, which has no razorpay_order_id)
            // can never be removed by this call.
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
      rzp.open();
      razorpayModalOpened = true;
    } catch (err) {
      console.error('Checkout failed:', err);
      setCheckoutError(
        'Something went wrong while placing your order. Please try again or contact us on WhatsApp.',
      );
    } finally {
      if (!razorpayModalOpened) setPlacingOrder(false);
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
                We are opening WhatsApp with your order details so our team can immediately confirm printing and dispatch.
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
                  onClick={() => setIsCheckingOut(false)}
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
                <div className="grid grid-cols-2 gap-3">
                  <label
                    className={`flex flex-col p-3 border cursor-pointer rounded-md transition-all ${
                      formData.paymentMethod === 'prepaid'
                        ? 'border-[#C62828] bg-[#F7F4EE]'
                        : 'border-[#E5E5E5]'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <input
                        type="radio"
                        name="paymentMethod"
                        value="prepaid"
                        checked={formData.paymentMethod === 'prepaid'}
                        onChange={() => setFormData({ ...formData, paymentMethod: 'prepaid' })}
                        className="accent-[#C62828]"
                      />
                      <span className="font-heading font-bold text-xs uppercase">UPI / Prepaid</span>
                    </div>
                    <span className="text-[11px] text-[#1A1A1A] mt-1.5 font-heading font-medium leading-relaxed">
                      🎁 ₹50 OFF auto-applied
                    </span>
                    <span className="text-[11px] text-[#666666] mt-0.5">Fast dispatch</span>
                  </label>

                  <label
                    className={`flex flex-col p-3 border cursor-pointer rounded-md transition-all ${
                      formData.paymentMethod === 'cod'
                        ? 'border-[#C62828] bg-[#F7F4EE]'
                        : 'border-[#E5E5E5]'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <input
                        type="radio"
                        name="paymentMethod"
                        value="cod"
                        checked={formData.paymentMethod === 'cod'}
                        onChange={() => setFormData({ ...formData, paymentMethod: 'cod' })}
                        className="accent-[#C62828]"
                      />
                      <span className="font-heading font-bold text-xs uppercase">COD</span>
                    </div>
                    <span className="text-[11px] text-[#666666] mt-1">Pay on delivery</span>
                  </label>
                </div>
              </div>

              {/* Order Summary box */}
              <div className="p-3 bg-[#F9F9F9] border border-[#E5E5E5] rounded-md text-xs space-y-1.5 font-body">
                <div className="flex justify-between">
                  <span className="text-[#666666]">Items Total</span>
                  <span className="font-semibold tabular-nums">₹{subtotal}</span>
                </div>
                {isPrepaid && (
                  <div className="flex justify-between text-[#1A1A1A] font-semibold">
                    <span>Prepaid Discount</span>
                    <span className="tabular-nums text-emerald-700">-₹{prepaidDiscount}</span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span className="text-[#666666]">Shipping</span>
                  <span className="text-emerald-700 font-semibold">FREE</span>
                </div>
                <div className="flex justify-between pt-2 border-t border-[#E5E5E5] font-heading font-bold text-sm">
                  <span>Grand Total</span>
                  <span className="tabular-nums">₹{orderTotal}</span>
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
                        <div className="flex items-center border border-[#E5E5E5] rounded-md overflow-hidden">
                          <button
                            onClick={() => updateQuantity(item.product.id, item.size, item.quantity - 1)}
                            className="min-h-[36px] min-w-[36px] flex items-center justify-center text-[#1A1A1A] hover:bg-neutral-100"
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <span className="w-8 text-center text-xs font-semibold tabular-nums">
                            {item.quantity}
                          </span>
                          <button
                            onClick={() => updateQuantity(item.product.id, item.size, item.quantity + 1)}
                            className="min-h-[36px] min-w-[36px] flex items-center justify-center text-[#1A1A1A] hover:bg-neutral-100"
                          >
                            <Plus className="w-3 h-3" />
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
                <div className="space-y-1.5 text-xs text-[#666666] font-body">
                  <div className="flex w-full items-center justify-between gap-3">
                    <span className="shrink-0">Total Quantity</span>
                    <span className="text-[#1A1A1A] font-medium tabular-nums whitespace-nowrap">{totalQuantity}</span>
                  </div>
                  <div className="flex w-full items-center justify-between gap-3">
                    <span className="shrink-0">Subtotal</span>
                    <span className="text-[#1A1A1A] font-medium tabular-nums whitespace-nowrap">₹{subtotal}</span>
                  </div>
                  <div className="flex w-full items-center justify-between gap-3">
                    <span className="shrink-0">Shipping</span>
                    <span className="text-[#1A1A1A] font-medium text-right">FREE Pan-India</span>
                  </div>
                  <div className="flex w-full items-center justify-between gap-3 pt-2 border-t border-[#E5E5E5] font-heading font-bold text-base text-[#1A1A1A]">
                    <span className="shrink-0">ESTIMATED TOTAL</span>
                    <span className="tabular-nums whitespace-nowrap">₹{subtotal}</span>
                  </div>
                </div>

                <button
                  onClick={() => {
                    trackInitiateCheckout(pixelLines, subtotal);
                    trackGa4BeginCheckout(pixelLines, subtotal);
                    setIsCheckingOut(true);
                  }}
                  className="w-full min-h-[48px] py-3.5 bg-[#C62828] hover:bg-[#B71C1C] text-white font-heading font-bold text-sm tracking-[0.05em] rounded-md transition-colors flex items-center justify-center gap-2 shadow-sm"
                >
                  <span>Buy Now</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}