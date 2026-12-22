<h1 align="center">OpenCheckout</h1>

<p align="center">
  <b>The open-source, self-hostable alternative to GoKwik &amp; Fastrr.</b><br>
  One-click checkout for Shopify D2C brands in India. Runs on your own server, with no per-order fee.
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/LICENSE-MIT-2563eb?style=for-the-badge" alt="MIT License"></a>
  <a href="#get-started"><img src="https://img.shields.io/badge/SELF--HOSTED-YOUR%20SERVER-111827?style=for-the-badge" alt="Self-hosted"></a>
  <img src="https://img.shields.io/badge/SHOPIFY-APP-95bf47?style=for-the-badge&logo=shopify&logoColor=white" alt="Shopify app">
  <a href="https://github.com/OpenD2C/opencheckout/stargazers"><img src="https://img.shields.io/github/stars/OpenD2C/opencheckout?style=for-the-badge&color=f59e0b" alt="GitHub stars"></a>
</p>

<p align="center">
  <a href="#features">Features</a> ·
  <a href="#not-included">Not included</a> ·
  <a href="#coming-soon">Coming soon</a> ·
  <a href="#comparison">Comparison</a> ·
  <a href="#get-started">Get started</a>
</p>

<table>
  <tr>
    <td align="center" width="20%"><img src="docs/screens/01-login.png" width="100%" alt="Phone login"><br><sub><b>1. Phone login</b></sub></td>
    <td align="center" width="20%"><img src="docs/screens/02-otp.png" width="100%" alt="OTP"><br><sub><b>2. OTP</b></sub></td>
    <td align="center" width="20%"><img src="docs/screens/03-pay.png" width="100%" alt="Pay in one tap"><br><sub><b>3. Pay in one tap</b></sub></td>
    <td align="center" width="20%"><img src="docs/screens/04-cart.png" width="100%" alt="Order summary"><br><sub><b>4. Order summary</b></sub></td>
    <td align="center" width="20%"><img src="docs/screens/05-cod.png" width="100%" alt="Cash on delivery"><br><sub><b>5. Cash on delivery</b></sub></td>
  </tr>
</table>

---

## At a glance

| | |
|---|---|
| **What it is** | A Shopify app that replaces your checkout with a fast popup checkout: phone login, saved address, pay in one tap |
| **Who it's for** | Indian D2C brands on Shopify |
| **Payments** | Your own Razorpay or Easebuzz account (UPI, cards, netbanking, wallets, pay later, EMI) plus COD and partial COD |
| **Cost** | Free. You pay only your payment gateway and your server. |
| **Your data** | Shoppers, addresses and orders stay in your own database |
| **Status** | Running in production on live Shopify stores |

---

## Features

Everything below is built and working today.

### 1. Checkout

- ✅ Popup checkout that opens over your store from **Buy now**, cart and checkout buttons
- ✅ Single-page layout: order summary, delivery details and payment on one screen
- ✅ Tap a payment option to pay; there's no extra "Confirm order" step
- ✅ Live prices and stock checked against Shopify before payment
- ✅ Out-of-stock items flagged in the cart
- ✅ Orders created in Shopify with the correct payment status, discounts and tags
- ✅ Shopper ends on the normal Shopify order status page

### 2. Login and addresses

- ✅ Phone number login with **OTP** (2Factor.in)
- ✅ Indian mobile number validation, plus international numbers with country codes
- ✅ Saved addresses per phone number, with a default address
- ✅ New addresses start on a **map**: pin your location and pincode, city, state and locality fill in automatically (MapmyIndia, with a free OpenStreetMap fallback)
- ✅ **Pincode lookup** for all Indian pincodes, bundled offline
- ✅ Address book can be shared read-only between stores you own

### 3. Payments

- ✅ **Razorpay** and **Easebuzz**, with your own keys
- ✅ Switch the main gateway from the admin, with no redeploy
- ✅ **UPI apps** (GPay, PhonePe, Paytm and others), cards, netbanking, wallets, pay later, EMI
- ✅ Payment verified on the server (signature and status check) before the order is created
- ✅ Payments that finish after the popup closes are still captured (resume and webhook)
- ✅ Gateway key check in the admin, so wrong keys are caught before going live

### 4. Cash on delivery

- ✅ **Full COD**, with an optional COD fee
- ✅ **Partial COD**: shopper pays a fixed amount or a % upfront and the rest on delivery
- ✅ **COD hide rules**: hide COD by cart value, a **pincode list**, address quality or specific products
- ✅ Turn each payment method on or off from the admin

### 5. Offers and discounts

- ✅ **Prepaid discount** (for example ₹200 off when paying online); never applied to COD
- ✅ Coupon field that accepts **Shopify discount codes**
- ✅ Store coupons with their own terms (minimum order, one per customer, no stacking)
- ✅ **Upsells** from a collection you pick
- ✅ **Last-chance offer**: one discounted product shown before payment
- ✅ Free gift on recovered carts above a set value

### 6. Shipping options

- ✅ Up to **3 delivery options** (for example Standard, Express, Premium), each with its own name, badge, price and delivery days
- ✅ **International shipping** option, shown only to non-Indian phone numbers, with fixed or % pricing

### 7. Abandoned cart recovery

- ✅ Every checkout is saved: who started, how far they got, what was in the cart
- ✅ **WhatsApp recovery messages** through Plivo or Zoko, using your approved templates
- ✅ Optional discount code in the recovery message
- ✅ **Recovery links** that reopen the shopper's exact cart in the checkout
- ✅ Admin pages for abandoned carts and abandoned checkouts, with recovered orders tracked

### 8. Tracking

- ✅ **Meta Pixel + Conversions API (CAPI)** from inside the checkout
- ✅ Browser and server events de-duplicated with the same event id
- ✅ UTMs, `fbclid` and `_fbp` / `_fbc` carried from the ad click into the order

### 9. Branding

- ✅ **6 colour themes**: blue, yellow, red, green, black, purple
- ✅ Your logo, and your own photos on the login screen
- ✅ Trust strip, policy cards (returns, warranty) and a customer review card
- ✅ **White-label**: hide every "Powered by" mark with one setting

### 10. WhatsApp AI assistant (optional)

- ✅ Answers shoppers on WhatsApp about order status, tracking and products
- ✅ Shares order details only after verifying the shopper's number
- ✅ Store name, policies and support contact set from your config

### 11. Merchant admin

Inside Shopify admin, merchants get these pages:

- ✅ Payment processors
- ✅ Payment methods
- ✅ Partial COD
- ✅ COD hide rules
- ✅ Checkout customisations (theme, logo, upsells, delivery options, offers)
- ✅ Abandoned carts and abandoned checkouts
- ✅ Tracking (Meta Pixel + CAPI)

---

## Not included

To save you time, here's what OpenCheckout does **not** do:

- ❌ **Not a hosted service.** You run it on your own server with your own Postgres database and your own Shopify app.
- ❌ **Not a payment gateway.** Bring your own Razorpay or Easebuzz account. Money goes from the shopper to your gateway to your bank.
- ❌ **No cross-brand shopper network.** GoKwik and Fastrr pre-fill addresses from shoppers who bought on *other* brands. OpenCheckout only knows shoppers from your own stores.
- ❌ **No RTO / fraud prediction model yet.** COD controls are rules you set, not an AI risk score. (Coming soon.)
- ❌ **Shopify only.** No WooCommerce or custom storefront support yet.
- ❌ **Indian market first.** Built around Indian payments, pincodes and phone numbers.

---

## Coming soon

| Feature | What it will do |
|---|---|
| 🔜 **RTO prediction model** | Score every COD order for return-to-origin risk, and hide COD or ask for partial COD automatically |
| 🔜 **More payment gateways** | Cashfree, PayU, PhonePe PG |
| 🔜 **COD order confirmation** | Confirm COD orders on WhatsApp before they ship |
| 🔜 **Address quality score** | Flag incomplete or fake addresses before the order is placed |
| 🔜 **Checkout analytics** | Funnel view: opened, logged in, address added, paid |
| 🔜 **One-command deploy** | Run the app and database together with a single Docker command |
| 🔜 **WooCommerce support** | The same checkout for WooCommerce stores |

Want one of these sooner? Open an issue or send a pull request.

---

## Comparison

| | **OpenCheckout** | **GoKwik** | **Shiprocket Fastrr** |
|---|---|---|---|
| **License** | MIT (open source) | Proprietary | Proprietary |
| **Self-hostable** | ✅ Yes | ❌ SaaS only | ❌ SaaS only |
| **Pricing** | Free. You pay only your gateway and server. | Per-order / % of GMV | Per-order / % of GMV |
| **Payment gateway** | ✅ Your own Razorpay or Easebuzz | Their stack | Their stack |
| **Shopper data** | Your database | Their cloud | Their cloud |
| **Change the code** | ✅ Every screen and rule | ❌ Closed source | ❌ Closed source |
| **Cross-brand address network** | ❌ | ✅ | ✅ |
| **RTO prediction** | 🔜 Coming soon | ✅ | ✅ |
| **Vendor lock-in** | None | Full | Full |

---

## Get started

**You need:** Node.js 20.19+, Docker (for Postgres), the [Shopify CLI](https://shopify.dev/docs/apps/tools/cli) and a Shopify Partner account with a development store.

```bash
git clone https://github.com/OpenD2C/opencheckout.git && cd opencheckout
docker compose up -d                 # Postgres on port 5432
cp .env.example .env                 # add your Shopify keys and STOREFRONT_URL
npm install && npm run setup         # install, run migrations
shopify app config link              # link to your own Shopify app
npm run dev                          # start with a tunnel and hot reload
```

Then, in your store:

1. Press **P** in the terminal and install the app on your development store.
2. Go to **Online Store → Themes → Customize → App embeds**, turn on **Checkout Popup** and set **App URL** to your app's URL.
3. Open the app → **Payment processors** → add your Razorpay or Easebuzz keys and set one as primary.
4. Add a product to your cart and tap **Buy now**.

> **Tip:** set `CHECKOUT_SKIP_OTP_SERVICE=true` while developing, so you can log in without SMS credits.

### Going to production

```bash
npm run build && npm run setup && npm run start
shopify app deploy
```

Any Node host works: a VM, Docker (`Dockerfile` included), Fly, Render or Cloud Run. Put it behind HTTPS and set the theme embed's **App URL** to it.

---

## Configuration

All settings are in `.env`. See [`.env.example`](.env.example) for the full list. Payment gateway keys are not in `.env`: each store saves its own under **Payment processors**.

| Setting | What it does |
|---|---|
| `SHOPIFY_API_KEY`, `SHOPIFY_API_SECRET`, `SHOPIFY_APP_URL` | Your Shopify app |
| `DATABASE_URL` | Postgres connection |
| `STOREFRONT_URL` | Your store's URL, used in recovery links |
| `TWO_FACTOR_API_KEY` | OTP SMS |
| `MAPMYINDIA_API_KEY` | Map and address autofill (optional) |
| `PREPAID_DISCOUNT_MINOR` | Prepaid discount, in paise |
| `CHECKOUT_HIDE_BRANDING` | `1` hides "Powered by" marks |
| `WHATSAPP_PROVIDER`, `PLIVO_*`, `ZOKO_API_KEY` | Abandoned cart messages on WhatsApp |

---

## How it works

```
Shopper taps Buy now
  → Theme app embed opens the checkout popup
  → Phone OTP · address · payment
  → Your Razorpay / Easebuzz account
  → Payment verified on the server
  → Order created in Shopify → order status page
```

| Part | Where |
|---|---|
| Checkout popup | `app/routes/checkout.modal.jsx`, `app/components/checkout/` |
| Checkout APIs | `app/routes/api.checkout.*` |
| Merchant admin | `app/routes/app.*` |
| Payment gateways | `app/services/razorpay.server.js`, `app/services/easebuzz.server.js` |
| Order creation | `app/services/checkout-order.server.js`, `app/services/shopify-order.server.js` |
| Theme embed | `extensions/checkout-interceptor/` |
| Database schema | `prisma/schema.prisma` |

Built with React Router v7, Prisma, Postgres and Shopify Polaris.

---

## Contributing

Pull requests are welcome. For bigger changes, open an issue first so we can agree on the approach.

1. Fork the repo
2. Create a branch: `git checkout -b feature/cashfree-gateway`
3. Commit: `git commit -m "Add Cashfree gateway"`
4. Push and open a pull request

Good places to start: anything in [Coming soon](#coming-soon).

---

## Star history

<a href="https://star-history.com/#OpenD2C/opencheckout&Date">
  <img src="https://api.star-history.com/svg?repos=OpenD2C/opencheckout&type=Date" alt="Star history chart">
</a>

---

## License

[MIT](LICENSE). Use it, fork it, build on it.
